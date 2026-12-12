"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { and, asc, eq, isNull, ne, or, sql, type SQL } from "drizzle-orm";
import { requireAdmin } from "@/lib/data";
import { pgErrorCode, withViewer } from "@/lib/db/client";
import { guided_acts, guided_lines, guided_music, guided_narrators } from "@/lib/db/schema";
import { storage } from "@/lib/storage";
import { signGuidedMediaFor } from "@/lib/guided-media";
import { publicErrorMessage } from "@/lib/safe-error";
import { isActId } from "@/lib/ai/acts";
import { generateImageVariants, generateSceneImage } from "@/lib/ai/scene-image";
import { storeImageAvatar } from "@/lib/guided/avatar";
import { loadDefaultNarrator } from "@/lib/guided/catalog";
import { GUIDED_ACT_NEGATIVE, guidedActImagePrompt } from "@/lib/guided/image";
import { GUIDED_DARK_MARK, isMarkedDark, toGuidedPalette } from "@/lib/guided/image-palette";
import { buildGuidedMusicPrompt } from "@/lib/guided/music";
import {
  FURNITURE_IDS,
  GUIDED_CATEGORIES,
  GUIDED_DELIVERIES,
  GUIDED_LINE_KINDS,
  GUIDED_PHASES,
  GUIDED_POOL_KINDS,
  GUIDED_STYLE_VERSION,
  RESTRICTION_IDS,
  TOY_IDS,
  type GuidedDelivery,
  type GuidedLevel,
  type GuidedLineKind,
  type GuidedPoolKind,
} from "@/lib/guided/options";
import { buildGuidedActLinesPrompt, buildGuidedPoolLinesPrompt, filterGuidedLevel, normalizeGuidedLine, parseGuidedActLines, parseGuidedPoolLines, resolveGuidedLineEdit } from "@/lib/guided/prompts";
import { GUIDED_MEDIA_BUCKET, narrateGuidedLineAudio, spentCostOf, withSpentCost } from "@/lib/guided/speech";
import { guidedTtsCharacters, guidedTtsText } from "@/lib/guided/speech-text";
import { ttsCostUsd } from "@/lib/ai/estimate";
import { narrationKey, silenceMarksError } from "@/lib/guided/tags";
import { parseAudioParts } from "@/lib/guided/catalog";
import { filterGuidedVariety } from "@/lib/guided/variety";
import {
  guidedActImageCostUsd,
  guidedAvatarCostUsd,
  guidedLinesCostUsd,
  guidedLinesPerCall,
  guidedNarrationRequests,
  guidedMusicTrackCostUsd,
  GUIDED_AVG_SHORT_LINE_CHARS,
  guidedNarrationCostUsd,
  guidedNarrationGuessUsd,
} from "@/lib/guided/estimate";
import { musicSpec } from "@/lib/ai/music";
import { isSelectableTtsModel, voiceIdSchemaFor, VOICE_SAMPLE_MAX_CHARS } from "@/lib/ai/voices";
import { voiceModelGroups, type VoiceModelGroup } from "@/lib/ai/voice-catalog";
import { ttsRefusalMessage } from "@/lib/ai/tts-batch";
import { buildPortraitPrompt } from "@/lib/venice/portrait-prompt";
import {
  chat,
  completeAudio,
  parseJsonLoose,
  queueMusic,
  retrieveAudio,
  speechWithRateLimit,
  veniceEnabled,
  veniceModels,
  VeniceAudioFailedError,
} from "@/lib/venice/client";

// Admin do Prazer Guiado. Todas as actions começam por requireAdmin() e escrevem com withViewer(admin) (o RLS só deixa
// admin escrever). Conteúdo gerado nasce RASCUNHO (published = false): o admin revisa e publica.
// Nenhuma transação fica aberta durante chamadas à Venice ou ao S3.

/** `costUsd` na falha: o que a Venice já cobrou antes do erro (narração que falhou no meio), para o admin ver o gasto. */
export type GuidedAdminResult<T = object> = ({ ok: true } & T) | { ok: false; error: string; costUsd?: number };

const PATHS = ["/admin/prazer-guiado", "/prazer-guiado"];
const revalidate = () => PATHS.forEach((p) => revalidatePath(p, "layout"));
const NO_VENICE = { ok: false as const, error: "Configure VENICE_API_KEY para gerar." };
const bucket = () => storage(GUIDED_MEDIA_BUCKET);
const removeFiles = async (paths: (string | null | undefined)[]) => {
  const list = paths.filter((p): p is string => Boolean(p));
  if (list.length) await bucket().remove(list);
};

/** Todos os arquivos de áudio de uma fala: o principal e os das partes (fala dividida por marca de música). */
const lineFiles = (l: { audio: string | null; parts?: unknown }): string[] => {
  const files = new Set<string>();
  if (l.audio) files.add(l.audio);
  for (const p of parseAudioParts(l.parts) ?? []) if (p.path) files.add(p.path);
  return [...files];
};

const level = z.union([z.literal(1), z.literal(2)]);
const scope = z.union([z.literal("pool"), z.uuid()]);
const enumOf = (list: readonly string[]) => z.enum(list as [string, ...string[]]);
const IMAGE_EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

function sniffImage(bytes: Uint8Array): string | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
  if (bytes.length >= 8 && bytes[0] === 0x89 && ascii(1, 4) === "PNG") return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  return null;
}

function dataUrlImage(dataUrl: string): { bytes: Buffer; mime: string } | null {
  const m = /^data:(image\/(?:webp|png|jpeg));base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
  if (!m) return null;
  const bytes = Buffer.from(m[2], "base64");
  if (!bytes.byteLength || bytes.byteLength > 10 * 1024 * 1024) return null;
  return sniffImage(bytes) === m[1] ? { bytes, mime: m[1] } : null;
}

// --- Atos ------------------------------------------------------------------------------------

const actSchema = z
  .object({
    id: z.uuid().optional(),
    slug: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Slug só com letras minúsculas, números e hífen."),
    name: z.string().trim().min(1, "Nome obrigatório.").max(80),
    phase: enumOf(GUIDED_PHASES),
    category: enumOf(GUIDED_CATEGORIES),
    description: z.string().trim().max(2000).default(""),
    furniture: z.array(enumOf(FURNITURE_IDS)).default([]),
    tags: z.array(enumOf(RESTRICTION_IDS)).default([]),
    toys: z.array(enumOf(TOY_IDS)).default([]),
    requiredToy: enumOf(TOY_IDS).nullish(),
    minSeconds: z.number().int().min(20).max(1800).default(180),
    maxSeconds: z.number().int().min(20).max(1800).default(300),
    imagePrompt: z.string().trim().max(1500).default(""),
    storyActId: z.string().trim().nullish(),
    published: z.boolean().default(false),
    position: z.number().int().min(-100000).max(100000).optional(),
  })
  .refine((v) => v.minSeconds <= v.maxSeconds, { message: "Duração mínima maior que a máxima.", path: ["minSeconds"] })
  .refine((v) => (v.phase === "aquecimento") === (v.category === "aquecimento"), { message: "Passo de aquecimento usa a categoria aquecimento.", path: ["category"] })
  .refine((v) => (v.phase === "final") === (v.category === "final"), { message: "Ato final usa a categoria final (e só ele).", path: ["category"] })
  .refine((v) => !v.storyActId || isActId(v.storyActId), { message: "Ato dos contos inválido.", path: ["storyActId"] });

export type GuidedActInput = z.input<typeof actSchema>;

/** Cria/atualiza um ato, ato final ou passo de aquecimento. Devolve o id. Erros: validação, slug repetido. */
export async function saveGuidedAct(input: GuidedActInput): Promise<GuidedAdminResult<{ id: string }>> {
  const admin = await requireAdmin();
  const parsed = actSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Confira os campos." };
  const v = parsed.data;
  const row = {
    slug: v.slug,
    name: v.name,
    phase: v.phase as "aquecimento" | "ato" | "final",
    category: v.category as "aquecimento" | "exibicao" | "masturbacao" | "oral" | "posicao" | "anal" | "final",
    description: v.description,
    furniture: [...new Set(v.furniture)],
    tags: [...new Set(v.tags)],
    toys: [...new Set(v.toys)],
    required_toy: v.requiredToy ?? null,
    min_seconds: v.minSeconds,
    max_seconds: v.maxSeconds,
    image_prompt: v.imagePrompt,
    story_act_id: v.storyActId || null,
    published: v.published,
    ...(v.position !== undefined ? { position: v.position } : {}),
  };
  try {
    const id = await withViewer(admin.id, async (tx) => {
      if (v.id) {
        const [saved] = await tx.update(guided_acts).set(row).where(eq(guided_acts.id, v.id)).returning({ id: guided_acts.id });
        if (!saved) throw new Error("not_found");
        return saved.id;
      }
      const [{ max }] = await tx.select({ max: sql<number>`coalesce(max(${guided_acts.position}), 0)::int` }).from(guided_acts);
      const [saved] = await tx.insert(guided_acts).values({ position: Number(max) + 10, ...row }).returning({ id: guided_acts.id });
      return saved.id;
    });
    revalidate();
    return { ok: true, id };
  } catch (e) {
    if (pgErrorCode(e) === "23505") return { ok: false, error: "Já existe um ato com esse slug." };
    if (e instanceof Error && e.message === "not_found") return { ok: false, error: "Ato não encontrado." };
    return { ok: false, error: "Não foi possível salvar o ato." };
  }
}

