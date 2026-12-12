"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { and, eq, inArray } from "drizzle-orm";
import { requireAdmin } from "@/lib/data";
import { viewerDb, withViewer } from "@/lib/db/client";
import { categories, characters, generation_jobs, generation_steps, languages, tags } from "@/lib/db/schema";
import { veniceEnabled, veniceModels } from "@/lib/venice/client";
import { isAllowedTextModel } from "@/lib/ai/models";
import { planParts } from "@/lib/ai/length";
import { startGenerationSchema as startSchema } from "@/lib/ai/generation-form";
import { CHOOSABLE_TAG_KINDS } from "@/lib/ai/tags";
import { normalizeActs } from "@/lib/ai/acts";
import { ethnicitiesForJob } from "@/lib/ai/ethnicity";
import { createGenerationJob, discardAmbientProgress, discardIntimateProgress, ListenCommitError, runNextStep, savePartialListenImages, type ListenProgress, type StepOutcome } from "@/lib/ai/pipeline";
import type { FormState } from "@/lib/actions/auth";

/**
 * Formulário do gerador. Campos: theme, context, minutes (3 a maxMinutesFor(intensity): 60 na leve/média,
 * 10 na intensa), intensity (leve|media|intensa),
 * images/narration/ambient ("on"), text_model, cast_ids (repetido), tag_slugs (repetido; tags de representação/estilo),
 * ethnicities (repetido; ids de ETHNICITY_GROUPS em lib/ai/ethnicity.ts: etnia/fisionomia e cabelo das personagens NOVAS; id desconhecido
 * é descartado em silêncio; com cast_ids preenchido é ignorado por completo e não é gravado; vai para settings.ethnicities),
 * category_ids (repetido; ids de categorias: a história rascunho nasce ligada a elas; só ligam, os prompts não mudam),
 * acts (repetido, NA ORDEM da cena íntima; ids de ACT_OPTIONS em lib/ai/acts.ts, no máximo MAX_ACTS; omitido = a action
 * sorteia o padrão: 4 atos, o 1º sempre sexo oral; id desconhecido = erro "Ato ou posição inválido."),
 * cover_style (auto padrão | sensual | romantic; lib/ai/cover-style.ts), era (lib/eras.ts: contemporary padrão | twentieth | nineteenth | eighteenth | renaissance | medieval | ancient; vazio = padrão),
 * audience_min_age ("30" | "40" | "50"; vazio = todos os adultos),
 * point_of_view ("third" padrão | "first"), format ("story" padrão | "anonymous": conto anônimo enviado, força
 * 1ª pessoa e ganha assinatura "Nome - Cidade" criada pela IA), narrator_id (uuid de uma personagem de cast_ids que narra
 * em 1ª pessoa; vazio = a IA escolhe entre as personagens da bíblia; só vale em 1ª pessoa),
 * language (idioma do texto original; padrão pt-BR; precisa existir e estar ativo em `languages`),
 * translate_to (repetido; idiomas extras: o mesmo job traduz texto e metadados e, com translate_narration "on"
 * (padrão: igual a narration), narra cada idioma), translate_narration ("on"|"off"). Idioma desconhecido/desativado
 * ou igual ao original = erro. Sucesso: redireciona para /admin/gerar/<jobId>.
 */
