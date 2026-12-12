"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { createHash } from "node:crypto";
import { requireAdmin } from "@/lib/data";
import { withViewer } from "@/lib/db/client";
import { languages, stories, story_contents, story_translation_contents, story_translations } from "@/lib/db/schema";
import { veniceEnabled } from "@/lib/venice/client";
import { storyNarrationVoice } from "@/lib/ai/voice-cast";
import { translationCostLines, type TranslationCostLine } from "@/lib/ai/estimate";
import { createTranslationJob } from "@/lib/ai/pipeline";
import { checkTranslationAlignment, countWords, storyParagraphs } from "@/lib/story-text";
import { storage } from "@/lib/storage";
const MEDIA_BUCKET = "story-media";
import { publicErrorMessage } from "@/lib/safe-error";
import { translateFields } from "@/lib/ai/translate";
import {
  readTaxonomySource,
  readTaxonomyTranslations,
  removeTaxonomyTranslation,
  TAXONOMY_CONFIG,
  TAXONOMY_KINDS,
  writeTaxonomyTranslation,
  type TaxonomyKind,
} from "@/lib/ai/taxonomy-translation";
import { translateFieldsCostUsd } from "@/lib/ai/estimate";
import { languageProfile } from "@/lib/ai/languages";

/** Resultado das actions de tradução (erro em pt-BR, pronto para mostrar). */
export type TranslationResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

export type TranslationCostEstimate = {
  /** Palavras do texto original (base do cálculo). */
  words: number;
  perLanguage: (TranslationCostLine & { name: string })[];
  totalUsd: number;
};

const codeSchema = z.string().trim().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/, "Idioma inválido.").max(35);
const optionsSchema = z.object({ text: z.boolean(), narration: z.boolean() });
const storyIdSchema = z.uuid("História inválida.");
/** Diferença aceita entre o valor mostrado e o recalculado (arredondamento de centavos). */
const CONFIRM_TOLERANCE_USD = 0.0005;

/** Idiomas de destino: existem, estão ativos e não são o original da história. Devolve o código oficial do banco. */
type Targets = { error: string; targets?: undefined } | { error?: undefined; targets: { code: string; name: string }[]; original?: string };

async function resolveTargets(viewerId: string, storyId: string, codes: string[]): Promise<Targets> {
  const [story, langs] = await withViewer(viewerId, async (tx) => [
    (await tx.select({ original_language: stories.original_language }).from(stories).where(eq(stories.id, storyId)).limit(1))[0],
    await tx.select({ code: languages.code, name: languages.name, enabled: languages.enabled }).from(languages),
  ] as const);
  if (!story) return { error: "História não encontrada." }; 
  const byCode = new Map(langs.map((l) => [l.code.toLowerCase(), l]));
  const targets: { code: string; name: string }[] = [];
  for (const raw of codes) {
    const l = byCode.get(raw.toLowerCase());
    if (!l) return { error: `Idioma desconhecido: ${raw}.` }; 
    if (!l.enabled) return { error: `O idioma ${l.name} está desativado.` }; 
    if (l.code === story.original_language) return { error: `${l.name} já é o idioma original da história.` }; 
    if (!targets.some((t) => t.code === l.code)) targets.push({ code: l.code, name: l.name });
  }
  if (!targets.length) return { error: "Escolha ao menos um idioma." }; 
  return { targets, original: story.original_language }; 
}

async function estimateFor(viewerId: string, storyId: string, targets: { code: string; name: string }[], o: { text: boolean; narration: boolean }): Promise<TranslationCostEstimate | null> {
  const data = await withViewer(viewerId, async (tx) => {
    const [row] = await tx.select({ word_count: stories.word_count }).from(stories).where(eq(stories.id, storyId)).limit(1);
    return row ? { story: row, tts: await storyNarrationVoice(tx, storyId) } : null;
  });
  if (!data) return null;
  const { story } = data;
  // A narração traduzida usa o modelo de voz da história (stories.narrator_tts_model; nulo = o do ambiente).
  const lines = translationCostLines({ words: story.word_count, languages: targets.map((t) => t.code), text: o.text, narration: o.narration, ttsModel: data.tts.model });
  const perLanguage = lines.map((l, i) => ({ ...l, name: targets[i].name }));
  return { words: story.word_count, perLanguage, totalUsd: Math.round(perLanguage.reduce((s, l) => s + l.totalUsd, 0) * 10_000) / 10_000 };
}