/** Publica/despublica um ato (ele só entra na sessão com imagem e falas com áudio publicadas). */
export async function setGuidedActPublished(actId: string, published: boolean): Promise<GuidedAdminResult> {
  const admin = await requireAdmin();
  const id = z.uuid().safeParse(actId);
  if (!id.success) return { ok: false, error: "Ato inválido." };
  const done = await withViewer(admin.id, (tx) => tx.update(guided_acts).set({ published: Boolean(published) }).where(eq(guided_acts.id, id.data)).returning({ id: guided_acts.id }));
  if (!done.length) return { ok: false, error: "Ato não encontrado." };
  revalidate();
  return { ok: true };
}

/** Apaga o ato, as falas dele e os arquivos (imagem e áudios). */
export async function deleteGuidedAct(actId: string): Promise<GuidedAdminResult> {
  const admin = await requireAdmin();
  const id = z.uuid().safeParse(actId);
  if (!id.success) return { ok: false, error: "Ato inválido." };
  const files = await withViewer(admin.id, async (tx) => {
    const [act] = await tx.select({ image: guided_acts.image_path }).from(guided_acts).where(eq(guided_acts.id, id.data)).limit(1);
    if (!act) return null;
    const audios = await tx.select({ path: guided_lines.audio_path, parts: guided_lines.audio_parts }).from(guided_lines).where(eq(guided_lines.act_id, id.data));
    await tx.delete(guided_acts).where(eq(guided_acts.id, id.data));
    return [act.image, ...audios.flatMap((a) => lineFiles({ audio: a.path, parts: a.parts }))];
  });
  if (!files) return { ok: false, error: "Ato não encontrado." };
  await removeFiles(files);
  revalidate();
  return { ok: true };
}

/** Nova ordem (ids na ordem desejada; posições 10, 20, 30…). Serve para atos e passos de aquecimento. */
export async function reorderGuidedActs(actIds: string[]): Promise<GuidedAdminResult> {
  const admin = await requireAdmin();
  const ids = z.array(z.uuid()).min(1).max(500).safeParse(actIds);
  if (!ids.success) return { ok: false, error: "Ordem inválida." };
  await withViewer(admin.id, async (tx) => {
    for (const [i, id] of ids.data.entries()) await tx.update(guided_acts).set({ position: (i + 1) * 10 }).where(eq(guided_acts.id, id));
  });
  revalidate();
  return { ok: true };
}

// --- Falas -----------------------------------------------------------------------------------

const POOL_KINDS = new Set<GuidedLineKind>(GUIDED_POOL_KINDS);

const lineSchema = z
  .object({
    id: z.uuid().optional(),
    actId: z.uuid().nullish(),
    kind: enumOf(GUIDED_LINE_KINDS),
    level,
    toy: enumOf(TOY_IDS).nullish(),
    text: z.string().max(2000),
    /** Como o TTS xAI entrega a fala: auto (pelo tipo), soft (<soft>) ou plain (sem embrulho). Só vale na próxima narração. */
    delivery: enumOf(GUIDED_DELIVERIES).optional(),
    published: z.boolean().optional(),
    position: z.number().int().min(-100000).max(100000).optional(),
  })
  .refine((v) => POOL_KINDS.has(v.kind as GuidedLineKind) === !v.actId, { message: "Instrução e incentivo são de um ato; introdução, transição, brinquedo, continuar e pular são gerais." })
  .refine((v) => (v.kind === "brinquedo") === Boolean(v.toy), { message: "Fala de brinquedo precisa do brinquedo (e só ela)." });

export type GuidedLineInput = z.input<typeof lineSchema>;

/**
 * Cria/edita uma fala. O texto é limpo (marcas aceitas: GUIDED_TAGS em lib/guided/options.ts: [breath] [sigh] [moan]
 * [moan_loud] [moan_whisper] [pause] [pauseXs] [playmusic] [pausemusic]). Mudou o texto: o áudio antigo (e as partes) é
 * descartado (o banco limpa os caminhos e os arquivos são apagados) e a fala precisa ser narrada de novo, EXCETO se só mudou
 * o número X de um [pauseXs] (o silêncio é lido do texto na hora de montar a sessão). [pauseXs] fora de 1–60 s: erro. `delivery` não apaga o áudio:
 * vale na próxima narração.
 */
export async function saveGuidedLine(input: GuidedLineInput): Promise<GuidedAdminResult<{ id: string; text: string; audioCleared: boolean }>> {
  const admin = await requireAdmin();
  const parsed = lineSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Confira a fala." };
  const v = parsed.data;
  const kind = v.kind as GuidedLineKind;
  // [pauseXs] fora de 1–60 s: avisa em vez de a limpeza do texto descartá-la em silêncio.
  const silenceError = silenceMarksError(v.text);
  if (silenceError) return { ok: false, error: silenceError };
  const newText = v.id ? null : normalizeGuidedLine(v.text, kind);
  if (!v.id && !newText) return { ok: false, error: "A fala ficou vazia." };
  try {
    const out = await withViewer(admin.id, async (tx) => {
      if (v.id) {
        const [old] = await tx.select({ text: guided_lines.text, audio: guided_lines.audio_path, parts: guided_lines.audio_parts }).from(guided_lines).where(eq(guided_lines.id, v.id)).limit(1);
        if (!old) throw new Error("not_found");
        // Texto igual ao gravado (bruto): não renormaliza nem mexe no áudio (só publicar/despublicar, mudar posição...).
        const edit = resolveGuidedLineEdit(v.text, old.text, kind);
        if (!edit) throw new Error("empty");
        await tx
          .update(guided_lines)
          .set({
            act_id: v.actId ?? null,
            kind,
            level: v.level,
            toy: v.toy ?? null,
            ...(edit.changed ? { text: edit.text } : {}),
            ...(v.delivery !== undefined ? { delivery: v.delivery as GuidedDelivery } : {}),
            ...(v.published !== undefined ? { published: v.published } : {}),
            ...(v.position !== undefined ? { position: v.position } : {}),
          })
          .where(eq(guided_lines.id, v.id));
        // Mudar só o número X de um [pauseXs] não invalida o áudio (o banco decide igual: guided_narration_key); pôr, tirar
        // ou mover uma marca, sim.
        const cleared = edit.changed && narrationKey(edit.text) !== narrationKey(old.text) && Boolean(old.audio);
        return { id: v.id, text: edit.text, stale: cleared ? lineFiles({ audio: old.audio, parts: old.parts }) : [] };
      }
      const [{ max }] = await tx
        .select({ max: sql<number>`coalesce(max(${guided_lines.position}), 0)::int` })
        .from(guided_lines)
        .where(v.actId ? eq(guided_lines.act_id, v.actId) : isNull(guided_lines.act_id));
      const [row] = await tx
        .insert(guided_lines)
        .values({
          act_id: v.actId ?? null,
          kind,
          level: v.level,
          toy: v.toy ?? null,
          text: newText!,
          delivery: (v.delivery ?? "soft") as GuidedDelivery,
          style_version: GUIDED_STYLE_VERSION,
          published: v.published ?? false,
          position: v.position ?? Number(max) + 10,
        })
        .returning({ id: guided_lines.id });
      return { id: row.id, text: newText!, stale: [] as string[] };
    });
    await removeFiles(out.stale);
    revalidate();
    return { ok: true, id: out.id, text: out.text, audioCleared: out.stale.length > 0 };
  } catch (e) {
    if (e instanceof Error && e.message === "not_found") return { ok: false, error: "Fala não encontrada." };
    if (e instanceof Error && e.message === "empty") return { ok: false, error: "A fala ficou vazia." };
    if (pgErrorCode(e) === "23503") return { ok: false, error: "Ato não encontrado." };
    return { ok: false, error: "Não foi possível salvar a fala." };
  }
}