export async function startGeneration(_prev: FormState, formData: FormData): Promise<FormState> {
  const viewer = await requireAdmin();
  if (!veniceEnabled()) return { error: "Configure VENICE_API_KEY no .env.local para gerar com IA." };
  const parsed = startSchema.safeParse({ ...Object.fromEntries(formData), castIds: [...new Set(formData.getAll("cast_ids").map(String).filter(Boolean))], tagSlugs: [...new Set(formData.getAll("tag_slugs").map(String).filter(Boolean))], ethnicities: formData.getAll("ethnicities").map(String), categoryIds: [...new Set(formData.getAll("category_ids").map(String).filter(Boolean))], acts: [...new Set(formData.getAll("acts").map(String).filter(Boolean))], translateTo: [...new Set(formData.getAll("translate_to").map(String).filter(Boolean))] });
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Confira os campos." };
  const d = parsed.data;
  const envModel = veniceModels.text();
  const textModel = d.text_model || envModel;
  if (!isAllowedTextModel(textModel, envModel)) return { error: "Modelo de texto inválido." };

  if (d.castIds.length) {
    const found = await withViewer(viewer.id, (tx) => tx.select({ id: characters.id, kind: characters.kind }).from(characters).where(inArray(characters.id, d.castIds)));
    if (found.length !== d.castIds.length) return { error: "Alguma personagem do elenco não existe mais." };
    if (d.narrator_id && found.find((c) => c.id === d.narrator_id)?.kind !== "individual") return { error: "Quem narra precisa ser uma personagem, não um casal." };
  }

  if (d.tagSlugs.length) {
    const found = await withViewer(viewer.id, (tx) =>
      tx.select({ slug: tags.slug }).from(tags).where(and(inArray(tags.slug, d.tagSlugs), inArray(tags.kind, [...CHOOSABLE_TAG_KINDS]))),
    );
    if (found.length !== d.tagSlugs.length) return { error: "Alguma tag escolhida não existe." };
  }

  if (d.categoryIds.length) {
    const found = await withViewer(viewer.id, (tx) => tx.select({ id: categories.id }).from(categories).where(inArray(categories.id, d.categoryIds)));
    if (found.length !== d.categoryIds.length) return { error: "Alguma categoria escolhida não existe." };
  }

  // Idiomas: o original e os extras precisam existir e estar ativos (o código volta como está no banco).
  const wanted = [d.language, ...d.translateTo];
  const langRows = await withViewer(viewer.id, (tx) => tx.select({ code: languages.code, name: languages.name, enabled: languages.enabled }).from(languages));
  const byCode = new Map(langRows.map((l) => [l.code.toLowerCase(), l]));
  for (const code of wanted) {
    const row = byCode.get(code.toLowerCase());
    if (!row) return { error: `Idioma desconhecido: ${code}.` };
    if (!row.enabled) return { error: `O idioma ${row.name} está desativado.` };
  }
  const original = byCode.get(d.language.toLowerCase())!;
  const extra = [...new Set(d.translateTo.map((c) => byCode.get(c.toLowerCase())!.code))];
  if (extra.includes(original.code)) return { error: "Não traduza para o idioma original." };

  // Etnia/cabelo das personagens NOVAS: ignorado por completo com elenco existente (nem é gravado).
  const ethnicities = ethnicitiesForJob(d.ethnicities, d.castIds);

  const length = planParts(d.minutes, d.intensity, original.code);
  let jobId: string;
  try {
    ({ jobId } = await createGenerationJob({
      theme: d.theme,
      context: d.context,
      userId: viewer.id,
      settings: {
        targetMinutes: length.minutes,
        parts: length.parts,
        wordsPerPart: length.wordsPerPart,
        intensity: d.intensity,
        images: d.images === "on",
        narration: d.narration === "on",
        ambient: d.ambient === "on",
        textModel,
        language: original.code,
        languageName: original.name,
        ...(extra.length ? { translateTo: extra, translateNarration: d.translate_narration ? d.translate_narration === "on" : d.narration === "on" } : {}),
        ...(d.art_direction ? { artDirection: d.art_direction } : {}),
        castIds: d.castIds,
        // Ponto de vista e formato (conto anônimo = sempre 1ª pessoa; já normalizado pelo schema).
        pointOfView: d.point_of_view,
        format: d.format,
        // Época (padrão contemporânea) e público-alvo (30/40/50): gravados em stories.era / stories.audience_min_age.
        era: d.era,
        // Estilo da capa (auto | sensual | romantic): createGenerationJob resolve "auto" e grava stories.cover_style.
        coverStyle: d.cover_style,
        ...(d.audience_min_age ? { audienceMinAge: d.audience_min_age } : {}),
        ...(d.narrator_id ? { narratorId: d.narrator_id } : {}),
        // Sem escolha: padrão sorteado (o 1º é sempre sexo oral). A lista fica gravada no job (settings.acts).
        acts: normalizeActs(d.acts),
        ...(d.tagSlugs.length ? { tagSlugs: d.tagSlugs } : {}),
        ...(ethnicities.length ? { ethnicities } : {}),
        ...(d.categoryIds.length ? { categoryIds: d.categoryIds } : {}),
      },
    }));
  } catch {
    return { error: "Não foi possível iniciar a geração." };
  }
  redirect(`/admin/gerar/${jobId}`);
}