/**
 * Custo de referência de traduzir a história para os idiomas (por idioma e total), sem chamar a Venice. Mostrar ANTES de
 * confirmar `generateTranslations`. Erros: história inválida/inexistente, idioma desconhecido/desativado/igual ao original,
 * nada escolhido (text e narration falsos).
 */
export async function estimateTranslations(storyId: string, languageCodes: string[], options: { text: boolean; narration: boolean }): Promise<TranslationResult<{ estimate: TranslationCostEstimate }>> {
  const admin = await requireAdmin();
  const id = storyIdSchema.safeParse(storyId);
  const codes = z.array(codeSchema).max(12).safeParse(languageCodes);
  const opts = optionsSchema.safeParse(options);
  if (!id.success) return { ok: false, error: "História inválida." };
  if (!codes.success) return { ok: false, error: "Idioma inválido." };
  if (!opts.success || (!opts.data.text && !opts.data.narration)) return { ok: false, error: "Escolha o que gerar: texto, narração ou os dois." };
  const resolved = await resolveTargets(admin.id, id.data, codes.data);
  if (resolved.error !== undefined) return { ok: false, error: resolved.error };
  const estimate = await estimateFor(admin.id, id.data, resolved.targets, opts.data);
  if (!estimate) return { ok: false, error: "História não encontrada." };
  return { ok: true, estimate };
}

/**
 * Cria o job de tradução (só texto, só narração ou os dois) e devolve o `jobId` (a tela leva a /admin/gerar/<jobId>, que roda
 * os passos). EXIGE `confirmedCostUsd` = o `totalUsd` mostrado por `estimateTranslations` (se o valor mudou, recusa e devolve
 * o novo). Já existe um job de tradução em andamento para os mesmos idiomas: devolve o mesmo (`reused: true`).
 * Erros: Venice não configurada, valor de confirmação ausente/diferente, "Falta o texto traduzido em: ..." (narração sem
 * texto traduzido), história sem texto, idioma inválido.
 */
export async function generateTranslations(
  storyId: string,
  languageCodes: string[],
  options: { text: boolean; narration: boolean; confirmedCostUsd: number },
): Promise<TranslationResult<{ jobId: string; reused: boolean; estimatedCostUsd: number }>> {
  const admin = await requireAdmin();
  if (!veniceEnabled()) return { ok: false, error: "Configure VENICE_API_KEY no .env.local para traduzir." };
  const id = storyIdSchema.safeParse(storyId);
  const codes = z.array(codeSchema).max(12).safeParse(languageCodes);
  const opts = z.object({ text: z.boolean(), narration: z.boolean(), confirmedCostUsd: z.number().finite().min(0) }).safeParse(options);
  if (!id.success) return { ok: false, error: "História inválida." };
  if (!codes.success) return { ok: false, error: "Idioma inválido." };
  if (!opts.success) return { ok: false, error: "Confirme o custo antes de gerar." };
  if (!opts.data.text && !opts.data.narration) return { ok: false, error: "Escolha o que gerar: texto, narração ou os dois." };
  const resolved = await resolveTargets(admin.id, id.data, codes.data);
  if (resolved.error !== undefined) return { ok: false, error: resolved.error };
  const estimate = await estimateFor(admin.id, id.data, resolved.targets, opts.data);
  if (!estimate) return { ok: false, error: "História não encontrada." };
  if (Math.abs(estimate.totalUsd - opts.data.confirmedCostUsd) > CONFIRM_TOLERANCE_USD) {
    return { ok: false, error: `O custo mudou: agora é US$ ${estimate.totalUsd.toFixed(2)}. Confira e confirme de novo.` };
  }
  try {
    const { jobId, reused } = await createTranslationJob({
      storyId: id.data,
      userId: admin.id,
      languages: resolved.targets.map((t) => t.code),
      options: { text: opts.data.text, narration: opts.data.narration },
    });
    revalidatePath(`/admin/historias/${id.data}`);
    return { ok: true, jobId, reused, estimatedCostUsd: estimate.totalUsd };
  } catch (e) {
    return { ok: false, error: publicErrorMessage(e, "Não foi possível iniciar a tradução.") };
  }
}