export async function deleteGuidedLine(lineId: string): Promise<GuidedAdminResult> {
  const admin = await requireAdmin();
  const id = z.uuid().safeParse(lineId);
  if (!id.success) return { ok: false, error: "Fala inválida." };
  const deleted = await withViewer(admin.id, (tx) => tx.delete(guided_lines).where(eq(guided_lines.id, id.data)).returning({ audio: guided_lines.audio_path, parts: guided_lines.audio_parts }));
  if (!deleted.length) return { ok: false, error: "Fala não encontrada." };
  await removeFiles(lineFiles({ audio: deleted[0].audio, parts: deleted[0].parts }));
  revalidate();
  return { ok: true };
}

export async function reorderGuidedLines(lineIds: string[]): Promise<GuidedAdminResult> {
  const admin = await requireAdmin();
  const ids = z.array(z.uuid()).min(1).max(500).safeParse(lineIds);
  if (!ids.success) return { ok: false, error: "Ordem inválida." };
  await withViewer(admin.id, async (tx) => {
    for (const [i, id] of ids.data.entries()) await tx.update(guided_lines).set({ position: (i + 1) * 10 }).where(eq(guided_lines.id, id));
  });
  revalidate();
  return { ok: true };
}

const scopeWhere = (s: string, lvl?: GuidedLevel, kind?: GuidedPoolKind): SQL | undefined =>
  and(
    s === "pool" ? isNull(guided_lines.act_id) : eq(guided_lines.act_id, s),
    lvl ? eq(guided_lines.level, lvl) : undefined,
    kind && s === "pool" ? eq(guided_lines.kind, kind) : undefined,
  );

/** `kind` só vale no banco geral (`scope: "pool"`): restringe a um tipo de fala (ex.: só `continuar`). */
const poolKind = z.enum(GUIDED_POOL_KINDS);

/**
 * Publica/despublica todas as falas de um escopo (`"pool"` = banco geral, ou o id do ato), opcionalmente de um nível e,
 * no banco geral, de um tipo (`kind`, ex.: `"continuar"` ou `"pular"`).
 */