/** Chamado em loop pela página da geração: executa um passo (ou um lote da narração) por vez. */
export async function runGenerationStep(jobId: string): Promise<StepOutcome> {
  const viewer = await requireAdmin();
  const outcome = await runNextStep(z.uuid().parse(jobId), viewer.id);
  if (outcome.state === "advanced" || outcome.state === "done") revalidatePath("/admin", "layout");
  return outcome;
}

/** Tenta de novo o passo que falhou. A narração continua do lote em que parou. */
export async function retryGeneration(formData: FormData) {
  const viewer = await requireAdmin();
  const jobId = z.uuid().parse(formData.get("job_id"));
  await withViewer(viewer.id, async (tx) => {
    await tx
      .update(generation_steps)
      .set({ status: "pending", error: null, external_id: null })
      .where(and(eq(generation_steps.job_id, jobId), eq(generation_steps.status, "failed")));
    await tx.update(generation_jobs).set({ status: "running", error: null }).where(eq(generation_jobs.id, jobId));
  });
  revalidatePath(`/admin/gerar/${jobId}`);
}

/**
 * Pula um passo que falhou (ex.: narração) e segue com o resto. Bíblia e partes do texto não podem ser puladas.
 * No passo das imagens do modo ouvir (`listen_images`), as imagens que já ficaram prontas são SALVAS antes de pular
 * (não viram arquivos órfãos); se o banco falhar ao salvar, o passo continua falho com a mensagem do erro (nada se perde).
 * No passo das imagens íntimas (`intimate_image`), os arquivos que ele já tinha gerado são apagados.
 */
export async function skipFailedStep(formData: FormData) {
  const viewer = await requireAdmin();
  const jobId = z.uuid().parse(formData.get("job_id"));
  const db = viewerDb(viewer.id);
  const [failed] = await db((tx) =>
    tx
      .select({ id: generation_steps.id, kind: generation_steps.kind, result: generation_steps.result, story_id: generation_jobs.story_id })
      .from(generation_steps)
      .innerJoin(generation_jobs, eq(generation_jobs.id, generation_steps.job_id))
      .where(and(eq(generation_steps.job_id, jobId), eq(generation_steps.status, "failed")))
      .limit(1),
  );
  if (failed && (failed.kind === "bible" || failed.kind === "part_text")) return;

  let summary: Record<string, unknown> | undefined;
  if (failed?.kind === "intimate_image") await discardIntimateProgress(failed.result);
  if (failed?.kind === "ambient") await discardAmbientProgress(failed.result); // faixas já salvas e não registradas
  if (failed?.kind === "listen_images" && failed.story_id) {
    try {
      const saved = await savePartialListenImages(db, failed.story_id, failed.result as unknown as ListenProgress | null);
      if (saved) summary = saved.result;
    } catch (e) {
      const message = e instanceof ListenCommitError ? e.message : "Falha ao salvar as imagens do modo ouvir.";
      await db((tx) => tx.update(generation_steps).set({ error: `${message} As imagens geradas continuam guardadas: tente de novo.` }).where(eq(generation_steps.id, failed.id)));
      revalidatePath(`/admin/gerar/${jobId}`);
      return;
    }
  }
  await db(async (tx) => {
    await tx
      .update(generation_steps)
      .set({ status: "skipped", finished_at: new Date().toISOString(), ...(summary ? { result: summary } : {}) })
      .where(and(eq(generation_steps.job_id, jobId), eq(generation_steps.status, "failed")));
    await tx.update(generation_jobs).set({ status: "running", error: null }).where(eq(generation_jobs.id, jobId));
  });
  revalidatePath(`/admin/gerar/${jobId}`);
}