/**
 * Remove a tradução de um idioma: texto traduzido (e a linha de metadados), a narração e o arquivo dela, ou só a narração
 * (`narrationOnly`). Só admin. O original não muda.
 */
export async function removeTranslation(storyId: string, language: string, options?: { narrationOnly?: boolean }): Promise<TranslationResult<{ removedNarration: boolean }>> {
  const admin = await requireAdmin();
  const id = storyIdSchema.safeParse(storyId);
  const code = codeSchema.safeParse(language);
  if (!id.success) return { ok: false, error: "História inválida." };
  if (!code.success) return { ok: false, error: "Idioma inválido." };
  const narrationOnly = options?.narrationOnly === true;
  try {
    const found = await withViewer(admin.id, async (tx) => {
      const [row] = await tx
        .select({ narration_path: story_translations.narration_path })
        .from(story_translations)
        .where(and(eq(story_translations.story_id, id.data), eq(story_translations.language, code.data)))
        .limit(1);
      if (!row) return null;
      if (narrationOnly) {
        await tx
          .update(story_translations)
          .set({ narration_path: null, narration_seconds: null })
          .where(and(eq(story_translations.story_id, id.data), eq(story_translations.language, code.data)));
        await tx
          .update(story_translation_contents)
          .set({ paragraph_seconds: null })
          .where(and(eq(story_translation_contents.story_id, id.data), eq(story_translation_contents.language, code.data)));
      } else {
        // O conteúdo cai junto (FK em cascata).
        await tx.delete(story_translations).where(and(eq(story_translations.story_id, id.data), eq(story_translations.language, code.data)));
      }
      return row;
    });
    if (!found) return { ok: false, error: "Esta tradução não existe." };
    if (found.narration_path) await storage(MEDIA_BUCKET).remove([found.narration_path]);
    revalidatePath(`/admin/historias/${id.data}`);
    return { ok: true, removedNarration: Boolean(found.narration_path) };
  } catch (e) {
    return { ok: false, error: publicErrorMessage(e, "Não foi possível remover a tradução.") };
  }
}

/**
 * Salva o texto traduzido editado à mão. Valida o alinhamento com o original (mesmos blocos: parágrafos, ##, ---, {{asset:...}}
 * na mesma ordem); recusa com a mensagem do que falta. Atualiza `source_hash` (a tradução deixa de estar "desatualizada") e
 * zera os tempos por parágrafo da narração desse idioma (a narração já gerada fica; renarre para sincronizar o modo ouvir).
 * Devolve `sample` (a amostra grátis gerada pelo banco), `words` e `paragraphs`.
 */