export async function setGuidedLinesPublished(input: { scope: string; level?: 1 | 2; kind?: GuidedPoolKind; published: boolean }): Promise<GuidedAdminResult<{ count: number }>> {
  const admin = await requireAdmin();
  const parsed = z.object({ scope, level: level.optional(), kind: poolKind.optional(), published: z.boolean() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "Escopo inválido." };
  const rows = await withViewer(admin.id, (tx) =>
    tx
      .update(guided_lines)
      .set({ published: parsed.data.published })
      .where(scopeWhere(parsed.data.scope, parsed.data.level, parsed.data.kind))
      .returning({ id: guided_lines.id }),
  );
  revalidate();
  return { ok: true, count: rows.length };
}

/** Custo de referência de "Gerar falas" (uma chamada de texto) e de narrar o que ela cria. Não chama a Venice. */
export async function estimateGuidedLines(input: { scope: string; kind?: GuidedPoolKind }): Promise<GuidedAdminResult<{ textUsd: number; lines: number; narrationUsd: number; totalUsd: number }>> {
  const admin = await requireAdmin();
  const parsed = scope.safeParse(input?.scope);
  const kindParsed = poolKind.optional().safeParse(input?.kind);
  if (!parsed.success || !kindParsed.success) return { ok: false, error: "Escopo inválido." };
  const target = parsed.data === "pool" ? "pool" : "act";
  const only = target === "pool" ? kindParsed.data : undefined;
  const model = (await withViewer(admin.id, loadDefaultNarrator))?.tts_model ?? "tts-xai-v1";
  const lines = guidedLinesPerCall(target, only);
  const textUsd = guidedLinesCostUsd(target, only);
  const narrationUsd = guidedNarrationGuessUsd(lines, model, only === "continuar" || only === "pular" ? GUIDED_AVG_SHORT_LINE_CHARS : undefined);
  return { ok: true, textUsd, lines, narrationUsd, totalUsd: textUsd + narrationUsd };
}

/**
 * Gera com IA as falas de um escopo num nível: ato (3 instruções + 6 incentivos) ou `"pool"` (por padrão todos os tipos do
 * banco geral: 8 introduções, 3 transições, 2 por brinquedo, 12 de preenchimento `continuar` e 6 `pular`; `kind`
 * gera só um tipo). Nascem RASCUNHO, sem áudio e com `style_version` 2 (estilo de conversa natural). `replace: true` apaga
 * antes as falas daquele escopo, nível (e tipo, se `kind`) e os áudios. Devolve quantas criou, o custo, `rejected` (no
 * nível 1, falas descartadas por baixo calão ou termo anatômico cru; sempre 0 no nível 2) e `rejectedVariety` (descartadas
 * por repetirem outra do lote: duplicata, mesmo começo ou molde "ele faça… ela faça…").
 */
export async function generateGuidedLines(input: { scope: string; level: 1 | 2; replace?: boolean; kind?: GuidedPoolKind }): Promise<GuidedAdminResult<{ created: number; costUsd: number; rejected: number; rejectedVariety: number }>> {
  const admin = await requireAdmin();
  if (!veniceEnabled()) return NO_VENICE;
  const parsed = z.object({ scope, level, replace: z.boolean().default(false), kind: poolKind.optional() }).safeParse(input);
  if (!parsed.success) return { ok: false, error: "Escopo ou nível inválido." };
  const { scope: target, level: lvl, replace } = parsed.data;
  const onlyKind = target === "pool" ? parsed.data.kind : undefined;

  let prompt;
  if (target === "pool") prompt = buildGuidedPoolLinesPrompt({ level: lvl, kinds: onlyKind ? [onlyKind] : undefined });
  else {
    const [act] = await withViewer(admin.id, (tx) => tx.select().from(guided_acts).where(eq(guided_acts.id, target)).limit(1));
    if (!act) return { ok: false, error: "Ato não encontrado." };
    prompt = buildGuidedActLinesPrompt({ act: { name: act.name, phase: act.phase, description: act.description, toys: act.toys }, level: lvl });
  }

  let costUsd = 0;
  let lines;
  try {
    const out = await chat(prompt.messages, { jsonSchema: prompt.jsonSchema, maxTokens: target === "pool" && !onlyKind ? 9000 : 6000, temperature: 0.95 });
    costUsd = out.costUsd;
    const raw = parseJsonLoose<unknown>(out.content);
    lines = target === "pool" ? parseGuidedPoolLines(raw, lvl) : parseGuidedActLines(raw, lvl);
  } catch (e) {
    return { ok: false, error: publicErrorMessage(e, "Não foi possível gerar as falas.") };
  }
  // Nível 1: descarta falas com baixo calão/termo anatômico cru (lista barata; a revisão humana continua valendo).
  const { kept, rejected } = filterGuidedLevel(lines, lvl);
  // Variedade: descarta duplicata, mesmo começo repetido e o molde "ele faça… ela faça…" dentro do lote.
  const varied = filterGuidedVariety(kept);
  lines = varied.kept;
  if (!lines.length) {
    return {
      ok: false,
      error: rejected.length
        ? `As ${rejected.length} falas geradas fugiram do tom do nível 1 e foram descartadas. Tente de novo.`
        : varied.rejected.length
          ? "As falas geradas ficaram repetidas ou mecânicas e foram descartadas. Tente de novo."
          : "A IA não devolveu falas aproveitáveis. Tente de novo.",
    };
  }

  const removed = await withViewer(admin.id, async (tx) => {
    let old: { audio: string | null; parts: unknown }[] = [];
    if (replace) old = await tx.delete(guided_lines).where(scopeWhere(target, lvl, onlyKind)).returning({ audio: guided_lines.audio_path, parts: guided_lines.audio_parts });
    const [{ max }] = await tx.select({ max: sql<number>`coalesce(max(${guided_lines.position}), 0)::int` }).from(guided_lines).where(scopeWhere(target));
    await tx.insert(guided_lines).values(
      lines.map((l, i) => ({
        act_id: target === "pool" ? null : target,
        kind: l.kind,
        level: lvl,
        toy: l.toy,
        text: l.text,
        style_version: GUIDED_STYLE_VERSION,
        published: false,
        position: Number(max) + (i + 1) * 10,
      })),
    );
    return old.flatMap((o) => lineFiles({ audio: o.audio, parts: o.parts }));
  });
  await removeFiles(removed);
  revalidate();
  return { ok: true, created: lines.length, costUsd, rejected: rejected.length, rejectedVariety: varied.rejected.length };
}

// --- Narração --------------------------------------------------------------------------------

const narrateSchema = z.object({
  scope: z.union([z.literal("all"), scope]).default("all"),
  level: level.optional(),
  /** Só um tipo de fala do banco geral (ex.: `continuar`). */
  kind: poolKind.optional(),
  limit: z.number().int().min(1).max(12).default(6),
  /** Também renarra as falas com áudio de outra voz (a narradora mudou de voz). */
  includeStale: z.boolean().default(false),
});

/** Falas gerais `final` antigas: o plano não as usa mais (o final é um ato), então a narração e as contagens as ignoram. */
const notLegacyFinal = sql`not (${guided_lines.act_id} is null and ${guided_lines.kind} = 'final')`;

async function narrationQueue(adminId: string, input: z.output<typeof narrateSchema>) {
  return withViewer(adminId, async (tx) => {
    const narrator = await loadDefaultNarrator(tx);
    if (!narrator) return null;
    const where = and(
      notLegacyFinal,
      input.scope === "all" ? undefined : scopeWhere(input.scope),
      input.level ? eq(guided_lines.level, input.level) : undefined,
      input.kind ? eq(guided_lines.kind, input.kind) : undefined,
      input.includeStale ? or(isNull(guided_lines.audio_path), ne(guided_lines.voice, narrator.voice), isNull(guided_lines.voice)) : isNull(guided_lines.audio_path),
    );
    const pending = await tx
      .select({
        id: guided_lines.id,
        text: guided_lines.text,
        audio: guided_lines.audio_path,
        parts: guided_lines.audio_parts,
        kind: guided_lines.kind,
        delivery: guided_lines.delivery,
      })
      .from(guided_lines)
      .where(where)
      .orderBy(asc(guided_lines.act_id), asc(guided_lines.level), asc(guided_lines.position));
    return { narrator, pending };
  });
}

/**
 * Quantas falas faltam narrar no escopo, quantos pedidos de TTS isso faz (uma fala com [playmusic]/[pausemusic] vira um
 * pedido por parte) e o custo (TTS pelos caracteres que vão para a voz, sem as marcas de música). Não chama a Venice.
 */
export async function estimateGuidedNarration(input: z.input<typeof narrateSchema>): Promise<GuidedAdminResult<{ lines: number; requests: number; costUsd: number }>> {
  const admin = await requireAdmin();
  const parsed = narrateSchema.safeParse(input ?? {});
  if (!parsed.success) return { ok: false, error: "Escopo inválido." };
  const q = await narrationQueue(admin.id, parsed.data);
  if (!q) return { ok: false, error: "Cadastre a narradora antes." };
  const items = q.pending.map((p) => ({ text: p.text, kind: p.kind, delivery: p.delivery }));
  return { ok: true, lines: q.pending.length, requests: guidedNarrationRequests(items, q.narrator.tts_model), costUsd: guidedNarrationCostUsd(items, q.narrator.tts_model) };
}

/** Outra aba/pedido já narrou a fala enquanto esta narrava: o arquivo novo é descartado (o custo já foi pago). */
class AlreadyNarratedError extends Error {
  constructor(readonly costUsd: number) {
    super("A fala já foi narrada em outra aba.");
  }
}

type NarrateLine = { id: string; text: string; audio: string | null; parts: unknown; kind: GuidedLineKind; delivery: "auto" | "soft" | "plain" };

async function narrateOne(adminId: string, line: NarrateLine, voice: { voice: string; model: string; speed: number }) {
  const out = await narrateGuidedLineAudio(line, voice);
  // Compare-and-swap: grava só se o texto E o áudio ainda são os que foram lidos. Se outra aba gravou antes, descarta
  // os arquivos novos (nunca sobrescreve nem apaga o áudio dela).
  const saved = await withViewer(adminId, (tx) =>
    tx
      .update(guided_lines)
      .set({ audio_path: out.path, audio_seconds: out.seconds.toFixed(2), audio_parts: out.parts, voice: voice.voice })
      .where(and(eq(guided_lines.id, line.id), eq(guided_lines.text, line.text), line.audio ? eq(guided_lines.audio_path, line.audio) : isNull(guided_lines.audio_path)))
      .returning({ id: guided_lines.id }),
  );
  const newFiles = lineFiles({ audio: out.path, parts: out.parts });
  if (!saved.length) {
    await removeFiles(newFiles);
    const [cur] = await withViewer(adminId, (tx) => tx.select({ text: guided_lines.text, audio: guided_lines.audio_path }).from(guided_lines).where(eq(guided_lines.id, line.id)).limit(1));
    if (cur && cur.text === line.text && cur.audio && cur.audio !== line.audio) throw new AlreadyNarratedError(out.costUsd);
    throw withSpentCost(new Error("A fala mudou durante a narração."), out.costUsd);
  }
  // Apaga o áudio anterior (principal e partes), menos o que a narração nova reaproveitou (nenhum, na prática).
  await removeFiles(lineFiles({ audio: line.audio, parts: line.parts }).filter((f) => !newFiles.includes(f)));
  return out;
}

/** A fala ainda precisa deste áudio? (relido logo antes do TTS, para duas abas raramente pagarem a mesma fala). */
async function stillPending(adminId: string, line: { id: string; text: string; audio: string | null }) {
  const [cur] = await withViewer(adminId, (tx) => tx.select({ text: guided_lines.text, audio: guided_lines.audio_path }).from(guided_lines).where(eq(guided_lines.id, line.id)).limit(1));
  return Boolean(cur && cur.text === line.text && (cur.audio ?? null) === (line.audio ?? null));
}

/**
 * Narra um LOTE de falas sem áudio (até `limit`, padrão 6, 3 por vez) na voz da narradora padrão. O cliente chama de
 * novo enquanto `remaining > 0` (e para se `done` vier 0 com erro). `failed` lista as falas que deram erro neste lote.
 */
export async function narrateGuidedLines(
  input: z.input<typeof narrateSchema>,
): Promise<GuidedAdminResult<{ done: number; remaining: number; costUsd: number; failed: { lineId: string; error: string; costUsd?: number }[] }>> {
  const admin = await requireAdmin();
  if (!veniceEnabled()) return NO_VENICE;
  const parsed = narrateSchema.safeParse(input ?? {});
  if (!parsed.success) return { ok: false, error: "Escopo inválido." };
  const q = await narrationQueue(admin.id, parsed.data);
  if (!q) return { ok: false, error: "Cadastre a narradora antes." };
  const voice = { voice: q.narrator.voice, model: q.narrator.tts_model, speed: Number(q.narrator.speed) };
  const batch = q.pending.slice(0, parsed.data.limit);
  let done = 0;
  let skipped = 0;
  let costUsd = 0;
  const failed: { lineId: string; error: string; costUsd?: number }[] = [];
  const queue = [...batch];
  await Promise.all(
    Array.from({ length: Math.min(3, queue.length) }, async () => {
      for (let line = queue.shift(); line; line = queue.shift()) {
        try {
          // Outra aba já pegou esta fala: pula sem pagar (conta como resolvida, não volta em `remaining`).
          if (!(await stillPending(admin.id, line))) {
            skipped++;
            continue;
          }
          const out = await narrateOne(admin.id, line, voice);
          done++;
          costUsd += out.costUsd;
        } catch (e) {
          if (e instanceof AlreadyNarratedError) {
            skipped++;
            costUsd += e.costUsd;
            continue;
          }
          // Partes já cobradas antes da falha entram no custo do lote (e na própria falha, para a tela mostrar).
          const spent = spentCostOf(e);
          costUsd += spent;
          failed.push({ lineId: line.id, error: publicErrorMessage(e, "Falha ao narrar a fala."), ...(spent > 0 ? { costUsd: spent } : {}) });
        }
      }
    }),
  );
  if (done) revalidate();
  if (!done && !skipped && failed.length) return { ok: false, error: failed[0].error, ...(costUsd > 0 ? { costUsd } : {}) };
  return { ok: true, done, remaining: Math.max(0, q.pending.length - done - skipped), costUsd, failed };
}

/**
 * Narra (ou renarra) UMA fala na voz atual da narradora padrão. Devolve a URL assinada do novo áudio (a 1ª parte falada,
 * se a fala tem marca de música) e, nesse caso, `parts` com todas as partes (URL assinada, segundos, ação de música e texto).
 */
export async function narrateGuidedLine(
  lineId: string,
): Promise<GuidedAdminResult<{ audioUrl: string | null; seconds: number; costUsd: number; parts: { audioUrl: string | null; seconds: number; music: "play" | "pause" | null; text: string }[] | null }>> {
  const admin = await requireAdmin();
  if (!veniceEnabled()) return NO_VENICE;
  const id = z.uuid().safeParse(lineId);
  if (!id.success) return { ok: false, error: "Fala inválida." };
  const loaded = await withViewer(admin.id, async (tx) => {
    const [line] = await tx
      .select({ id: guided_lines.id, text: guided_lines.text, audio: guided_lines.audio_path, parts: guided_lines.audio_parts, kind: guided_lines.kind, delivery: guided_lines.delivery })
      .from(guided_lines)
      .where(eq(guided_lines.id, id.data))
      .limit(1);
    return { line, narrator: await loadDefaultNarrator(tx) };
  });
  if (!loaded.line) return { ok: false, error: "Fala não encontrada." };
  if (!loaded.narrator) return { ok: false, error: "Cadastre a narradora antes." };
  try {
    const out = await narrateOne(admin.id, loaded.line, { voice: loaded.narrator.voice, model: loaded.narrator.tts_model, speed: Number(loaded.narrator.speed) });
    revalidate();
    const urls = await signGuidedMediaFor(admin.id, lineFiles({ audio: out.path, parts: out.parts }));
    return {
      ok: true,
      audioUrl: urls.get(out.path) ?? null,
      seconds: out.seconds,
      costUsd: out.costUsd,
      parts: out.parts?.map((p) => ({ audioUrl: p.path ? (urls.get(p.path) ?? null) : null, seconds: p.seconds, music: p.music, text: p.text })) ?? null,
    };
  } catch (e) {
    const spent = spentCostOf(e);
    return { ok: false, error: publicErrorMessage(e, "Falha ao narrar a fala."), ...(spent > 0 ? { costUsd: spent } : {}) };
  }
}

// --- Imagem do ato -----------------------------------------------------------------------------

/** Custo de "Gerar imagem" (2 variantes). */
export async function estimateGuidedActImage(): Promise<GuidedAdminResult<{ costUsd: number }>> {
  await requireAdmin();
  return { ok: true, costUsd: guidedActImageCostUsd() };
}

/**
 * Gera 2 variantes da ilustração do ato (data URLs, nada é gravado). Estilo fixo (lib/guided/image.ts) + a pose do
 * `image_prompt` sanitizada; Seedream e, se borrar/bloquear, Qwen. O modelo desenha preto sobre branco e o servidor
 * converte para as cores do site (fundo roxo quase preto, traços rosa claro; sem custo extra). Escolha com saveGuidedActImage.
 */
export async function generateGuidedActImage(actId: string): Promise<GuidedAdminResult<{ images: string[]; prompt: string; costUsd: number; models: string[] }>> {
  const admin = await requireAdmin();
  if (!veniceEnabled()) return NO_VENICE;
  const id = z.uuid().safeParse(actId);
  if (!id.success) return { ok: false, error: "Ato inválido." };
  const [act] = await withViewer(admin.id, (tx) => tx.select().from(guided_acts).where(eq(guided_acts.id, id.data)).limit(1));
  if (!act) return { ok: false, error: "Ato não encontrado." };
  if (!act.image_prompt.trim()) return { ok: false, error: "Descreva a pose (em inglês) antes de gerar." };
  const prompt = guidedActImagePrompt(act);
  const results = await Promise.allSettled([0, 1].map(() => generateSceneImage(prompt, { aspect: "1:1", negative: GUIDED_ACT_NEGATIVE })));
  const costUsd = results.reduce((s, r) => s + (r.status === "fulfilled" ? r.value.costUsd : Number((r.reason as { costUsd?: number })?.costUsd ?? 0)), 0);
  const images: string[] = [];
  const models: string[] = [];
  for (const r of results) {
    if (r.status !== "fulfilled") continue;
    try {
      const out = await toGuidedPalette(Buffer.from(r.value.image.base64, "base64"), r.value.image.mime);
      images.push(`data:${out.mime};base64,${Buffer.from(out.bytes).toString("base64")}`);
      models.push(r.value.model);
    } catch (e) {
      console.error("[guided-image] conversão de cores falhou:", e instanceof Error ? e.message : e);
    }
  }
  if (!images.length) {
    const reason = results.find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
    return { ok: false, error: reason ? publicErrorMessage(reason.reason, "Não foi possível gerar a imagem.") : "A imagem foi gerada, mas não deu para aplicar as cores do site.", costUsd };
  }
  return { ok: true, images, prompt, costUsd, models };
}

async function storeActImage(adminId: string, actId: string, bytes: Buffer | Uint8Array, mime: string): Promise<GuidedAdminResult<{ imageUrl: string | null }>> {
  const [act] = await withViewer(adminId, (tx) => tx.select({ old: guided_acts.image_path }).from(guided_acts).where(eq(guided_acts.id, actId)).limit(1));
  if (!act) return { ok: false, error: "Ato não encontrado." };
  // Toda ilustração gravada passa pelas cores do site: preto sobre branco vira roxo escuro + rosa claro; uma imagem que já
  // tem fundo escuro fica como está. O nome leva a marca "-dk" (já no estilo novo), usada pela conversão em lote.
  let img: Awaited<ReturnType<typeof toGuidedPalette>>;
  try {
    img = await toGuidedPalette(bytes, mime);
  } catch {
    return { ok: false, error: "Não foi possível ler a imagem." };
  }
  const path = `atos/${actId}-${Date.now()}${GUIDED_DARK_MARK}.${IMAGE_EXT[img.mime]}`;
  const { error } = await bucket().upload(path, img.bytes, { contentType: img.mime });
  if (error) return { ok: false, error: "Falha ao salvar a imagem." };
  const saved = await withViewer(adminId, (tx) => tx.update(guided_acts).set({ image_path: path }).where(eq(guided_acts.id, actId)).returning({ id: guided_acts.id })).catch(() => []);
  if (!saved.length) {
    await removeFiles([path]);
    return { ok: false, error: "Falha ao registrar a imagem." };
  }
  await removeFiles([act.old]);
  revalidate();
  const urls = await signGuidedMediaFor(adminId, [path]);
  return { ok: true, imageUrl: urls.get(path) ?? null };
}

/**
 * Converte para as cores do site as ilustrações JÁ gravadas (brancas), sem chamar a IA e sem custo. Idempotente:
 * pula as marcadas "-dk" e as que já têm fundo escuro. A imagem antiga só é apagada depois de a nova estar gravada e
 * registrada; se qualquer passo falhar, a original continua valendo.
 */
export async function convertGuidedActImages(): Promise<GuidedAdminResult<{ converted: number; skipped: number; failed: { name: string; error: string }[] }>> {
  const admin = await requireAdmin();
  const acts = await withViewer(admin.id, (tx) => tx.select({ id: guided_acts.id, name: guided_acts.name, image: guided_acts.image_path }).from(guided_acts).where(sql`${guided_acts.image_path} is not null`));
  let converted = 0;
  let skipped = 0;
  const failed: { name: string; error: string }[] = [];
  for (const act of acts) {
    const old = act.image;
    if (!old || isMarkedDark(old)) {
      skipped++;
      continue;
    }
    const fail = (error: string) => failed.push({ name: act.name, error });
    const { data, error } = await bucket().download(old);
    if (error || !data) {
      fail("Não foi possível baixar a imagem.");
      continue;
    }
    let out: Awaited<ReturnType<typeof toGuidedPalette>>;
    try {
      const bytes = new Uint8Array(await data.arrayBuffer());
      out = await toGuidedPalette(bytes, sniffImage(bytes) ?? "image/png");
    } catch {
      fail("Arquivo de imagem ilegível.");
      continue;
    }
    if (!out.converted) {
      skipped++; // já tinha fundo escuro (enviada à mão no estilo novo)
      continue;
    }
    const path = `atos/${act.id}-${Date.now()}${GUIDED_DARK_MARK}.png`;
    const up = await bucket().upload(path, out.bytes, { contentType: out.mime });
    if (up.error) {
      fail("Falha ao salvar a nova imagem.");
      continue;
    }
    // Só troca se o ato ainda aponta para a imagem lida (evita atropelar uma imagem nova escolhida nesse meio tempo).
    const saved = await withViewer(admin.id, (tx) =>
      tx.update(guided_acts).set({ image_path: path }).where(and(eq(guided_acts.id, act.id), eq(guided_acts.image_path, old))).returning({ id: guided_acts.id }),
    ).catch(() => []);
    if (!saved.length) {
      await removeFiles([path]);
      fail("Falha ao registrar a nova imagem (a original foi mantida).");
      continue;
    }
    await removeFiles([old]);
    converted++;
  }
  if (converted) revalidate();
  return { ok: true, converted, skipped, failed };
}

/** Grava como ilustração do ato uma das variantes de generateGuidedActImage (apaga a anterior). */
export async function saveGuidedActImage(actId: string, dataUrl: string): Promise<GuidedAdminResult<{ imageUrl: string | null }>> {
  const admin = await requireAdmin();
  const id = z.uuid().safeParse(actId);
  if (!id.success) return { ok: false, error: "Ato inválido." };
  const img = typeof dataUrl === "string" ? dataUrlImage(dataUrl) : null;
  if (!img) return { ok: false, error: "Imagem inválida." };
  return storeActImage(admin.id, id.data, img.bytes, img.mime);
}

/** Upload manual da ilustração. FormData: `actId`, `file` (PNG/JPG/WEBP até 10 MB). */
export async function uploadGuidedActImage(formData: FormData): Promise<GuidedAdminResult<{ imageUrl: string | null }>> {
  const admin = await requireAdmin();
  const id = z.uuid().safeParse(formData.get("actId"));
  if (!id.success) return { ok: false, error: "Ato inválido." };
  const file = formData.get("file");
  if (!(file instanceof File) || !file.size) return { ok: false, error: "Escolha uma imagem." };
  if (file.size > 10 * 1024 * 1024) return { ok: false, error: "A imagem pode ter até 10 MB." };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = sniffImage(bytes);
  if (!mime) return { ok: false, error: "Use PNG, JPG ou WEBP." };
  return storeActImage(admin.id, id.data, bytes, mime);
}

// --- Músicas -----------------------------------------------------------------------------------

const musicSchema = z.object({
  id: z.uuid().optional(),
  title: z.string().trim().min(1, "Título obrigatório.").max(80),
  prompt: z.string().trim().min(1, "Descreva o estilo.").max(3000),
  seconds: z.number().int().min(30).max(300).default(90),
  published: z.boolean().default(false),
  position: z.number().int().min(-100000).max(100000).optional(),
});

/** Cria/edita uma música (`prompt` = o estilo, em inglês; o prefixo instrumental é posto ao gerar). */
export async function saveGuidedMusic(input: z.input<typeof musicSchema>): Promise<GuidedAdminResult<{ id: string }>> {
  const admin = await requireAdmin();
  const parsed = musicSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Confira os campos." };
  const { id, position, ...row } = parsed.data;
  const saved = await withViewer(admin.id, async (tx) => {
    if (id) return tx.update(guided_music).set({ ...row, ...(position !== undefined ? { position } : {}) }).where(eq(guided_music.id, id)).returning({ id: guided_music.id });
    const [{ max }] = await tx.select({ max: sql<number>`coalesce(max(${guided_music.position}), 0)::int` }).from(guided_music);
    return tx.insert(guided_music).values({ ...row, position: position ?? Number(max) + 10 }).returning({ id: guided_music.id });
  });
  if (!saved.length) return { ok: false, error: "Música não encontrada." };
  revalidate();
  return { ok: true, id: saved[0].id };
}

export async function setGuidedMusicPublished(musicId: string, published: boolean): Promise<GuidedAdminResult> {
  const admin = await requireAdmin();
  const id = z.uuid().safeParse(musicId);
  if (!id.success) return { ok: false, error: "Música inválida." };
  const rows = await withViewer(admin.id, (tx) => tx.update(guided_music).set({ published: Boolean(published) }).where(eq(guided_music.id, id.data)).returning({ audio: guided_music.audio_path }));
  if (!rows.length) return { ok: false, error: "Música não encontrada." };
  revalidate();
  return { ok: true };
}

export async function deleteGuidedMusic(musicId: string): Promise<GuidedAdminResult> {
  const admin = await requireAdmin();
  const id = z.uuid().safeParse(musicId);
  if (!id.success) return { ok: false, error: "Música inválida." };
  const rows = await withViewer(admin.id, (tx) => tx.delete(guided_music).where(eq(guided_music.id, id.data)).returning({ audio: guided_music.audio_path }));
  if (!rows.length) return { ok: false, error: "Música não encontrada." };
  await removeFiles([rows[0].audio]);
  revalidate();
  return { ok: true };
}

/** Custo de gerar uma faixa (pelo tamanho cadastrado). */
export async function estimateGuidedMusic(musicId: string): Promise<GuidedAdminResult<{ costUsd: number }>> {
  const admin = await requireAdmin();
  const id = z.uuid().safeParse(musicId);
  if (!id.success) return { ok: false, error: "Música inválida." };
  const [m] = await withViewer(admin.id, (tx) => tx.select().from(guided_music).where(eq(guided_music.id, id.data)).limit(1));
  if (!m) return { ok: false, error: "Música não encontrada." };
  return { ok: true, costUsd: guidedMusicTrackCostUsd(m.seconds, m.model) };
}

/** Marca de "pedido em andamento" em guided_music.queue_id (antes de a Venice devolver o id da fila). */
const MUSIC_CLAIM_PREFIX = "pedindo:";
/** Um pedido "em andamento" mais velho que isto é considerado abandonado (o servidor caiu no meio). */
const MUSIC_CLAIM_STALE = sql`now() - interval '5 minutes'`;

/**
 * Põe a música na fila da Venice. Depois, chame checkGuidedMusic a cada ~5 s até `status: "done"` (ou erro).
 * Atômico: dois cliques/abas não pagam duas vezes (a reserva é um update condicional em `queue_id`). Recusa se já há
 * pedido na fila, ou se a faixa já tem áudio e não veio `{ replace: true }` (regerar de propósito).
 */
export async function queueGuidedMusic(musicId: string, opts: { replace?: boolean } = {}): Promise<GuidedAdminResult<{ queueId: string; costUsd: number }>> {
  const admin = await requireAdmin();
  if (!veniceEnabled()) return NO_VENICE;
  const id = z.uuid().safeParse(musicId);
  if (!id.success) return { ok: false, error: "Música inválida." };
  const claim = `${MUSIC_CLAIM_PREFIX}${randomUUID()}`;
  const replace = opts?.replace === true;
  const [m] = await withViewer(admin.id, (tx) =>
    tx
      .update(guided_music)
      .set({ queue_id: claim, updated_at: sql`now()` })
      .where(
        and(
          eq(guided_music.id, id.data),
          or(isNull(guided_music.queue_id), and(sql`${guided_music.queue_id} like ${MUSIC_CLAIM_PREFIX + "%"}`, sql`${guided_music.updated_at} < ${MUSIC_CLAIM_STALE}`)),
          replace ? undefined : isNull(guided_music.audio_path),
        ),
      )
      .returning(),
  );
  if (!m) {
    const [cur] = await withViewer(admin.id, (tx) => tx.select({ queue: guided_music.queue_id, audio: guided_music.audio_path }).from(guided_music).where(eq(guided_music.id, id.data)).limit(1));
    if (!cur) return { ok: false, error: "Música não encontrada." };
    if (cur.queue) return { ok: false, error: "Esta música já está sendo gerada. Aguarde terminar." };
    return { ok: false, error: "Esta música já tem áudio. Use “Gerar de novo” para substituir." };
  }
  try {
    const queueId = await queueMusic(buildGuidedMusicPrompt(m.prompt, m.model), { model: m.model, seconds: m.seconds });
    await withViewer(admin.id, (tx) => tx.update(guided_music).set({ queue_id: queueId }).where(and(eq(guided_music.id, m.id), eq(guided_music.queue_id, claim))));
    return { ok: true, queueId, costUsd: guidedMusicTrackCostUsd(m.seconds, m.model) };
  } catch (e) {
    await withViewer(admin.id, (tx) => tx.update(guided_music).set({ queue_id: null }).where(and(eq(guided_music.id, m.id), eq(guided_music.queue_id, claim))));
    return { ok: false, error: publicErrorMessage(e, "Não foi possível pedir a música.") };
  }
}

/**
 * Confere a fila. `processing` = ainda gerando (tente de novo em ~5 s); `done` = arquivo salvo (`audioUrl` assinada; a
 * faixa antiga é apagada); `idle` = nada na fila. Falha na Venice limpa a fila e devolve erro.
 */
export async function checkGuidedMusic(musicId: string): Promise<GuidedAdminResult<{ status: "processing" | "done" | "idle"; audioUrl?: string | null }>> {
  const admin = await requireAdmin();
  const id = z.uuid().safeParse(musicId);
  if (!id.success) return { ok: false, error: "Música inválida." };
  const [m] = await withViewer(admin.id, (tx) => tx.select().from(guided_music).where(eq(guided_music.id, id.data)).limit(1));
  if (!m) return { ok: false, error: "Música não encontrada." };
  if (!m.queue_id) return { ok: true, status: "idle" };
  // Pedido ainda indo para a Venice (queueGuidedMusic em andamento).
  if (m.queue_id.startsWith(MUSIC_CLAIM_PREFIX)) return { ok: true, status: "processing" };
  let file;
  try {
    file = await retrieveAudio(m.queue_id, m.model);
  } catch (e) {
    if (e instanceof VeniceAudioFailedError) {
      await withViewer(admin.id, (tx) => tx.update(guided_music).set({ queue_id: null }).where(and(eq(guided_music.id, m.id), eq(guided_music.queue_id, m.queue_id!))));
      return { ok: false, error: "A Venice não conseguiu gerar a música. Tente de novo." };
    }
    return { ok: false, error: publicErrorMessage(e, "Não foi possível consultar a música.") };
  }
  if (!file) return { ok: true, status: "processing" };
  const spec = musicSpec(m.model);
  const path = `musicas/${m.id}-${randomUUID().slice(0, 8)}.${spec.file.ext}`;
  const { error } = await bucket().upload(path, file.data, { contentType: spec.file.contentType });
  if (error) return { ok: false, error: "Falha ao salvar a música." };
  // Idempotente: só grava quem ainda encontra o MESMO pedido na fila (dois polls ao mesmo tempo: o outro descarta o
  // próprio arquivo e devolve a faixa já salva).
  const won = await withViewer(admin.id, (tx) =>
    tx
      .update(guided_music)
      .set({ audio_path: path, queue_id: null })
      .where(and(eq(guided_music.id, m.id), eq(guided_music.queue_id, m.queue_id!)))
      .returning({ id: guided_music.id }),
  );
  if (!won.length) {
    await removeFiles([path]);
    const [cur] = await withViewer(admin.id, (tx) => tx.select({ audio: guided_music.audio_path, queue: guided_music.queue_id }).from(guided_music).where(eq(guided_music.id, m.id)).limit(1));
    if (cur?.queue) return { ok: true, status: "processing" };
    const urls = cur?.audio ? await signGuidedMediaFor(admin.id, [cur.audio]) : new Map<string, string>();
    return { ok: true, status: cur?.audio ? "done" : "idle", audioUrl: cur?.audio ? (urls.get(cur.audio) ?? null) : null };
  }
  await removeFiles([m.audio_path]);
  await completeAudio(m.queue_id, m.model);
  revalidate();
  const urls = await signGuidedMediaFor(admin.id, [path]);
  return { ok: true, status: "done", audioUrl: urls.get(path) ?? null };
}

// --- Narradora ---------------------------------------------------------------------------------

const narratorSchema = z.object({
  id: z.uuid().optional(),
  name: z.string().trim().min(1, "Nome obrigatório.").max(60),
  description: z.string().trim().max(1000).default(""),
  visual: z.string().trim().max(1000).default(""),
  voice: z.string().trim().min(1),
  ttsModel: z.string().trim().min(1).refine(isSelectableTtsModel, "Modelo de voz inválido.").default("tts-xai-v1"),
  speed: z.number().min(0.7).max(1.5).default(0.9),
  avatarAlt: z.string().trim().max(200).nullish(),
  published: z.boolean().default(true),
  isDefault: z.boolean().default(false),
});

/**
 * Cria/edita a narradora. Trocar a voz NÃO renarra nada: as falas antigas ficam com a voz antiga até
 * narrateGuidedLines({ includeStale: true }) (o admin vê quantas estão desatualizadas em getGuidedAdminOverview).
 */
export async function saveGuidedNarrator(input: z.input<typeof narratorSchema>): Promise<GuidedAdminResult<{ id: string }>> {
  const admin = await requireAdmin();
  const parsed = narratorSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0]?.message ?? "Confira os campos." };
  const v = parsed.data;
  if (!voiceIdSchemaFor(v.ttsModel).safeParse(v.voice).success) return { ok: false, error: "Voz inválida para o modelo de narração." };
  const row = {
    name: v.name,
    description: v.description,
    visual: v.visual,
    voice: v.voice,
    tts_model: v.ttsModel,
    speed: v.speed.toFixed(2),
    avatar_alt: v.avatarAlt || null,
    published: v.published,
    is_default: v.isDefault,
  };
  try {
    const id = await withViewer(admin.id, async (tx) => {
      if (v.isDefault) await tx.update(guided_narrators).set({ is_default: false }).where(and(eq(guided_narrators.is_default, true), v.id ? ne(guided_narrators.id, v.id) : undefined));
      const saved = v.id
        ? await tx.update(guided_narrators).set(row).where(eq(guided_narrators.id, v.id)).returning({ id: guided_narrators.id })
        : await tx.insert(guided_narrators).values(row).returning({ id: guided_narrators.id });
      if (!saved.length) throw new Error("not_found");
      return saved[0].id;
    });
    revalidate();
    return { ok: true, id };
  } catch (e) {
    if (e instanceof Error && e.message === "not_found") return { ok: false, error: "Narradora não encontrada." };
    return { ok: false, error: "Não foi possível salvar a narradora." };
  }
}