/**
 * Passo `listen_images` falhou no meio (ex.: 1 imagem borrada) mas algumas imagens ficaram prontas: grava as prontas
 * (as imagens antigas do modo ouvir continuam), dá o passo como concluído (`result = { count, failed, … }`) e segue a
 * geração (job `running`, `error` limpo). Campos do formulário: `job_id` (obrigatório) e `step_id` (opcional; sem ele,
 * vale o passo `listen_images` que falhou). Não faz nada se o passo não estiver falho ou não tiver nenhuma imagem pronta
 * em `generation_steps.result.generated`. Falha ao gravar no banco: o passo continua falho com a mensagem no `error`
 * e as imagens prontas continuam guardadas (dá para tentar de novo).
 */
export async function saveAndContinueListenImages(formData: FormData) {
  const viewer = await requireAdmin();
  const jobId = z.uuid().parse(formData.get("job_id"));
  const rawStep = formData.get("step_id");
  const stepId = rawStep ? z.uuid().parse(rawStep) : null;
  const db = viewerDb(viewer.id);
  const [step] = await db((tx) =>
    tx
      .select({ id: generation_steps.id, result: generation_steps.result, story_id: generation_jobs.story_id })
      .from(generation_steps)
      .innerJoin(generation_jobs, eq(generation_jobs.id, generation_steps.job_id))
      .where(
        and(
          eq(generation_steps.job_id, jobId),
          eq(generation_steps.kind, "listen_images"),
          eq(generation_steps.status, "failed"),
          ...(stepId ? [eq(generation_steps.id, stepId)] : []),
        ),
      )
      .limit(1),
  );
  if (!step?.story_id) return;
  let saved: Awaited<ReturnType<typeof savePartialListenImages>>;
  try {
    saved = await savePartialListenImages(db, step.story_id, step.result as unknown as ListenProgress | null);
  } catch (e) {
    const message = e instanceof ListenCommitError ? e.message : "Falha ao salvar as imagens do modo ouvir.";
    await db((tx) => tx.update(generation_steps).set({ error: `${message} As imagens geradas continuam guardadas: tente de novo.` }).where(eq(generation_steps.id, step.id)));
    revalidatePath(`/admin/gerar/${jobId}`);
    return;
  }
  if (!saved) return;
  await db(async (tx) => {
    await tx.update(generation_steps).set({ status: "done", finished_at: new Date().toISOString(), error: null, result: saved.result }).where(eq(generation_steps.id, step.id));
    await tx.update(generation_jobs).set({ status: "running", error: null }).where(eq(generation_jobs.id, jobId));
  });
  revalidatePath(`/admin/gerar/${jobId}`);
  revalidatePath("/admin", "layout");
}

export async function cancelGeneration(formData: FormData) {
  const viewer = await requireAdmin();
  const jobId = z.uuid().parse(formData.get("job_id"));
  // Faixas do ambiente já salvas pelo passo (ainda não registradas) não podem ficar órfãs no Storage; o progresso
  // é zerado para que um "tentar de novo" posterior não aponte para arquivos apagados.
  const openAmbient = and(
    eq(generation_steps.job_id, jobId),
    eq(generation_steps.kind, "ambient"),
    inArray(generation_steps.status, ["pending", "waiting", "running", "failed"]),
  );
  const ambientSteps = await withViewer(viewer.id, (tx) => tx.select({ result: generation_steps.result }).from(generation_steps).where(openAmbient));
  if (ambientSteps.length) {
    for (const s of ambientSteps) await discardAmbientProgress(s.result);
    await withViewer(viewer.id, (tx) => tx.update(generation_steps).set({ result: null, external_id: null }).where(openAmbient));
  }
  await withViewer(viewer.id, async (tx) => {
    await tx.update(generation_jobs).set({ status: "canceled" }).where(eq(generation_jobs.id, jobId));
    await tx
      .update(generation_steps)
      .set({ status: "skipped" })
      .where(and(eq(generation_steps.job_id, jobId), inArray(generation_steps.status, ["pending", "waiting", "running"])));
  });
  revalidatePath(`/admin/gerar/${jobId}`);
}