export async function saveTranslationText(storyId: string, language: string, body: string): Promise<TranslationResult<{ sample: string; words: number; paragraphs: number }>> {
  const admin = await requireAdmin();
  const id = storyIdSchema.safeParse(storyId);
  const code = codeSchema.safeParse(language);
  const text = z.string().max(400_000).safeParse(body);
  if (!id.success) return { ok: false, error: "História inválida." };
  if (!code.success) return { ok: false, error: "Idioma inválido." };
  if (!text.success) return { ok: false, error: "Texto grande demais." };
  const resolved = await resolveTargets(admin.id, id.data, [code.data]);
  if (resolved.error !== undefined) return { ok: false, error: resolved.error };
  const language0 = resolved.targets[0].code;
  try {
    return await withViewer(admin.id, async (tx): Promise<TranslationResult<{ sample: string; words: number; paragraphs: number }>> => {
      const [original] = await tx.select({ body: story_contents.body }).from(story_contents).where(eq(story_contents.story_id, id.data)).limit(1);
      if (!original) return { ok: false, error: "A história ainda não tem texto." };
      const check = checkTranslationAlignment(original.body, text.data);
      if (!check.ok) return { ok: false, error: check.message };
      const sourceHash = createHash("md5").update(original.body).digest("hex");
      await tx
        .insert(story_translations)
        .values({ story_id: id.data, language: language0, source_hash: sourceHash })
        .onConflictDoUpdate({ target: [story_translations.story_id, story_translations.language], set: { source_hash: sourceHash } });
      await tx
        .insert(story_translation_contents)
        .values({ story_id: id.data, language: language0, body: text.data.trim(), paragraph_seconds: null })
        .onConflictDoUpdate({ target: [story_translation_contents.story_id, story_translation_contents.language], set: { body: text.data.trim(), paragraph_seconds: null } });
      const [saved] = await tx
        .select({ sample: story_translation_contents.sample, body: story_translation_contents.body })
        .from(story_translation_contents)
        .where(and(eq(story_translation_contents.story_id, id.data), eq(story_translation_contents.language, language0)))
        .limit(1);
      return { ok: true, sample: saved?.sample ?? "", words: countWords(saved?.body ?? ""), paragraphs: storyParagraphs(saved?.body ?? "").length };
    });
  } catch (e) {
    return { ok: false, error: publicErrorMessage(e, "Não foi possível salvar a tradução.") };
  } finally {
    revalidatePath(`/admin/historias/${id.data}`);
  }
}

const metaSchema = z.object({
  title: z.string().trim().min(1, "Informe o título.").max(200),
  tagline: z.string().trim().max(300).optional().default(""),
  synopsis: z.string().trim().max(4000).optional().default(""),
  coverAlt: z.string().trim().max(500).optional().default(""),
});

/** Salva título, chamada, sinopse e alt da capa traduzidos (edição manual). Título obrigatório. */
export async function saveTranslationMeta(
  storyId: string,
  language: string,
  meta: { title: string; tagline?: string; synopsis?: string; coverAlt?: string },
): Promise<TranslationResult> {
  const admin = await requireAdmin();
  const id = storyIdSchema.safeParse(storyId);
  const code = codeSchema.safeParse(language);
  const parsed = metaSchema.safeParse(meta);
  if (!id.success) return { ok: false, error: "História inválida." };
  if (!code.success) return { ok: false, error: "Idioma inválido." };
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Confira os campos." };
  const resolved = await resolveTargets(admin.id, id.data, [code.data]);
  if (resolved.error !== undefined) return { ok: false, error: resolved.error };
  const language0 = resolved.targets[0].code;
  const m = parsed.data;
  try {
    await withViewer(admin.id, (tx) =>
      tx
        .insert(story_translations)
        .values({ story_id: id.data, language: language0, title: m.title, tagline: m.tagline || null, synopsis: m.synopsis, cover_alt: m.coverAlt || null })
        .onConflictDoUpdate({
          target: [story_translations.story_id, story_translations.language],
          set: { title: m.title, tagline: m.tagline || null, synopsis: m.synopsis, cover_alt: m.coverAlt || null },
        }),
    );
  } catch (e) {
    return { ok: false, error: publicErrorMessage(e, "Não foi possível salvar.") };
  }
  revalidatePath(`/admin/historias/${id.data}`);
  return { ok: true };
}

// --- Taxonomia: categoria, série, personagem, tag ---------------------------------------------------------

const kindSchema = z.enum(TAXONOMY_KINDS);

async function taxonomyTargets(viewerId: string, codes: string[]): Promise<Targets> {
  const langs = await withViewer(viewerId, (tx) => tx.select({ code: languages.code, name: languages.name, enabled: languages.enabled, is_default: languages.is_default }).from(languages));
  const byCode = new Map(langs.map((l) => [l.code.toLowerCase(), l]));
  const targets: { code: string; name: string }[] = [];
  for (const raw of codes) {
    const l = byCode.get(raw.toLowerCase());
    if (!l) return { error: `Idioma desconhecido: ${raw}.` }; 
    if (!l.enabled) return { error: `O idioma ${l.name} está desativado.` }; 
    if (l.is_default) return { error: `${l.name} é o idioma original do catálogo.` }; 
    if (!targets.some((t) => t.code === l.code)) targets.push({ code: l.code, name: l.name });
  }
  if (!targets.length) return { error: "Escolha ao menos um idioma." }; 
  return { targets }; 
}