/** Anti-abuso da prévia: uma por segundo POR MODELO (cada modelo tem o próprio limite de requisições). */
const lastPreviewAt = new Map<string, number>();

/**
 * Prévia curta da voz (data URL MP3), com as marcas e o <soft> como nas falas (só o xAI as entende; nos outros modelos elas saem
 * do texto). `ttsModel`: xAI, ElevenLabs, Gemini ou MiniMax (padrão xAI); a voz é validada contra ele. `text` até 400 caracteres;
 * vazio = frase padrão. ElevenLabs e Gemini recusam texto sexual (o erro diz isso).
 */
export async function previewGuidedNarratorVoice(input: { voice: string; speed?: number; ttsModel?: string; text?: string }): Promise<GuidedAdminResult<{ audio: string; costUsd: number; model: string; characters: number }>> {
  await requireAdmin();
  if (!veniceEnabled()) return NO_VENICE;
  const model = input?.ttsModel || "tts-xai-v1";
  if (!isSelectableTtsModel(model)) return { ok: false, error: "Modelo de voz inválido." };
  if (!voiceIdSchemaFor(model).safeParse(input?.voice).success) return { ok: false, error: "Voz inválida para o modelo de narração." };
  const speed = z.number().min(0.7).max(1.5).catch(0.9).parse(input?.speed ?? 0.9);
  if (Date.now() - (lastPreviewAt.get(model) ?? 0) < 1000) return { ok: false, error: "Aguarde um instante entre as prévias." };
  lastPreviewAt.set(model, Date.now());
  const sample = normalizeGuidedLine((input?.text || "Oi, vocês dois. [breath] Cheguem mais perto… [pause] Eu quero ver tudo de pertinho.").slice(0, VOICE_SAMPLE_MAX_CHARS), "incentivo");
  const text = guidedTtsText(sample, model);
  if (!text) return { ok: false, error: "O trecho ficou vazio." };
  try {
    const { audio } = await speechWithRateLimit(text, { voice: input.voice, model, language: "pt-BR", speed });
    return { ok: true, audio: `data:audio/mpeg;base64,${audio.toString("base64")}`, costUsd: guidedNarrationCostUsd([sample], model), model, characters: text.length };
  } catch (e) {
    return { ok: false, error: ttsRefusalMessage(e, model) ?? publicErrorMessage(e, "Não foi possível gerar a prévia.") };
  }
}

export type GuidedVoiceModelGroup = VoiceModelGroup & {
  /** US$ para narrar 1.000 caracteres neste modelo (o texto que vai ao TTS). */
  per1000CharsUsd: number;
};

/**
 * Lista unificada de vozes para a narradora do Prazer Guiado: xAI, ElevenLabs, Gemini e MiniMax agrupados por modelo.
 * Referência de custo (`estimatedCostUsd` de cada grupo) = narrar TODAS as falas de texto do catálogo atual (`guided_lines`,
 * sem as `final` legadas; é o que "Renarrar" faria com a voz nova), contando os caracteres que vão àquele modelo (marcas do xAI
 * saem nos outros). `per1000CharsUsd` serve para a pessoa escalar a conta. Sem falas no catálogo, usa-se 0 e só `per1000CharsUsd` vale.
 * `current` = modelo e voz da narradora (`narratorId`, senão a padrão); ElevenLabs e Gemini recusam texto sexual explícito
 * (as falas do nível 2 são explícitas), por isso `refusesExplicit` vem true neles.
 */
export async function getGuidedVoiceCatalog(narratorId?: string): Promise<GuidedAdminResult<{ models: GuidedVoiceModelGroup[]; current: { model: string; voice: string } | null; lines: number; sampleMaxChars: number }>> {
  const admin = await requireAdmin();
  const id = narratorId === undefined ? undefined : z.uuid().safeParse(narratorId);
  if (id && !id.success) return { ok: false, error: "Narradora inválida." };
  try {
    const { narrator, lines } = await withViewer(admin.id, async (tx) => {
      const narrator = id?.success ? ((await tx.select().from(guided_narrators).where(eq(guided_narrators.id, id.data)).limit(1))[0] ?? null) : await loadDefaultNarrator(tx);
      const lines = await tx
        .select({ text: guided_lines.text, kind: guided_lines.kind, delivery: guided_lines.delivery })
        .from(guided_lines)
        .where(notLegacyFinal);
      return { narrator, lines };
    });
    const items = lines.map((l) => ({ text: l.text, kind: l.kind, delivery: l.delivery }));
    const models = voiceModelGroups((m) => guidedTtsCharacters(items, m)).map((g) => ({ ...g, per1000CharsUsd: ttsCostUsd(1000, g.model) }));
    return { ok: true, models, current: narrator ? { model: narrator.tts_model, voice: narrator.voice } : null, lines: lines.length, sampleMaxChars: VOICE_SAMPLE_MAX_CHARS };
  } catch {
    return { ok: false, error: "Não foi possível carregar as vozes." };
  }
}