const taxonomyInput = z.object({ kind: kindSchema, id: z.uuid("Registro inválido."), languages: z.array(codeSchema).max(12) });

/** Custo de "Traduzir com IA" os campos de uma categoria/série/personagem/tag para os idiomas (sem chamar a Venice). */
export async function estimateTaxonomyTranslation(kind: TaxonomyKind, id: string, languageCodes: string[]): Promise<TranslationResult<{ perLanguage: { language: string; name: string; totalUsd: number }[]; totalUsd: number }>> {
  const admin = await requireAdmin();
  const parsed = taxonomyInput.safeParse({ kind, id, languages: languageCodes });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Confira os campos." };
  const resolved = await taxonomyTargets(admin.id, parsed.data.languages);
  if (resolved.error !== undefined) return { ok: false, error: resolved.error };
  const perLanguage = resolved.targets.map((t) => ({ language: t.code, name: t.name, totalUsd: translateFieldsCostUsd(1) }));
  return { ok: true, perLanguage, totalUsd: Math.round(perLanguage.reduce((s, l) => s + l.totalUsd, 0) * 10_000) / 10_000 };
}

/**
 * "Traduzir com IA": traduz os campos do original (nome de personagem não: é nome próprio) para cada idioma e grava (upsert).
 * EXIGE `confirmedCostUsd` = `totalUsd` de `estimateTaxonomyTranslation`. `overwrite` (padrão false) = refazer idiomas que já
 * têm tradução; sem ele, esses idiomas são pulados (`skipped`). Devolve o que ficou em cada idioma para a tela preencher.
 */
export async function translateTaxonomy(
  kind: TaxonomyKind,
  id: string,
  languageCodes: string[],
  options: { confirmedCostUsd: number; overwrite?: boolean },
): Promise<TranslationResult<{ translated: { language: string; fields: Record<string, string> }[]; skipped: string[]; costUsd: number }>> {
  const admin = await requireAdmin();
  if (!veniceEnabled()) return { ok: false, error: "Configure VENICE_API_KEY no .env.local para traduzir." };
  const parsed = taxonomyInput.safeParse({ kind, id, languages: languageCodes });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Confira os campos." };
  const confirmed = z.number().finite().min(0).safeParse(options?.confirmedCostUsd);
  if (!confirmed.success) return { ok: false, error: "Confirme o custo antes de traduzir." };
  const resolved = await taxonomyTargets(admin.id, parsed.data.languages);
  if (resolved.error !== undefined) return { ok: false, error: resolved.error };
  const expected = translateFieldsCostUsd(resolved.targets.length);
  if (Math.abs(expected - confirmed.data) > CONFIRM_TOLERANCE_USD) return { ok: false, error: `O custo mudou: agora é US$ ${expected.toFixed(2)}. Confira e confirme de novo.` };

  const config = TAXONOMY_CONFIG[parsed.data.kind];
  const { source, existing, defaultLanguage } = await withViewer(admin.id, async (tx) => {
    const source = await readTaxonomySource(tx, parsed.data.kind, parsed.data.id);
    const existing = source ? await readTaxonomyTranslations(tx, parsed.data.kind, parsed.data.id) : new Map();
    const [def] = await tx.select({ code: languages.code, name: languages.name, native_name: languages.native_name }).from(languages).where(eq(languages.is_default, true)).limit(1);
    return { source, existing, defaultLanguage: def };
  });
  if (!source) return { ok: false, error: "Registro não encontrado." };
  const from = languageProfile(defaultLanguage?.code ?? "pt-BR", { name: defaultLanguage?.name, nativeName: defaultLanguage?.native_name });
  const fields = Object.fromEntries(config.aiFields.map((f) => [f, source[f] ?? ""]));

  const translated: { language: string; fields: Record<string, string> }[] = [];
  const skipped: string[] = [];
  let costUsd = 0;
  for (const target of resolved.targets) {
    const prev = existing.get(target.code);
    if (prev && !options.overwrite && config.required.every((f) => prev[f]?.trim()) && config.aiFields.some((f) => prev[f]?.trim())) {
      skipped.push(target.code);
      continue;
    }
    try {
      const out = await translateFields({
        fields,
        from,
        to: languageProfile(target.code, { name: target.name }),
        context: config.context,
      });
      costUsd += out.costUsd;
      await withViewer(admin.id, (tx) => writeTaxonomyTranslation(tx, parsed.data.kind, parsed.data.id, target.code, out.values));
      translated.push({ language: target.code, fields: out.values });
    } catch (e) {
      // Os idiomas anteriores já foram gravados; avisa qual falhou.
      return { ok: false, error: `${publicErrorMessage(e, "Falha ao traduzir.")} (idioma ${target.name}; os anteriores foram salvos)` };
    }
  }
  revalidatePath("/admin", "layout");
  return { ok: true, translated, skipped, costUsd };
}