/** Custo do avatar (2 retratos). */
export async function estimateGuidedNarratorAvatar(): Promise<GuidedAdminResult<{ costUsd: number }>> {
  await requireAdmin();
  return { ok: true, costUsd: guidedAvatarCostUsd() };
}

/** 2 retratos 1:1 (vestida, busto) a partir da aparência (`visual`). Nada é gravado: escolha com saveGuidedNarratorAvatar. */
export async function generateGuidedNarratorAvatars(narratorId: string): Promise<GuidedAdminResult<{ images: string[]; prompt: string; costUsd: number }>> {
  const admin = await requireAdmin();
  if (!veniceEnabled()) return NO_VENICE;
  const id = z.uuid().safeParse(narratorId);
  if (!id.success) return { ok: false, error: "Narradora inválida." };
  const [n] = await withViewer(admin.id, (tx) => tx.select().from(guided_narrators).where(eq(guided_narrators.id, id.data)).limit(1));
  if (!n) return { ok: false, error: "Narradora não encontrada." };
  if (!n.visual.trim()) return { ok: false, error: "Preencha a aparência antes de gerar." };
  const prompt = buildPortraitPrompt({ kind: "individual", name: n.name, age: 30, visual: n.visual });
  try {
    // Mesmo caminho dos avatares das personagens: Seedream, com o Qwen Image 3 Pro se borrar/bloquear/falhar.
    const out = await generateImageVariants(prompt, { aspect: "1:1", variants: 2, model: veniceModels.image() });
    if (!out.images.length) return { ok: false, error: "A Venice não devolveu imagens. Tente de novo." };
    return { ok: true, images: out.images.map((i) => `data:${i.mime};base64,${i.base64}`), prompt, costUsd: out.costUsd };
  } catch (e) {
    return { ok: false, error: publicErrorMessage(e, "Falha ao gerar o avatar.") };
  }
}

/** Grava o avatar escolhido (character-avatars/guia-<id>/<ts>.<ext>, público por /media) e apaga o anterior. */
export async function saveGuidedNarratorAvatar(narratorId: string, dataUrl: string): Promise<GuidedAdminResult<{ avatarUrl: string }>> {
  const admin = await requireAdmin();
  const id = z.uuid().safeParse(narratorId);
  if (!id.success) return { ok: false, error: "Narradora inválida." };
  const img = typeof dataUrl === "string" ? dataUrlImage(dataUrl) : null;
  if (!img) return { ok: false, error: "Imagem inválida." };
  const r = await storeImageAvatar(admin.id, id.data, img.bytes, img.mime);
  if (r.ok) revalidate();
  return r;
}

/** Upload manual do avatar. FormData: `narratorId`, `file` (PNG/JPG/WEBP até 10 MB). */
export async function uploadGuidedNarratorAvatar(formData: FormData): Promise<GuidedAdminResult<{ avatarUrl: string }>> {
  const admin = await requireAdmin();
  const id = z.uuid().safeParse(formData.get("narratorId"));
  if (!id.success) return { ok: false, error: "Narradora inválida." };
  const file = formData.get("file");
  if (!(file instanceof File) || !file.size) return { ok: false, error: "Escolha uma imagem." };
  if (file.size > 10 * 1024 * 1024) return { ok: false, error: "A imagem pode ter até 10 MB." };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = sniffImage(bytes);
  if (!mime) return { ok: false, error: "Use PNG, JPG ou WEBP." };
  const r = await storeImageAvatar(admin.id, id.data, bytes, mime);
  if (r.ok) revalidate();
  return r;
}

// --- "Gerar tudo que falta" ----------------------------------------------------------------------

/**
 * Quanto custa completar o catálogo: falas que faltam gerar (escopos × níveis sem nenhuma fala), narração das falas sem
 * áudio (+ estimativa das que ainda vão ser geradas), imagens que faltam e músicas sem áudio. Não chama a Venice.
 */
export async function estimateGuidedMissing(): Promise<
  GuidedAdminResult<{
    linesToGenerate: { scope: string; level: 1 | 2 }[];
    /** Tipos do banco geral que faltam num nível que JÁ tem outras falas gerais (ex.: `continuar`, `pular` em bancos antigos): gere com `generateGuidedLines({ scope: "pool", level, kind })`. */
    poolKindsToGenerate: { level: 1 | 2; kind: GuidedPoolKind }[];
    linesToNarrate: number;
    imagesMissing: string[];
    musicMissing: string[];
    textUsd: number;
    narrationUsd: number;
    imagesUsd: number;
    musicUsd: number;
    totalUsd: number;
  }>
> {
  const admin = await requireAdmin();
  const data = await withViewer(admin.id, async (tx) => {
    const acts = await tx.select({ id: guided_acts.id, image: guided_acts.image_path }).from(guided_acts);
    const counts = await tx
      .select({ act: guided_lines.act_id, level: guided_lines.level, kind: guided_lines.kind, n: sql<number>`count(*)::int` })
      .from(guided_lines)
      .groupBy(guided_lines.act_id, guided_lines.level, guided_lines.kind);
    const noAudio = await tx.select({ text: guided_lines.text, kind: guided_lines.kind, delivery: guided_lines.delivery }).from(guided_lines).where(and(isNull(guided_lines.audio_path), notLegacyFinal));
    const music = await tx.select({ id: guided_music.id, seconds: guided_music.seconds, model: guided_music.model, audio: guided_music.audio_path }).from(guided_music);
    const narrator = await loadDefaultNarrator(tx);
    return { acts, counts, noAudio, music, model: narrator?.tts_model ?? "tts-xai-v1" };
  });
  const has = new Set(data.counts.map((c) => `${c.act ?? "pool"}|${c.level}`));
  const linesToGenerate: { scope: string; level: 1 | 2 }[] = [];
  for (const s of ["pool", ...data.acts.map((a) => a.id)]) for (const l of [1, 2] as const) if (!has.has(`${s}|${l}`)) linesToGenerate.push({ scope: s, level: l });
  // Nível com falas gerais mas sem algum tipo (bancos criados antes de `continuar`/`pular`).
  const poolHas = new Set(data.counts.filter((c) => !c.act).map((c) => `${c.level}|${c.kind}`));
  const poolLevelHasAny = (l: 1 | 2) => data.counts.some((c) => !c.act && c.level === l);
  const poolKindsToGenerate: { level: 1 | 2; kind: GuidedPoolKind }[] = [];
  for (const l of [1, 2] as const) {
    if (!poolLevelHasAny(l)) continue;
    for (const kind of ["continuar", "pular"] as const) if (!poolHas.has(`${l}|${kind}`)) poolKindsToGenerate.push({ level: l, kind });
  }
  const textUsd =
    linesToGenerate.reduce((sum, x) => sum + guidedLinesCostUsd(x.scope === "pool" ? "pool" : "act"), 0) +
    poolKindsToGenerate.reduce((sum, x) => sum + guidedLinesCostUsd("pool", x.kind), 0);
  const futureLines =
    linesToGenerate.reduce((sum, x) => sum + guidedLinesPerCall(x.scope === "pool" ? "pool" : "act"), 0) +
    poolKindsToGenerate.reduce((sum, x) => sum + guidedLinesPerCall("pool", x.kind), 0);
  const narrationUsd =
    guidedNarrationCostUsd(data.noAudio, data.model) +
    guidedNarrationGuessUsd(futureLines - poolKindsToGenerate.reduce((n, x) => n + guidedLinesPerCall("pool", x.kind), 0), data.model) +
    poolKindsToGenerate.reduce((sum, x) => sum + guidedNarrationGuessUsd(guidedLinesPerCall("pool", x.kind), data.model, GUIDED_AVG_SHORT_LINE_CHARS), 0);
  const imagesMissing = data.acts.filter((a) => !a.image).map((a) => a.id);
  const imagesUsd = imagesMissing.length * guidedActImageCostUsd();
  const missingMusic = data.music.filter((m) => !m.audio);
  const musicUsd = missingMusic.reduce((s, m) => s + guidedMusicTrackCostUsd(m.seconds, m.model), 0);
  return {
    ok: true,
    linesToGenerate,
    poolKindsToGenerate,
    linesToNarrate: data.noAudio.length + futureLines,
    imagesMissing,
    musicMissing: missingMusic.map((m) => m.id),
    textUsd,
    narrationUsd,
    imagesUsd,
    musicUsd,
    totalUsd: textUsd + narrationUsd + imagesUsd + musicUsd,
  };
}