const taxonomySaveSchema = z.object({
  kind: kindSchema,
  id: z.uuid("Registro inválido."),
  language: codeSchema,
  values: z.record(z.string(), z.string().max(4000)),
});

/**
 * Salva à mão a tradução de uma categoria/série/personagem/tag. `values` só com as chaves do tipo (categoria: name,
 * description, cover_alt; série: title, synopsis, cover_alt; personagem: name (opcional: vazio = o original), bio,
 * avatar_alt; tag: name); chaves fora disso são recusadas e os campos obrigatórios (name/title) não podem ficar vazios.
 */
export async function saveTaxonomyTranslation(kind: TaxonomyKind, id: string, language: string, values: Record<string, string>): Promise<TranslationResult> {
  const admin = await requireAdmin();
  const parsed = taxonomySaveSchema.safeParse({ kind, id, language, values });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Confira os campos." };
  const config = TAXONOMY_CONFIG[parsed.data.kind];
  const unknown = Object.keys(parsed.data.values).find((k) => !config.fields.includes(k));
  if (unknown) return { ok: false, error: `Campo inválido: ${unknown}.` };
  const missing = config.required.find((f) => !(parsed.data.values[f] ?? "").trim());
  if (missing) return { ok: false, error: "Preencha o nome/título traduzido." };
  const resolved = await taxonomyTargets(admin.id, [parsed.data.language]);
  if (resolved.error !== undefined) return { ok: false, error: resolved.error };
  const clean = Object.fromEntries(Object.entries(parsed.data.values).map(([k, v]) => [k, v.trim()]));
  try {
    const found = await withViewer(admin.id, async (tx) => {
      if (!(await readTaxonomySource(tx, parsed.data.kind, parsed.data.id))) return false;
      await writeTaxonomyTranslation(tx, parsed.data.kind, parsed.data.id, resolved.targets[0].code, clean);
      return true;
    });
    if (!found) return { ok: false, error: "Registro não encontrado." };
  } catch (e) {
    return { ok: false, error: publicErrorMessage(e, "Não foi possível salvar.") };
  }
  revalidatePath("/admin", "layout");
  return { ok: true };
}

/** Remove a tradução de um idioma de uma categoria/série/personagem/tag (volta a valer o original). */
export async function removeTaxonomyTranslationAction(kind: TaxonomyKind, id: string, language: string): Promise<TranslationResult> {
  const admin = await requireAdmin();
  const parsed = taxonomyInput.omit({ languages: true }).extend({ language: codeSchema }).safeParse({ kind, id, language });
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Confira os campos." };
  try {
    const removed = await withViewer(admin.id, (tx) => removeTaxonomyTranslation(tx, parsed.data.kind, parsed.data.id, parsed.data.language));
    if (!removed) return { ok: false, error: "Esta tradução não existe." };
  } catch (e) {
    return { ok: false, error: publicErrorMessage(e, "Não foi possível remover.") };
  }
  revalidatePath("/admin", "layout");
  return { ok: true };
}
