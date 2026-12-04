import "server-only";
import { mergeStoryTagIds } from "@/lib/ai/tags";
import { randomUUID } from "node:crypto";
import { createClient } from "@/lib/supabase/server";
import type { Database, Json } from "@/lib/database.types";
import {
  chat,
  completeAudio,
  generateImages,
  queueMusic,
  generateImagesDetailed,
  parseJsonLoose,
  queueAudio,
  retrieveAudio,
  speechWithRateLimit,
  isMultiVoiceModel,
  TTS_MAX_CHARS,
  veniceModels,
  VeniceBlurredError,
} from "@/lib/venice/client";
import { narratePending, narrationErrorMessage, RateGate, ttsConcurrency } from "@/lib/ai/tts-batch";
import { buildCoverPrompt } from "@/lib/venice/cover-prompt";
import { buildPortraitPrompt } from "@/lib/venice/portrait-prompt";
import { buildIntimatePrompt, INTIMATE_NEGATIVE_PROMPT, sanitizeIntimateScene } from "@/lib/venice/intimate-prompt";
import {
  anchorOf,
  applyIntimateEffects,
  imageCount,
  intimateImageParagraphs,
  locateParagraph,
  maxEffects,
  normalizeIntimateAnalysis,
  normalizeSound,
  resolveMainScene,
  noScene,
  sceneMoments,
  type IntimateScene,
  type IntimateSound,
} from "@/lib/ai/intimate";
import { assembleNarration, parseWav } from "@/lib/audio/pcm";
import { encodeMp3 } from "@/lib/audio/mp3-encode";
import { buildMusicPrompt, musicCostUsd, musicSeconds, musicSpec } from "@/lib/ai/music";
import {
  estimateParagraphSeconds,
  listenImagesNeeded,
  listenSlots,
  narrationMinutes,
  normalizeListenMoments,
  paragraphSecondsFromTimings,
  parseListenPlan,
  type ListenMoment,
  type ListenPlan,
} from "@/lib/ai/listen";
import { storeCharacterAvatar } from "@/lib/ai/avatar";
import { concatMp3, mp3DurationSeconds } from "@/lib/mp3";
import { storyIdsByCharacter } from "@/lib/character-stories";
import {
  assetPositions,
  countWords,
  insertAssetAfterParagraph,
  insertAssetMarker,
  paragraphBeforeAsset,
  plainTextForNarration,
  sampleParagraphCount,
  storyParagraphs,
  segmentForNarration,
  splitForTts,
  type NarrationSegment,
} from "@/lib/story-text";
import {
  buildNarrationPlan,
  estimateSceneSeconds,
  PAUSE_SCALE,
  pauseStyleFor,
  planCharacters,
  sceneSecondsFromTimings,
  type CharacterStyle,
  type TtsRequest,
} from "@/lib/ai/narration";
import { ensureStoryVoices } from "@/lib/ai/voice-cast";
import { ambientCostUsd, hasIntimateMedia, imageCostUsd, listenImagesCostUsd, ttsRequestsCostUsd } from "@/lib/ai/estimate";
import { buildAmbientPrompt } from "@/lib/ai/ambient";
import { sceneImageFraction, sceneImagePart } from "@/lib/ai/length";
import { MAX_CAST_STORIES, nextFreeSlug, reconcileCast, slugify, type CastCharacter } from "@/lib/ai/cast";
import {
  bibleSchema,
  biblePrompt,
  intimateScenePrompt,
  intimateSceneSchema,
  listenMomentsPrompt,
  listenMomentsSchema,
  partPrompt,
  partSchema,
  sceneImagePrompt,
  speakerPrompt,
  speakerSchema,
  type Bible,
  type Intensity,
  type PartDraft,
  type GenerationSettings,
} from "@/lib/ai/prompts";

// Pipeline de geração de uma história completa: bíblia (roteiro em partes) → avatares das personagens
// novas (com imagens) → capa → texto em partes
// internas (juntas num texto único a cada passo) → imagem de cena → narração única com várias vozes
// → som ambiente. Cada passo é curto e idempotente o bastante para ser chamado de novo. Quem dirige é
// a página do admin (um passo por chamada), o que funciona em hospedagem serverless sem fila própria.
// Fechou a aba? Ao voltar, continua. Passos longos (narração) avançam em lotes e se retomam sozinhos.

type Supabase = Awaited<ReturnType<typeof createClient>>;
type Step = Database["public"]["Tables"]["generation_steps"]["Row"];
type Job = Database["public"]["Tables"]["generation_jobs"]["Row"];

export type StepOutcome = { state: "advanced" | "waiting" | "done" | "failed" | "stopped"; message?: string };

const MEDIA_BUCKET = "story-media";

export async function createGenerationJob(input: { theme: string; context: string; settings: GenerationSettings; userId: string }) {
  const supabase = await createClient();
  const { settings } = input;

  const { data: story, error: storyError } = await supabase
    .from("stories")
    .insert({
      slug: `rascunho-${randomUUID().slice(0, 8)}`,
      title: "Gerando história…",
      status: "draft",
      target_minutes: settings.targetMinutes,
    })
    .select("id")
    .single();
  if (storyError) throw storyError;

  const { data: job, error: jobError } = await supabase
    .from("generation_jobs")
    .insert({
      story_id: story.id,
      created_by: input.userId,
      theme: input.theme,
      context_prompt: input.context,
      settings: {
        ...settings,
        textModel: settings.textModel || veniceModels.text(),
        models: {
          text: settings.textModel || veniceModels.text(),
          image: veniceModels.image(),
          tts: veniceModels.tts(),
          sfx: veniceModels.sfx(),
          ...(hasIntimateMedia(settings.intensity) && settings.images ? { intimateImage: veniceModels.intimateImage() } : {}),
          ...(hasIntimateMedia(settings.intensity) && settings.ambient ? { music: veniceModels.music() } : {}),
        },
      },
    })
    .select("id")
    .single();
  if (jobError) throw jobError;

  // Ordem: bíblia → avatares (com imagens) → capa → partes do texto → imagem de cena → cena íntima (todas as
  // intensidades: análise; com imagens, as imagens íntimas — 1 na leve/média, 2 na intensa) → narração (com
  // os sons de prazer da cena íntima e a marcação da cena em segundos) → ambiente → música da cena (com
  // ambiente, só se a análise achar a cena). Com imagens e narração, as imagens do modo ouvir entram antes da
  // narração (que depois grava o tempo exato de cada parágrafo no listen_plan).
  const steps: { kind: Step["kind"]; part_number: number | null }[] = [{ kind: "bible", part_number: null }];
  if (settings.images) steps.push({ kind: "avatars", part_number: null });
  steps.push({ kind: "cover", part_number: null });
  for (let n = 1; n <= settings.parts; n++) steps.push({ kind: "part_text", part_number: n });
  if (settings.images) steps.push({ kind: "scene_image", part_number: null });
  if (hasIntimateMedia(settings.intensity) && (settings.images || settings.narration || settings.ambient)) {
    steps.push({ kind: "intimate_scene", part_number: null });
    if (settings.images) steps.push({ kind: "intimate_image", part_number: null });
  }
  // Imagens do modo ouvir (~1 por minuto, 1:1): só com imagens E narração (sem áudio não há modo ouvir).
  if (settings.images && settings.narration) steps.push({ kind: "listen_images", part_number: null });
  if (settings.narration) steps.push({ kind: "narration", part_number: null });
  if (settings.ambient) steps.push({ kind: "ambient", part_number: null });
  if (settings.ambient && hasIntimateMedia(settings.intensity)) steps.push({ kind: "music", part_number: null });
  const { error: stepsError } = await supabase.from("generation_steps").insert(steps.map((s, i) => ({ ...s, job_id: job.id, position: i })));
  if (stepsError) throw stepsError;

  return { jobId: job.id, storyId: story.id };
}

/**
 * Narra de novo a história inteira com as vozes atuais (uma geração só com o passo de narração,
 * acompanhada pela mesma página do admin). O áudio antigo é trocado quando o novo fica pronto.
 */
export async function createNarrationJob(input: { storyId: string; userId: string }) {
  const supabase = await createClient();
  const [{ data: story }, { data: last }, { data: tags }, { data: content }] = await Promise.all([
    supabase.from("stories").select("title, target_minutes").eq("id", input.storyId).single(),
    supabase
      .from("generation_jobs")
      .select("settings")
      .eq("story_id", input.storyId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase.from("story_tags").select("tags(slug, kind)").eq("story_id", input.storyId),
    supabase.from("story_contents").select("body").eq("story_id", input.storyId).maybeSingle(),
  ]);
  if (!story) throw new Error("História não encontrada.");
  if (!plainTextForNarration(content?.body ?? "")) throw new Error("A história ainda não tem texto para narrar.");

  const previous = (last?.settings ?? {}) as Partial<GenerationSettings>;
  const tagIntensity = (tags ?? []).map((t) => t.tags).find((t) => t?.kind === "intensity")?.slug;
  const intensity: Intensity = previous.intensity ?? (["leve", "media", "intensa"].includes(tagIntensity ?? "") ? (tagIntensity as Intensity) : "media");
  const settings: GenerationSettings = {
    targetMinutes: story.target_minutes ?? 0,
    parts: 0,
    wordsPerPart: 0,
    intensity,
    images: false,
    narration: true,
    ambient: false,
    textModel: previous.textModel || veniceModels.text(),
    narrationOnly: true,
  };

  const { data: job, error } = await supabase
    .from("generation_jobs")
    .insert({
      story_id: input.storyId,
      created_by: input.userId,
      theme: `Narração: ${story.title}`,
      settings: { ...settings, models: { tts: veniceModels.tts(), text: settings.textModel } } as unknown as NonNullable<Json>,
    })
    .select("id")
    .single();
  if (error) throw error;
  const { error: stepError } = await supabase.from("generation_steps").insert({ job_id: job.id, position: 0, kind: "narration" });
  if (stepError) throw stepError;
  return { jobId: job.id };
}

/**
 * Prompt do som ambiente de uma história já escrita: `ambient_prompt` da parte 1 da geração mais recente
 * que tenha um; senão o cenário da bíblia; senão a sinopse (buildAmbientPrompt).
 */
export async function ambientPromptForStory(supabase: Supabase, storyId: string): Promise<string> {
  return buildAmbientPrompt(await storySoundContext(supabase, storyId));
}

/** De onde sai a cor local do som (ambiente e música): `ambient_prompt` da parte 1, cenário da bíblia, sinopse. */
async function storySoundContext(supabase: Supabase, storyId: string) {
  const [{ data: jobs }, { data: story }] = await Promise.all([
    supabase.from("generation_jobs").select("id, bible").eq("story_id", storyId).order("created_at", { ascending: false }),
    supabase.from("stories").select("synopsis").eq("id", storyId).maybeSingle(),
  ]);
  const jobIds = (jobs ?? []).map((j) => j.id);
  const { data: parts } = jobIds.length
    ? await supabase.from("generation_steps").select("job_id, result").in("job_id", jobIds).eq("kind", "part_text").eq("part_number", 1).eq("status", "done")
    : { data: [] };
  const partPrompt = jobIds
    .map((id) => (parts ?? []).find((p) => p.job_id === id))
    .map((p) => (p?.result as { ambient_prompt?: string } | null)?.ambient_prompt?.trim())
    .find(Boolean);
  const setting = (jobs ?? []).map((j) => (j.bible as { setting?: string } | null)?.setting?.trim()).find(Boolean);
  return { partPrompt, setting, synopsis: story?.synopsis };
}

/** Intensidade da história: a da geração mais recente; senão a tag; senão média. */
async function storyIntensity(supabase: Supabase, storyId: string): Promise<{ intensity: Intensity; textModel?: string }> {
  const [{ data: last }, { data: tags }] = await Promise.all([
    supabase.from("generation_jobs").select("settings").eq("story_id", storyId).order("created_at", { ascending: false }).limit(1).maybeSingle(),
    supabase.from("story_tags").select("tags(slug, kind)").eq("story_id", storyId),
  ]);
  const previous = (last?.settings ?? {}) as Partial<GenerationSettings>;
  const tag = (tags ?? []).map((t) => t.tags).find((t) => t?.kind === "intensity")?.slug;
  const fromTag = ["leve", "media", "intensa"].includes(tag ?? "") ? (tag as Intensity) : undefined;
  return { intensity: (previous.musicOnly || previous.ambientOnly || previous.listenImagesOnly ? fromTag : previous.intensity) ?? fromTag ?? previous.intensity ?? "media", textModel: previous.textModel };
}

/**
 * Gera (de novo) só a música da cena íntima de uma história existente ("Gerar música da cena"), sem renarrar:
 * uma geração com o passo `music` (e antes dele `intimate_scene`, se a história ainda não tem a análise da
 * cena — a bíblia da geração original vai junto para a análise). A marcação em segundos da narração atual é
 * ESTIMADA pela proporção do texto (marcada `estimated`); renarrar dá a marcação exata. A música anterior só
 * é trocada quando a nova fica pronta. Já existe uma em andamento: devolve a mesma.
 */
export async function createMusicJob(input: { storyId: string; userId: string }, client?: Supabase) {
  const supabase = client ?? (await createClient());
  const { data: story } = await supabase.from("stories").select("title, target_minutes").eq("id", input.storyId).maybeSingle();
  if (!story) throw new Error("História não encontrada.");
  const { data: running } = await supabase.from("generation_jobs").select("id, settings").eq("story_id", input.storyId).eq("status", "running");
  const pending = (running ?? []).find((j) => (j.settings as { musicOnly?: boolean } | null)?.musicOnly);
  if (pending) return { jobId: pending.id, reused: true, analysis: false };

  const analysis = await latestIntimateScene(supabase, input.storyId);
  if (analysis && !analysis.found) throw new Error("A análise não achou cena íntima nesta história: não há onde pôr a música.");
  const { intensity, textModel } = await storyIntensity(supabase, input.storyId);
  let bible: Json | null = null;
  if (!analysis) {
    const { data: withBible } = await supabase
      .from("generation_jobs")
      .select("bible")
      .eq("story_id", input.storyId)
      .not("bible", "is", null)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (!withBible?.bible) throw new Error("A história não tem a análise da cena íntima nem o roteiro da geração para fazê-la.");
    bible = withBible.bible;
  }
  const settings: GenerationSettings = {
    targetMinutes: story.target_minutes ?? 0,
    parts: 0,
    wordsPerPart: 0,
    intensity,
    images: false,
    narration: false,
    ambient: true,
    musicOnly: true,
    textModel: textModel || veniceModels.text(),
  };
  const { data: job, error } = await supabase
    .from("generation_jobs")
    .insert({
      story_id: input.storyId,
      created_by: input.userId,
      theme: `Música da cena: ${story.title}`,
      bible,
      settings: { ...settings, models: { music: veniceModels.music(), text: settings.textModel } } as unknown as NonNullable<Json>,
    })
    .select("id")
    .single();
  if (error) throw error;
  const kinds: Step["kind"][] = analysis ? ["music"] : ["intimate_scene", "music"];
  const { error: stepError } = await supabase.from("generation_steps").insert(kinds.map((kind, position) => ({ job_id: job.id, position, kind })));
  if (stepError) throw stepError;
  return { jobId: job.id, reused: false, analysis: !analysis };
}

/**
 * Gera (de novo) só o som ambiente de uma história existente: uma geração com um único passo `ambient`,
 * acompanhada pela mesma página do admin (/admin/gerar/<jobId>). O ambiente anterior só é trocado (e
 * apagado) quando o novo fica pronto. `supabase`: cliente com a sessão do admin (padrão).
 */
export async function createAmbientJob(input: { storyId: string; userId: string }, client?: Supabase) {
  const supabase = client ?? (await createClient());
  const { data: story } = await supabase.from("stories").select("title, target_minutes").eq("id", input.storyId).maybeSingle();
  if (!story) throw new Error("História não encontrada.");
  const { data: running } = await supabase
    .from("generation_jobs")
    .select("id, settings")
    .eq("story_id", input.storyId)
    .eq("status", "running");
  const pending = (running ?? []).find((j) => (j.settings as { ambientOnly?: boolean } | null)?.ambientOnly);
  if (pending) return { jobId: pending.id, reused: true };

  const ambientPrompt = await ambientPromptForStory(supabase, input.storyId);
  const settings: GenerationSettings = {
    targetMinutes: story.target_minutes ?? 0,
    parts: 0,
    wordsPerPart: 0,
    intensity: "media",
    images: false,
    narration: false,
    ambient: true,
    ambientOnly: true,
    ambientPrompt,
  };
  const { data: job, error } = await supabase
    .from("generation_jobs")
    .insert({
      story_id: input.storyId,
      created_by: input.userId,
      theme: `Som ambiente: ${story.title}`,
      settings: { ...settings, models: { sfx: veniceModels.sfx() } } as unknown as NonNullable<Json>,
    })
    .select("id")
    .single();
  if (error) throw error;
  const { error: stepError } = await supabase.from("generation_steps").insert({ job_id: job.id, position: 0, kind: "ambient" });
  if (stepError) throw stepError;
  return { jobId: job.id, reused: false };
}

/**
 * Executa o próximo passo pendente (ou consulta um passo em espera). `client`: cliente do Supabase (padrão:
 * sessão do admin; scripts de manutenção podem passar outro).
 */
export async function runNextStep(jobId: string, client?: Supabase): Promise<StepOutcome> {
  const supabase = client ?? (await createClient());
  const { data: job } = await supabase.from("generation_jobs").select("*").eq("id", jobId).single();
  if (!job) return { state: "failed", message: "Geração não encontrada." };
  if (job.status !== "running") return { state: "stopped" };

  const { data: open } = await supabase
    .from("generation_steps")
    .select("*")
    .eq("job_id", jobId)
    .in("status", ["pending", "waiting", "running", "failed"])
    .order("position");

  if (!open?.length) {
    await supabase.from("generation_jobs").update({ status: "done" }).eq("id", jobId);
    return { state: "done" };
  }
  const failed = open.find((s) => s.status === "failed");
  if (failed) {
    await supabase.from("generation_jobs").update({ status: "failed", error: failed.error }).eq("id", jobId);
    return { state: "failed", message: failed.error ?? undefined };
  }

  // Passos em fila na Venice (som ambiente) não seguram os demais: seguimos com o
  // próximo pendente e só consultamos a fila quando não há outro trabalho.
  // "running" recente = outra aba está executando (há menos de 5 min).
  const stale = (s: Step) => s.status === "running" && (!s.started_at || Date.now() - new Date(s.started_at).getTime() > 5 * 60_000);
  const step = open.find((s) => s.status === "pending" || stale(s)) ?? open.find((s) => s.status === "waiting");
  if (!step) return { state: "waiting" };

  if (step.status !== "waiting") {
    const { data: claimed } = await supabase
      .from("generation_steps")
      .update({ status: "running", started_at: new Date().toISOString(), attempts: step.attempts + 1, error: null })
      .eq("id", step.id)
      .eq("status", step.status)
      .select("id")
      .maybeSingle();
    if (!claimed) return { state: "waiting" };
  }

  try {
    const outcome = await executeStep(supabase, job, step);
    if (outcome === "waiting") return { state: "waiting" };
    await supabase
      .from("generation_steps")
      .update(
        outcome.partial
          ? // Passo em lotes: guarda o progresso e volta para a fila (a próxima chamada continua).
            { status: "pending", result: outcome.result as Json }
          : { status: "done", finished_at: new Date().toISOString(), result: outcome.result as Json },
      )
      .eq("id", step.id);
    await addJobCost(supabase, job.id, outcome.costUsd);
    return { state: "advanced" };
  } catch (e) {
    const message = e instanceof Error ? e.message : "Erro inesperado.";
    // O que já foi gasto antes da falha (ex.: parte de um lote de TTS) também entra no custo.
    if (e instanceof SpentError) await addJobCost(supabase, job.id, e.costUsd);
    // Passo em lotes que falhou no meio: o progresso (ex.: trechos de narração já salvos) fica guardado.
    const progress = e instanceof SpentError && e.result !== undefined ? { result: e.result as Json } : {};
    await supabase
      .from("generation_steps")
      .update({ status: "failed", error: message, finished_at: new Date().toISOString(), ...progress })
      .eq("id", step.id);
    await supabase.from("generation_jobs").update({ status: "failed", error: message }).eq("id", job.id);
    return { state: "failed", message };
  }
}

type Executed = { result: unknown; costUsd?: number; partial?: boolean } | "waiting";

/** Falha depois de já ter gasto créditos na Venice: o custo vai para o job mesmo assim (e o progresso, se houver). */
class SpentError extends Error {
  constructor(
    message: string,
    readonly costUsd: number,
    /** Progresso do passo a gravar em generation_steps.result junto com a falha. */
    readonly result?: unknown,
  ) {
    super(message);
  }
}

/** Soma atômica em generation_jobs.cost_usd (RPC add_generation_cost; RLS: só admin). */
async function addJobCost(supabase: Supabase, jobId: string, usd: number | undefined) {
  if (!usd || !(usd > 0)) return;
  const { error } = await supabase.rpc("add_generation_cost", { p_job: jobId, p_usd: usd });
  if (error) console.error("Não foi possível registrar o custo da geração", error.message);
}

async function executeStep(supabase: Supabase, job: Job, step: Step): Promise<Executed> {
  const settings = job.settings as unknown as GenerationSettings;
  const storyId = job.story_id;
  if (!storyId) throw new Error("A história deste rascunho foi excluída.");
  const bible = job.bible as unknown as Bible | null;

  switch (step.kind) {
    case "bible":
      return runBible(supabase, job, settings, storyId);
    case "avatars":
      return runAvatars(supabase, job, storyId);
    case "cover":
      return runCover(supabase, requireBible(bible), storyId);
    case "part_text":
      return runPartText(supabase, job, requireBible(bible), settings, storyId, step.part_number!);
    case "scene_image":
      return runSceneImage(supabase, job, requireBible(bible), settings, storyId);
    case "intimate_scene":
      return runIntimateScene(supabase, requireBible(bible), settings, storyId);
    case "intimate_image":
      return runIntimateImage(supabase, job, requireBible(bible), storyId);
    case "listen_images":
      return runListenImages(supabase, job, bible, settings, storyId, step);
    case "narration":
      return runNarrationStep(supabase, settings, storyId, step);
    case "ambient":
      return runAmbient(supabase, job, storyId, step);
    case "music":
      return runMusic(supabase, job, storyId, step);
    default:
      throw new Error("Passo do modelo antigo (capítulos). Crie uma nova geração.");
  }
}

function requireBible(bible: Bible | null): Bible {
  if (!bible) throw new Error("A bíblia da história ainda não foi gerada.");
  return bible;
}

/** Resultados das partes já escritas nesta geração, por número. */
async function partResults(supabase: Supabase, jobId: string): Promise<Map<number, PartDraft>> {
  const { data } = await supabase
    .from("generation_steps")
    .select("part_number, result")
    .eq("job_id", jobId)
    .eq("kind", "part_text")
    .eq("status", "done");
  return new Map((data ?? []).filter((s) => s.part_number && s.result).map((s) => [s.part_number!, s.result as unknown as PartDraft]));
}

// --- Passos -------------------------------------------------------------------------

/**
 * Carrega o elenco escolhido no formulário. Um casal escolhido vira as duas pessoas
 * (cada uma com o `visual` do banco) e o próprio casal também é vinculado à história.
 */
async function loadExistingCast(supabase: Supabase, castIds: string[]): Promise<{ cast: CastCharacter[]; coupleIds: string[] }> {
  if (!castIds.length) return { cast: [], coupleIds: [] };
  const { data: chosen, error } = await supabase
    .from("characters")
    .select("id, slug, name, kind, age, origin_country, personality, visual")
    .in("id", castIds);
  if (error) throw error;
  if ((chosen ?? []).length !== new Set(castIds).size) throw new Error("Alguma personagem do elenco não existe mais.");

  const couples = (chosen ?? []).filter((c) => c.kind === "couple");
  const coupleName = new Map<string, string>();
  const people = new Map((chosen ?? []).filter((c) => c.kind === "individual").map((c) => [c.id, c]));
  if (couples.length) {
    const { data: members } = await supabase.from("character_members").select("couple_id, member_id").in("couple_id", couples.map((c) => c.id));
    const memberIds = [...new Set((members ?? []).map((m) => m.member_id))];
    const { data: memberRows } = memberIds.length
      ? await supabase.from("characters").select("id, slug, name, kind, age, origin_country, personality, visual").in("id", memberIds)
      : { data: [] };
    for (const m of memberRows ?? []) people.set(m.id, m);
    for (const link of members ?? []) coupleName.set(link.member_id, couples.find((c) => c.id === link.couple_id)?.name ?? "");
  }

  const ids = [...people.keys()];
  const storyMap = await storyIdsByCharacter(supabase, ids);
  const allStoryIds = [...new Set([...storyMap.values()].flatMap((set) => [...set]))];
  const { data: stories } = allStoryIds.length
    ? await supabase
        .from("stories")
        .select("id, title, synopsis, publish_at")
        .in("id", allStoryIds)
        .eq("status", "published")
        .order("publish_at", { ascending: false })
    : { data: [] };

  const cast: CastCharacter[] = [...people.values()].map((p) => ({
    id: p.id,
    slug: p.slug,
    name: p.name,
    age: p.age ?? 18,
    origin: p.origin_country,
    personality: p.personality,
    visual: p.visual,
    coupleName: coupleName.get(p.id) || null,
    stories: (stories ?? [])
      .filter((s) => storyMap.get(p.id)?.has(s.id))
      .slice(0, MAX_CAST_STORIES)
      .map((s) => ({ title: s.title, synopsis: s.synopsis })),
  }));
  return { cast, coupleIds: couples.map((c) => c.id) };
}

async function runBible(supabase: Supabase, job: Job, settings: GenerationSettings, storyId: string): Promise<Executed> {
  const { data: tags } = await supabase.from("tags").select("id, slug, kind");
  const slugs = (tags ?? []).map((t) => t.slug);
  const { cast, coupleIds } = await loadExistingCast(supabase, settings.castIds ?? []);

  const { content, costUsd } = await chat(biblePrompt(job.theme, job.context_prompt, settings, slugs, cast), {
    jsonSchema: bibleSchema,
    maxTokens: 12_000,
    model: settings.textModel,
  });
  const bible = parseJsonLoose<Bible>(content);
  if (!bible.title || !Array.isArray(bible.parts) || bible.parts.length < settings.parts) {
    throw new Error("A IA devolveu uma bíblia incompleta. Tente de novo.");
  }
  // Partes numeradas em ordem (a IA às vezes repete ou pula números).
  bible.parts = bible.parts.slice(0, settings.parts).map((p, i) => ({ number: i + 1, outline: String(p.outline ?? "") }));
  // Rejeita menores e cruza com o elenco existente (o `visual` do banco vale mais que o da IA).
  const { assignments, characters } = reconcileCast(bible.characters ?? [], cast);
  bible.characters = characters;

  // Slug único a partir do título.
  const base = slugify(bible.title, "historia");
  let slug = base;
  for (let i = 2; ; i++) {
    const { data: taken } = await supabase.from("stories").select("id").eq("slug", slug).neq("id", storyId).maybeSingle();
    if (!taken) break;
    slug = `${base}-${i}`;
  }

  await supabase
    .from("stories")
    .update({
      title: bible.title.slice(0, 120),
      slug,
      tagline: bible.subtitle?.slice(0, 200) || null,
      synopsis: bible.synopsis?.slice(0, 2000) ?? "",
      cover_brief: bible.cover_brief?.slice(0, 1500) || null,
      cover_alt: bible.cover_alt?.slice(0, 200) || null,
      target_minutes: settings.targetMinutes,
    })
    .eq("id", storyId);

  // A intensidade vem do formulário (as tags leve/media/intensa têm o mesmo slug); a IA escolhe o resto.
  // As escolhidas pelo editor sempre ficam, mesmo que a IA não as devolva.
  const tagIds = mergeStoryTagIds(tags ?? [], { intensity: settings.intensity, chosen: settings.tagSlugs, fromAi: bible.tags });
  await supabase.from("story_tags").delete().eq("story_id", storyId);
  if (tagIds.length) await supabase.from("story_tags").insert(tagIds.map((tag_id) => ({ story_id: storyId, tag_id })));

  // Elenco: vincula as existentes e cria as novas como RASCUNHO (revisão humana antes de publicar).
  const links: { story_id: string; character_id: string; role: "protagonist" | "supporting" }[] = coupleIds.map((id) => ({
    story_id: storyId,
    character_id: id,
    role: "protagonist",
  }));
  const fresh = assignments.filter((a) => a.type === "new");
  const newCharacterIds: string[] = [];
  const takenSlugs = new Set<string>();
  if (fresh.length) {
    const { data: existingSlugs } = await supabase.from("characters").select("slug");
    for (const row of existingSlugs ?? []) takenSlugs.add(row.slug);
  }
  for (const a of assignments) {
    if (a.type === "existing") {
      links.push({ story_id: storyId, character_id: a.character.id, role: a.role });
      continue;
    }
    const characterSlug = nextFreeSlug(slugify(a.character.name, "personagem"), takenSlugs);
    takenSlugs.add(characterSlug);
    const { data: created, error: createError } = await supabase
      .from("characters")
      .insert({
        slug: characterSlug,
        name: a.character.name.trim().slice(0, 80),
        kind: "individual",
        age: Math.round(Number(a.character.age)),
        personality: (a.character.description ?? "").slice(0, 2000),
        visual: (a.character.visual ?? "").slice(0, 1000),
        status: "draft",
      })
      .select("id")
      .single();
    if (createError) throw createError;
    newCharacterIds.push(created.id);
    links.push({ story_id: storyId, character_id: created.id, role: a.role });
  }
  await supabase.from("story_characters").delete().eq("story_id", storyId);
  if (links.length) {
    const { error: linkError } = await supabase.from("story_characters").insert(links);
    if (linkError) throw linkError;
  }

  // Vozes da narração: sugere (e grava) para quem ainda não tem, para o admin poder trocar na revisão.
  if (settings.narration && isMultiVoiceModel(veniceModels.tts())) await ensureStoryVoices(supabase, storyId, veniceModels.tts());

  await supabase.from("story_contents").upsert({ story_id: storyId }, { onConflict: "story_id", ignoreDuplicates: true });
  await supabase.from("generation_jobs").update({ bible: bible as unknown as Json }).eq("id", job.id);
  // newCharacterIds: personagens criadas por esta geração (o passo de avatares gera a foto só delas).
  return { result: { title: bible.title, parts: bible.parts.length, existingCast: cast.length, newCharacters: fresh.length, newCharacterIds }, costUsd };
}

const AVATAR_CONCURRENCY = 2;

/**
 * Foto de perfil (retrato 1:1, só adultos e vestidos: lib/venice/portrait-prompt.ts) das personagens que a
 * bíblia desta geração CRIOU. Personagens que já existiam não são tocadas. Idempotente: quem já ganhou foto
 * (avatar_path preenchido) fica de fora numa nova tentativa. Se alguma falhar, o passo falha depois de tentar
 * todas (o custo das imagens geradas entra no job) e o admin escolhe "Tentar de novo" ou "Pular".
 */
async function runAvatars(supabase: Supabase, job: Job, storyId: string): Promise<Executed> {
  const { data: bibleStep } = await supabase
    .from("generation_steps")
    .select("result")
    .eq("job_id", job.id)
    .eq("kind", "bible")
    .eq("status", "done")
    .maybeSingle();
  let ids = (bibleStep?.result as { newCharacterIds?: string[] } | null)?.newCharacterIds;
  if (!ids) {
    // Sem a lista (não deveria acontecer): personagens em rascunho ligadas a esta história.
    const { data: links } = await supabase.from("story_characters").select("character_id, characters(status)").eq("story_id", storyId);
    ids = (links ?? []).filter((l) => l.characters?.status === "draft").map((l) => l.character_id);
  }
  if (!ids.length) return { result: { generated: [] } };

  const { data: pending, error } = await supabase
    .from("characters")
    .select("id, name, age, visual")
    .in("id", ids)
    .eq("kind", "individual")
    .is("avatar_path", null);
  if (error) throw error;
  if (!pending?.length) return { result: { generated: [] } };

  let images = 0;
  const outcomes = await mapLimited(pending, AVATAR_CONCURRENCY, async (c) => {
    try {
      if (!c.visual.trim()) return { name: c.name, error: "sem aparência (visual)" };
      const prompt = buildPortraitPrompt({ kind: "individual", name: c.name, age: c.age, visual: c.visual });
      // Foto borrada pelo filtro da Venice: refaz uma vez sozinho; borrada de novo, falha com aviso claro.
      const generated = await generateImagesDetailed(prompt, { variants: 1, aspect: "1:1", rejectBlurred: true });
      images += generated.billed;
      const [image] = generated.images;
      if (!image) return { name: c.name, error: "a Venice não devolveu a foto" };
      const stored = await storeCharacterAvatar(supabase, c.id, Buffer.from(image.base64, "base64"), "webp", image.mime);
      return stored.ok ? { id: c.id, name: c.name, path: stored.path } : { name: c.name, error: stored.error };
    } catch (e) {
      if (e instanceof VeniceBlurredError) {
        images += e.billed;
        return { name: c.name, error: "a foto veio borrada pelo filtro de conteúdo da Venice duas vezes; tente de novo ou envie uma foto" };
      }
      // Detalhe técnico (status/JSON da Venice) só no log do servidor; o admin vê um texto curto.
      console.error(`[avatars] ${c.name}:`, e);
      return { name: c.name, error: "a Venice não conseguiu gerar a foto agora" };
    }
  });
  const costUsd = imageCostUsd(veniceModels.image(), images);
  const failed = outcomes.filter((o) => "error" in o);
  if (failed.length) {
    throw new SpentError(`Avatar não gerado para ${failed.map((f) => `${f.name} (${f.error})`).join("; ")}.`, costUsd);
  }
  return { result: { generated: outcomes }, costUsd };
}

async function runCover(supabase: Supabase, bible: Bible, storyId: string): Promise<Executed> {
  const prompt = buildCoverPrompt({ title: bible.title, brief: `${bible.cover_brief}\nCharacters: ${bible.characters.map((c) => c.visual).join("; ")}`, tags: bible.tags });
  const [image] = await generateImages(prompt, { variants: 1, aspect: "3:4" });
  if (!image) throw new Error("A Venice não devolveu a capa.");
  const path = `${storyId}/${Date.now()}.webp`;
  const { error } = await supabase.storage.from("covers").upload(path, Buffer.from(image.base64, "base64"), { contentType: image.mime });
  if (error) throw new Error("Falha ao salvar a capa.");
  await supabase.from("stories").update({ cover_path: path }).eq("id", storyId);
  return { result: { path }, costUsd: imageCostUsd(veniceModels.image()) };
}

/** Junta as partes escritas (em ordem) num texto único e grava em story_contents. */
async function assembleStoryText(supabase: Supabase, storyId: string, parts: Map<number, PartDraft>) {
  const body = [...parts.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, p]) => (p.body ?? "").trim())
    .filter(Boolean)
    .join("\n\n");
  const { error } = await supabase.from("story_contents").upsert({ story_id: storyId, body }, { onConflict: "story_id" });
  if (error) throw new Error("Falha ao salvar o texto da história.");
  return body;
}

async function runPartText(supabase: Supabase, job: Job, bible: Bible, settings: GenerationSettings, storyId: string, number: number): Promise<Executed> {
  const done = await partResults(supabase, job.id);
  const summaries: string[] = [];
  for (let n = 1; n < number; n++) {
    const prev = done.get(n);
    if (prev?.summary) summaries.push(prev.summary);
  }
  const previousEnding = number > 1 ? (done.get(number - 1)?.body ?? "").trim().slice(-1500) : "";

  const { content, costUsd } = await chat(partPrompt(bible, settings, number, summaries, previousEnding), {
    jsonSchema: partSchema,
    // Português gasta ~2,5–3 tokens por palavra, o JSON escapa aspas/quebras e modelos
    // de raciocínio usam o mesmo limite para "pensar". Folga grande; paga-se só o usado.
    maxTokens: Math.min(16_000, Math.ceil(settings.wordsPerPart * 4) + 3_000),
    model: settings.textModel,
    // O roteiro já vem da bíblia: escrever a parte não precisa de raciocínio longo.
    disableThinking: true,
  });
  const draft = parseJsonLoose<PartDraft>(content);
  const body = (draft.body ?? "").replace(/\r\n/g, "\n").trim();
  const words = countWords(body);
  if (words < settings.wordsPerPart * 0.5) throw new Error(`A parte ${number} do texto veio curta demais (${words} palavras). Tente de novo.`);

  const result: PartDraft & { words: number } = { body, summary: draft.summary, image_prompt: draft.image_prompt, ambient_prompt: draft.ambient_prompt, words };
  done.set(number, result);
  const full = await assembleStoryText(supabase, storyId, done);
  return { result: { ...result, totalWords: countWords(full) }, costUsd };
}

async function runSceneImage(supabase: Supabase, job: Job, bible: Bible, settings: GenerationSettings, storyId: string): Promise<Executed> {
  // Leve/média: ~40% do texto. Intensa: na abertura (~12%), antes da cena de sexo.
  const part = sceneImagePart(settings.parts, settings.intensity);
  const draft = (await partResults(supabase, job.id)).get(part);
  const scene = draft?.image_prompt || bible.parts.find((p) => p.number === part)?.outline || bible.cover_brief;
  const [image] = await generateImages(sceneImagePrompt(scene, bible), { variants: 1, aspect: "16:9" });
  if (!image) throw new Error("A Venice não devolveu a imagem da cena.");

  const path = `${storyId}/${randomUUID()}.webp`;
  const { error } = await supabase.storage.from(MEDIA_BUCKET).upload(path, Buffer.from(image.base64, "base64"), { contentType: image.mime });
  if (error) throw new Error("Falha ao salvar a imagem da cena.");
  const { data: asset, error: assetError } = await supabase
    .from("story_assets")
    .insert({ story_id: storyId, kind: "image", path, caption: null })
    .select("id")
    .single();
  if (assetError) throw assetError;

  const { data: content } = await supabase.from("story_contents").select("body").eq("story_id", storyId).single();
  await supabase
    .from("story_contents")
    .update({ body: insertAssetMarker(content?.body ?? "", asset.id, sceneImageFraction(settings.intensity)) })
    .eq("story_id", storyId);
  return { result: { asset_id: asset.id }, costUsd: imageCostUsd(veniceModels.image()) };
}

/** Cada parágrafo vai cortado na análise da cena íntima (limita o custo em histórias longas). */
const INTIMATE_PARAGRAPH_CLIP = 420;

/**
 * Cena íntima (leve/média/intensa): uma chamada barata à IA de texto lê o texto pronto (parágrafos numerados)
 * e devolve onde a cena de sexo começa/termina, quem participa, os momentos que viram imagem íntima (1 na
 * leve/média, 2 na intensa) e os pontos de efeito sonoro. Não altera o texto. Sem cena: conclui com
 * found=false (imagens e efeitos ficam de fora).
 */
async function runIntimateScene(supabase: Supabase, bible: Bible, settings: GenerationSettings, storyId: string): Promise<Executed> {
  if (!hasIntimateMedia(settings.intensity)) return { result: noScene(settings.intensity) };
  const { data: content } = await supabase.from("story_contents").select("body").eq("story_id", storyId).maybeSingle();
  const paragraphs = storyParagraphs(content?.body ?? "");
  if (!paragraphs.length) throw new Error("A história ainda não tem texto para analisar.");

  const clip = (t: string) => (t.length > INTIMATE_PARAGRAPH_CLIP ? t.slice(0, INTIMATE_PARAGRAPH_CLIP) + "…" : t);
  const { content: answer, costUsd } = await chat(
    intimateScenePrompt({
      paragraphs: paragraphs.map(clip),
      characters: bible.characters.map((c) => ({ name: c.name, age: c.age, visual: c.visual })),
      setting: bible.setting,
      intensity: settings.intensity,
      maxEffects: maxEffects(settings.intensity),
      imageCount: imageCount(settings.intensity),
    }),
    { jsonSchema: intimateSceneSchema, maxTokens: 3000, temperature: 0.2, model: settings.textModel, disableThinking: true },
  );
  const scene = normalizeIntimateAnalysis(
    parseJsonLoose(answer),
    paragraphs,
    bible.characters.map((c) => c.name),
    settings.intensity,
  );
  return { result: scene, costUsd };
}

/** Resultado do passo intimate_scene desta geração (ou null se não rodou/foi pulado). */
async function intimateSceneOfJob(supabase: Supabase, jobId: string): Promise<IntimateScene | null> {
  const { data } = await supabase
    .from("generation_steps")
    .select("result")
    .eq("job_id", jobId)
    .eq("kind", "intimate_scene")
    .eq("status", "done")
    .maybeSingle();
  return (data?.result as unknown as IntimateScene | null) ?? null;
}

/**
 * Imagens íntimas do casal (com imagens): ilustração erótica e artística, sem explícito
 * (lib/venice/intimate-prompt.ts), com safe_mode desligado e modelo próprio (VENICE_INTIMATE_IMAGE_MODEL).
 * Leve/média: 1 imagem no começo da cena. Intensa: 2 imagens dentro da cena, nos momentos da análise (1º e
 * 2º terço), com poses diferentes. Cada uma vira um story_asset `intimate_image` (mesmo acesso das outras
 * mídias: só acesso completo) e um {{asset:id}} no texto, sempre depois da amostra grátis e longe da
 * imagem suave. A posição de cada uma é o próprio marcador no texto (o leitor lê a ordem de lá).
 * Idempotente e seguro para regerar ("Tentar de novo"): gera as novas primeiro; só depois de salvas troca
 * os marcadores no texto e apaga as anteriores (texto, banco e Storage). Falhou no meio: as antigas ficam.
 */
async function runIntimateImage(supabase: Supabase, job: Job, bible: Bible, storyId: string): Promise<Executed> {
  const scene = await intimateSceneOfJob(supabase, job.id);
  if (!scene?.found) return { result: { skipped: "A história não tem cena íntima: nenhuma imagem gerada." } };

  // Onde cada imagem entra (no texto atual, sem as íntimas anteriores): decide antes de gerar.
  const media = supabase.storage.from(MEDIA_BUCKET);
  const { data: olds } = await supabase.from("story_assets").select("id, path").eq("story_id", storyId).eq("kind", "intimate_image");
  const { data: content } = await supabase.from("story_contents").select("body").eq("story_id", storyId).single();
  const stripOlds = (text: string) => (olds ?? []).reduce((b, o) => b.replace(new RegExp(`\\n*\\{\\{asset:${o.id}\\}\\}`, "gi"), ""), text);
  const baseBody = stripOlds(content?.body ?? "");
  const paragraphs = storyParagraphs(baseBody);
  const start = locateParagraph(paragraphs, scene.startAnchor, scene.start);
  const end = Math.max(start, locateParagraph(paragraphs, scene.endAnchor, scene.end));
  const sceneStep = await supabase
    .from("generation_steps")
    .select("result")
    .eq("job_id", job.id)
    .eq("kind", "scene_image")
    .eq("status", "done")
    .maybeSingle();
  const sceneAssetId = (sceneStep.data?.result as { asset_id?: string } | null)?.asset_id;
  // Resultado antigo (sem `moments`) = 1 imagem; a intensa pede 2, a leve/média 1.
  const moments = sceneMoments(scene).slice(0, Math.max(1, imageCount(scene.intensity)));
  const positions = intimateImageParagraphs({
    wanted: moments.map((m) => locateParagraph(paragraphs, m.anchor, m.paragraph)),
    start: start === -1 ? Math.floor(paragraphs.length * 0.6) : start,
    end: end === -1 ? paragraphs.length - 1 : end,
    total: paragraphs.length,
    sampleParagraphs: sampleParagraphCount(baseBody),
    sceneImageAfter: sceneAssetId ? paragraphBeforeAsset(baseBody, sceneAssetId) : -1,
  });
  if (!positions.length) throw new Error("A história é curta demais para posicionar a imagem íntima.");

  const people = bible.characters.filter((c) => !scene.participants.length || scene.participants.includes(c.name));
  const subjects = people.map((c) => ({ name: c.name, age: c.age, visual: c.visual }));
  const model = veniceModels.intimateImage();
  let billed = 0;
  const created: { id: string; path: string; after: number; moment: number }[] = [];
  const cleanup = async () => {
    if (!created.length) return;
    await supabase.from("story_assets").delete().in("id", created.map((c) => c.id));
    await media.remove(created.map((c) => c.path));
  };
  const fail = async (message: string): Promise<never> => {
    await cleanup();
    throw new SpentError(message, imageCostUsd(model, billed));
  };

  for (const [i, after] of positions.entries()) {
    const label = positions.length > 1 ? `A imagem íntima ${i + 1} de ${positions.length}` : "A imagem íntima";
    const prompt = buildIntimatePrompt({ scene: moments[i]?.prompt || scene.imagePrompt, setting: bible.setting, subjects });
    let generated;
    try {
      // Imagem borrada pela Venice (x-venice-is-blurred): uma nova tentativa sozinha; borrada de novo, falha.
      generated = await generateImagesDetailed(prompt, { variants: 1, aspect: "16:9", model, safeMode: false, rejectBlurred: true, negative: INTIMATE_NEGATIVE_PROMPT });
    } catch (e) {
      if (e instanceof VeniceBlurredError) {
        billed += e.billed;
        return fail(`${label} veio borrada pela Venice duas vezes (modelo ${model}). Tente de novo, troque VENICE_INTIMATE_IMAGE_MODEL ou pule este passo.`);
      }
      await cleanup();
      if (billed) throw new SpentError(e instanceof Error ? e.message : "Erro inesperado.", imageCostUsd(model, billed));
      throw e;
    }
    billed += generated.billed;
    const [image] = generated.images;
    if (!image) return fail(`${label} não veio da Venice.`);

    const path = `${storyId}/intima-${randomUUID()}.webp`;
    const { error } = await media.upload(path, Buffer.from(image.base64, "base64"), { contentType: image.mime });
    if (error) return fail(`Falha ao salvar a imagem íntima${positions.length > 1 ? ` ${i + 1}` : ""}.`);
    const { data: asset, error: assetError } = await supabase
      .from("story_assets")
      .insert({ story_id: storyId, kind: "intimate_image", path, caption: null })
      .select("id")
      .single();
    if (assetError) {
      await media.remove([path]);
      return fail("Falha ao registrar a imagem íntima.");
    }
    created.push({ id: asset.id, path, after, moment: i + 1 });
  }
  const costUsd = imageCostUsd(model, billed);

  // Troca no texto: tira os marcadores antigos e põe os novos (a contagem de parágrafos ignora marcadores,
  // então a ordem de inserção não muda a posição).
  const { data: current } = await supabase.from("story_contents").select("body").eq("story_id", storyId).single();
  const body = created.reduce((b, c) => insertAssetAfterParagraph(b, c.id, c.after), stripOlds(current?.body ?? baseBody));
  const { error: bodyError } = await supabase.from("story_contents").update({ body }).eq("story_id", storyId);
  if (bodyError) {
    await cleanup();
    throw new SpentError("Falha ao posicionar a imagem íntima no texto.", costUsd);
  }
  if (olds?.length) {
    await supabase.from("story_assets").delete().in("id", olds.map((o) => o.id));
    await media.remove(olds.map((o) => o.path));
  }
  return {
    result: {
      // Compatibilidade: 1ª imagem nos campos antigos.
      asset_id: created[0].id,
      after_paragraph: created[0].after,
      images: created.map((c) => ({ asset_id: c.id, after_paragraph: c.after, moment: c.moment })),
      paragraphs: paragraphs.length,
      model,
    },
    costUsd,
  };
}

/** Resultado do passo intimate_scene mais recente da história (de qualquer geração), ou null. */
async function latestIntimateScene(supabase: Supabase, storyId: string): Promise<IntimateScene | null> {
  const { data } = await supabase
    .from("generation_steps")
    .select("result, finished_at, generation_jobs!inner(story_id)")
    .eq("kind", "intimate_scene")
    .eq("status", "done")
    .eq("generation_jobs.story_id", storyId)
    .order("finished_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  return (data?.result as unknown as IntimateScene | null) ?? null;
}

/** Cena achada de novo no texto atual (o admin pode ter editado): [start, end] em parágrafos, ou null. */
function locateScene(scene: IntimateScene | null, paragraphs: string[]): { start: number; end: number } | null {
  if (!scene?.found || !paragraphs.length) return null;
  const start = locateParagraph(paragraphs, scene.startAnchor, scene.start);
  if (start < 0) return null;
  const end = Math.max(start, locateParagraph(paragraphs, scene.endAnchor, scene.end));
  return { start, end: end < 0 ? start : end };
}

/**
 * Sons de prazer da cena íntima para a narração, da análise mais recente. Os parágrafos são achados de novo
 * pelo começo do texto (o admin pode ter editado). Só com modelo xAI (as tags são dele) e só os sons da
 * intensidade (análises antigas: inhale/exhale → breath; moan na leve/média → gemido suave).
 */
function intimateEffectsFor(scene: IntimateScene | null, paragraphs: string[], intensity: Intensity) {
  if (!scene?.found) return [];
  return (scene.effects ?? [])
    .map((e) => ({ ...e, sound: normalizeSound(e.sound, intensity) }))
    .filter((e): e is typeof e & { sound: IntimateSound } => e.sound !== null)
    .map((e) => ({ ...e, paragraph: locateParagraph(paragraphs, e.anchor, e.paragraph) }))
    .filter((e) => e.paragraph >= 0);
}

const MAX_AMBIGUOUS_LINES = 60; // teto de custo da resolução de falantes por IA (≈ US$ 0,002)
/**
 * Narração: cada chamada do passo (uma server action, maxDuration 300 s; "running" há 5 min é retomado por
 * outra aba) narra até NARRATION_BATCH trechos novos, não começa trecho novo depois de 2 min e não espera
 * limite além de 4 min. O ritmo vem do limite da Venice (tts-xai-v1: 60 pedidos/min na conta paga),
 * lido dos cabeçalhos x-ratelimit-*; a concorrência vem de VENICE_TTS_CONCURRENCY (padrão 2).
 */
const NARRATION_BATCH = 30;
const NARRATION_SOFT_BUDGET_MS = 120_000;
const NARRATION_HARD_BUDGET_MS = 240_000;
/** Um portão de limite por modelo, compartilhado entre chamadas no mesmo processo do servidor. */
const ttsGates = new Map<string, RateGate>();
function ttsGate(model: string) {
  let gate = ttsGates.get(model);
  if (!gate) ttsGates.set(model, (gate = new RateGate()));
  return gate;
}

/** Roda `fn` sobre os itens com no máximo `limit` em paralelo, preservando a ordem do resultado. */
async function mapLimited<T, R>(items: T[], limit: number, fn: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        results[i] = await fn(items[i], i);
      }
    }),
  );
  return results;
}

/** Pede à IA o falante das falas ambíguas. Falha ou resposta estranha: fica o que as heurísticas decidiram. */
async function resolveAmbiguousSpeakers(segments: NarrationSegment[], names: string[], model?: string): Promise<number> {
  const ambiguous = segments.filter((s) => s.ambiguous).slice(0, MAX_AMBIGUOUS_LINES);
  if (!ambiguous.length || names.length < 2) return 0;
  const clip = (t: string, n: number) => (t.length > n ? t.slice(0, n) + "…" : t);
  const items = ambiguous.map((s) => ({
    id: s.id,
    before: clip(segments[s.id - 1]?.text ?? "", 220),
    line: clip(s.text, 220),
    after: clip(segments[s.id + 1]?.text ?? "", 220),
  }));
  try {
    const { content, costUsd } = await chat(speakerPrompt(items, names), {
      jsonSchema: speakerSchema,
      maxTokens: 2000,
      temperature: 0,
      model,
      disableThinking: true,
    });
    const { assignments } = parseJsonLoose<{ assignments?: { id: number; speaker: string }[] }>(content);
    const byName = new Map(names.map((n) => [n.toLowerCase(), n]));
    for (const a of assignments ?? []) {
      const segment = segments[Number(a.id)];
      const name = byName.get(String(a.speaker).trim().toLowerCase());
      if (segment?.ambiguous && name) segment.speaker = name;
    }
    return costUsd;
  } catch {
    return 0;
  }
}

/** Progresso da narração guardado em generation_steps.result entre as chamadas. */
type NarrationProgress = {
  model: string;
  plan: TtsRequest[];
  /** Quantos trechos já estão salvos (não precisam ser os primeiros: a fonte da verdade é a pasta `tmp`). */
  done: number;
  characters: number;
  voices: string[];
  ambiguousLeft: number;
  /** Sons de prazer da cena íntima incluídos no plano (tags do xAI). */
  effects?: number;
  /** Pasta temporária dos pedaços (story-media/<story_id>/tmp-<step_id>). */
  tmp: string;
  /**
   * Formato dos pedaços: "wav" (xAI desde dez/2026: montagem em PCM com pausas controladas, ver
   * lib/audio/pcm.ts) ou "mp3" (demais modelos e narrações começadas antes; colagem dos MP3).
   */
  format?: "wav" | "mp3";
  /** Cena íntima principal no texto narrado (parágrafos), para marcar os segundos na montagem. */
  scene?: { start: number; end: number; startAnchor: string; endAnchor: string } | null;
};

/** Entrega das falas das personagens no xAI (VENICE_TTS_CHARACTER_STYLE=plain desliga o <soft>). */
function characterStyle(): CharacterStyle {
  return process.env.VENICE_TTS_CHARACTER_STYLE === "plain" ? "plain" : "soft";
}

/** Plano da narração da história inteira: uma voz por personagem (modelos com vozes) ou voz única. */
async function planStoryNarration(supabase: Supabase, storyId: string, opts: { intensity?: Intensity; textModel?: string }) {
  const { data: content } = await supabase.from("story_contents").select("body").eq("story_id", storyId).maybeSingle();
  const body = content?.body ?? "";
  const text = plainTextForNarration(body);
  if (!text) throw new Error("A história ainda não tem texto para narrar.");

  const model = veniceModels.tts();
  const paragraphs = storyParagraphs(body);
  const analysis = await latestIntimateScene(supabase, storyId);
  const located = locateScene(analysis, paragraphs);
  const scene = located
    ? { ...located, startAnchor: anchorOf(paragraphs[located.start]), endAnchor: anchorOf(paragraphs[located.end]) }
    : null;
  if (!isMultiVoiceModel(model)) {
    // Modelo de uma voz só: sem marcadores, a voz vem do .env.
    const requests = splitForTts(text, TTS_MAX_CHARS).map((chunk) => ({ voice: veniceModels.ttsVoice(), text: chunk }));
    return { model, requests, llmCost: 0, voices: [veniceModels.ttsVoice()], ambiguousLeft: 0, effects: 0, format: "mp3" as const, scene: null };
  }
  const cast = await ensureStoryVoices(supabase, storyId, model);
  const people = cast.members.map((m) => ({ name: m.name, gender: m.gender }));
  const segments = segmentForNarration(body, people);
  const llmCost = await resolveAmbiguousSpeakers(segments, people.map((p) => p.name), opts.textModel);
  const voices = new Map(cast.members.map((m) => [m.name, m.voice]));
  const pauses = pauseStyleFor(model);
  const xai = pauses === "xai";
  const intensity = opts.intensity ?? "media";
  // Sons de prazer da cena íntima, na voz de cada personagem (tags do xAI).
  const effects = xai ? intimateEffectsFor(analysis, paragraphs, intensity) : [];
  const withEffects = applyIntimateEffects(segments, effects, voices);
  const requests = buildNarrationPlan(withEffects, {
    maxChars: TTS_MAX_CHARS,
    narratorVoice: cast.narrator,
    voices,
    pauses,
    pauseScale: PAUSE_SCALE[intensity],
    // xAI: pausas postas na montagem (WAV aparado), falas das personagens suaves, plano quebrado no começo
    // e depois do fim da cena (marcação exata em segundos para a música).
    gaps: xai ? "audio" : "markers",
    characterStyle: characterStyle(),
    intensity,
    breakBefore: scene ? new Set([scene.start, scene.end + 1]) : undefined,
  });
  return {
    model,
    requests,
    llmCost,
    voices: [...new Set(requests.map((r) => r.voice))],
    ambiguousLeft: segments.filter((s) => s.ambiguous && !s.speaker).length,
    effects: withEffects.filter((s) => s.effect).length,
    format: xai ? ("wav" as const) : ("mp3" as const),
    scene,
  };
}

const partPath = (tmp: string, index: number, format: "wav" | "mp3" = "mp3") => `${tmp}/${String(index).padStart(5, "0")}.${format}`;
const LIST_PAGE = 1000;

/** Índices dos trechos já salvos na pasta temporária (o que já foi pago não é pedido de novo). */
async function savedPieces(media: ReturnType<Supabase["storage"]["from"]>, tmp: string, total: number, format: "wav" | "mp3"): Promise<Set<number>> {
  const saved = new Set<number>();
  const name = new RegExp(`^(\\d{5})\\.${format}$`);
  for (let offset = 0; ; offset += LIST_PAGE) {
    const { data, error } = await media.list(tmp, { limit: LIST_PAGE, offset, sortBy: { column: "name", order: "asc" } });
    if (error) throw new Error("Não foi possível ler o progresso da narração. Tente de novo.");
    for (const file of data ?? []) {
      const match = name.exec(file.name);
      if (match && Number(match[1]) < total) saved.add(Number(match[1]));
    }
    if (!data || data.length < LIST_PAGE) return saved;
  }
}

/**
 * Marcação da cena principal (story_contents.main_scene). `seconds` = na narração `narrationPath`;
 * null = sem narração (a leitura ainda usa os parágrafos).
 */
type MainScene = {
  startParagraph: number;
  endParagraph: number;
  startAnchor: string;
  endAnchor: string;
  startSeconds: number | null;
  endSeconds: number | null;
  narrationPath: string | null;
  estimated: boolean;
};

async function saveMainScene(supabase: Supabase, storyId: string, scene: MainScene) {
  const { error } = await supabase
    .from("story_contents")
    .update({ main_scene: scene as unknown as Json })
    .eq("story_id", storyId);
  if (error) console.error("Não foi possível gravar a marcação da cena", error.message);
}

/**
 * Narração única da história, em lotes: 1ª chamada monta o plano (falantes + vozes); as seguintes narram
 * os trechos que ainda não estão no Storage (cada um é salvo assim que fica pronto, então uma falha ou
 * nova tentativa não paga de novo o que já foi narrado); a última junta tudo num MP3 só,
 * troca stories.narration_path (o áudio antigo é apagado), grava a duração e a marcação da cena em segundos.
 * xAI (formato "wav"): cada pedaço é aparado nas pontas e as pausas entre pedaços são as do plano (`gapAfter`),
 * com fade curto nas emendas; o MP3 final é codificado aqui (lib/audio/mp3-encode.ts).
 */
async function runNarrationStep(supabase: Supabase, settings: GenerationSettings, storyId: string, step: Step): Promise<Executed> {
  let progress = step.result as unknown as NarrationProgress | null;
  if (!progress?.plan) {
    const planned = await planStoryNarration(supabase, storyId, { intensity: settings.intensity, textModel: settings.textModel });
    progress = {
      model: planned.model,
      plan: planned.requests,
      done: 0,
      characters: planCharacters(planned.requests),
      voices: planned.voices,
      ambiguousLeft: planned.ambiguousLeft,
      effects: planned.effects,
      tmp: `${storyId}/tmp-${step.id}`,
      format: planned.format,
      scene: planned.scene,
    };
    return { partial: true, result: progress, costUsd: planned.llmCost };
  }

  const media = supabase.storage.from(MEDIA_BUCKET);
  const tmp = progress.tmp;
  const format = progress.format ?? "mp3";
  const saved = await savedPieces(media, tmp, progress.plan.length, format);
  if (saved.size < progress.plan.length) {
    const model = progress.model;
    const startedAt = Date.now();
    const outcome = await narratePending(
      progress.plan,
      saved,
      {
        concurrency: ttsConcurrency(),
        softDeadline: startedAt + NARRATION_SOFT_BUDGET_MS,
        hardDeadline: startedAt + NARRATION_HARD_BUDGET_MS,
        maxRequests: NARRATION_BATCH,
        gate: ttsGate(model),
      },
      {
        speak: (r, timeoutMs) => speechWithRateLimit(r.text, { voice: r.voice, model, timeoutMs, format }),
        save: async (index, audio) => {
          const { error } = await media.upload(partPath(tmp, index, format), audio, {
            contentType: format === "wav" ? "audio/wav" : "audio/mpeg",
            upsert: true,
          });
          if (error) throw new Error("Falha ao guardar um pedaço da narração.");
        },
      },
    );
    // Custo do TTS = caracteres enviados × preço do modelo, só dos pedidos que a Venice atendeu nesta chamada.
    const costUsd = ttsRequestsCostUsd(outcome.spent, model);
    const result: NarrationProgress = { ...progress, done: saved.size + outcome.completed.length };
    // Falhou, ou o limite não deixou narrar nada nesta chamada: para e deixa o admin tentar de novo
    // (sem isso, um limite longo viraria um laço de chamadas). O progresso salvo vai junto.
    const failure =
      outcome.error ??
      (outcome.completed.length === 0
        ? (outcome.deadlineCause ?? new Error("A Venice não liberou a narração a tempo. Tente de novo em instantes."))
        : undefined);
    if (failure) {
      console.error("[narration]", failure);
      throw new SpentError(narrationErrorMessage(failure), costUsd, result);
    }
    return { partial: true, result, costUsd };
  }

  const paths = progress.plan.map((_, i) => partPath(tmp, i, format));
  const pieces = await mapLimited(paths, 6, async (p) => {
    const { data, error } = await media.download(p);
    if (error || !data) throw new Error("Falha ao juntar a narração (pedaço ausente). Tente de novo.");
    return new Uint8Array(await data.arrayBuffer());
  });
  let audio: Buffer;
  let timings: { start: number; end: number }[];
  if (format === "wav") {
    let assembled;
    try {
      assembled = assembleNarration(
        pieces.map((p) => parseWav(p)),
        progress.plan.map((r) => r.gapAfter ?? 0),
      );
    } catch (e) {
      console.error("[narration] montagem", e);
      throw new Error("Falha ao montar a narração (pedaço de áudio inválido). Tente de novo.");
    }
    audio = encodeMp3(assembled);
    timings = assembled.timings;
  } else {
    audio = concatMp3(pieces);
    let at = 0;
    timings = pieces.map((p) => {
      const d = mp3DurationSeconds(p);
      const t = { start: at, end: at + d };
      at += d;
      return t;
    });
  }
  const path = `${storyId}/narracao-${randomUUID().slice(0, 8)}.mp3`;
  const { error } = await media.upload(path, audio, { contentType: "audio/mpeg" });
  if (error) throw new Error("Falha ao salvar a narração.");
  const seconds = Math.round(mp3DurationSeconds(audio));

  const { data: old } = await supabase.from("stories").select("narration_path").eq("id", storyId).single();
  const { error: updateError } = await supabase.from("stories").update({ narration_path: path, narration_seconds: seconds }).eq("id", storyId);
  if (updateError) throw new Error("Falha ao registrar a narração.");
  await media.remove([...(old?.narration_path ? [old.narration_path] : []), ...paths]);

  // Marcação da cena em segundos (exata: o plano é quebrado no começo e depois do fim da cena).
  const scene = progress.scene;
  const sceneSeconds = scene ? sceneSecondsFromTimings(progress.plan, timings, scene) : null;
  if (scene) {
    await saveMainScene(supabase, storyId, {
      startParagraph: scene.start,
      endParagraph: scene.end,
      startAnchor: scene.startAnchor,
      endAnchor: scene.endAnchor,
      startSeconds: sceneSeconds?.startSeconds ?? null,
      endSeconds: sceneSeconds?.endSeconds ?? null,
      narrationPath: path,
      estimated: false,
    });
  }

  await saveParagraphSeconds(supabase, storyId, { plan: progress.plan, timings, narrationSeconds: seconds });

  return {
    result: {
      path,
      seconds,
      characters: progress.characters,
      chunks: progress.plan.length,
      voices: progress.voices,
      ambiguousLeft: progress.ambiguousLeft,
      effects: progress.effects ?? 0,
      model: progress.model,
      format,
      scene: scene ? { ...scene, ...sceneSeconds } : null,
      /** Custo do TTS da narração inteira (já somado ao job lote a lote). */
      ttsCostUsd: ttsRequestsCostUsd(progress.plan, progress.model),
    },
  };
}

// --- Modo ouvir: tempo por parágrafo e imagens extras ---------------------------------------------------

/**
 * Grava em story_contents.listen_plan o segundo de início de cada parágrafo, medido na montagem da narração
 * (`estimated: false`); as imagens do modo ouvir que já existem ficam. Sem como medir (plano sem parágrafos):
 * estimativa proporcional ao texto sobre a duração gravada (`estimated: true`).
 */
async function saveParagraphSeconds(
  supabase: Supabase,
  storyId: string,
  o: { plan: readonly TtsRequest[]; timings: readonly { start: number; end: number }[]; narrationSeconds: number },
) {
  const { data: content } = await supabase.from("story_contents").select("body, listen_plan").eq("story_id", storyId).maybeSingle();
  if (!content) return;
  const paragraphs = storyParagraphs(content.body);
  const exact = paragraphSecondsFromTimings(o.plan, o.timings, paragraphs.length, paragraphs);
  const paragraphSeconds = exact ?? estimateParagraphSeconds(paragraphs, o.narrationSeconds);
  const previous = parseListenPlan(content.listen_plan);
  const plan: ListenPlan = { images: previous?.images ?? [], paragraphSeconds, estimated: exact === null && paragraphSeconds !== null };
  const { error } = await supabase.from("story_contents").update({ listen_plan: plan as unknown as Json }).eq("story_id", storyId);
  if (error) console.error("Não foi possível gravar o tempo dos parágrafos", error.message);
}

/** O que se sabe sobre as imagens do modo ouvir de uma história (a ação, a estimativa e o passo usam o mesmo cálculo). */
export type ListenImagesInfo = {
  hasText: boolean;
  paragraphs: string[];
  body: string;
  narrationSeconds: number | null;
  minutes: number;
  /** Meta de imagens da história: ~1 por minuto, mínimo 3. */
  target: number;
  /** Imagens que já existem no texto (`image` e `intimate_image`), no parágrafo de cada uma. */
  existing: number[];
  /** Imagens novas a gerar (meta − existentes). */
  needed: number;
  /** Parágrafos-alvo das imagens novas. */
  slots: number[];
  intensity: Intensity;
  textModel?: string;
  /** Cena íntima principal no texto atual (null: sem análise ou sem cena). */
  scene: { start: number; end: number } | null;
  sampleParagraphs: number;
  /** Das imagens novas, quantas devem cair na cena íntima (viram `intimate` na média/intensa). */
  expectedIntimate: number;
  estimatedCostUsd: number;
  hasListenPlan: boolean;
};

export async function listenImagesInfo(supabase: Supabase, storyId: string): Promise<ListenImagesInfo> {
  const [{ data: story }, { data: content }, { data: assets }, { intensity, textModel }] = await Promise.all([
    supabase.from("stories").select("narration_path, narration_seconds").eq("id", storyId).maybeSingle(),
    supabase.from("story_contents").select("body, listen_plan, main_scene").eq("story_id", storyId).maybeSingle(),
    supabase.from("story_assets").select("id, kind").eq("story_id", storyId),
    storyIntensity(supabase, storyId),
  ]);
  const body = content?.body ?? "";
  const paragraphs = storyParagraphs(body);
  const narrationSeconds = story?.narration_path && story.narration_seconds ? story.narration_seconds : null;
  const minutes = narrationMinutes({ narrationSeconds, words: countWords(body) });
  const kinds = new Map((assets ?? []).filter((a) => a.kind === "image" || a.kind === "intimate_image").map((a) => [a.id.toLowerCase(), a.kind]));
  const last = Math.max(0, paragraphs.length - 1);
  const existing = assetPositions(body)
    .filter((p) => kinds.has(p.id))
    .map((p) => Math.max(0, Math.min(last, p.afterParagraph)))
    .sort((a, b) => a - b);
  const needed = paragraphs.length ? listenImagesNeeded(minutes, existing.length) : 0;
  // Cena principal: a da análise mais recente; história antiga sem análise usa a marcação gravada pela música/narração.
  const marked = resolveMainScene(content?.main_scene, paragraphs, null);
  const scene = locateScene(await latestIntimateScene(supabase, storyId), paragraphs) ?? (marked ? { start: marked.startParagraph, end: marked.endParagraph } : null);
  const sampleParagraphs = sampleParagraphCount(body);
  const slots = listenSlots({ count: needed, existing, total: paragraphs.length, weights: paragraphs.map((p) => p.length + 1) });
  const intimateAllowed = intensity !== "leve" && scene !== null;
  // Sem cena conhecida, tudo vira `scene` (a estimativa não espera imagem íntima).
  const expectedIntimate = intimateAllowed ? slots.filter((p) => p >= Math.max(scene!.start, sampleParagraphs) && p <= scene!.end).length : 0;
  return {
    hasText: paragraphs.length > 0,
    paragraphs,
    body,
    narrationSeconds,
    minutes,
    target: needed + existing.length,
    existing,
    needed,
    slots,
    intensity,
    textModel,
    scene,
    sampleParagraphs,
    expectedIntimate,
    estimatedCostUsd: listenImagesCostUsd(
      { count: needed, intimateCount: expectedIntimate },
      { image: veniceModels.image(), intimateImage: veniceModels.intimateImage() },
    ),
    hasListenPlan: parseListenPlan(content?.listen_plan) !== null,
  };
}

/**
 * Gera (de novo) só as imagens do modo ouvir de uma história existente ("Gerar mais imagens"), sem mexer no texto
 * nem na narração: uma geração com o passo `listen_images`. História sem `listen_plan`: grava já o tempo por
 * parágrafo estimado (proporcional ao texto sobre a duração da narração gravada). As `listen_image` anteriores só
 * são trocadas quando as novas ficam prontas. Já existe uma em andamento: devolve a mesma.
 */
export async function createListenImagesJob(input: { storyId: string; userId: string }, client?: Supabase) {
  const supabase = client ?? (await createClient());
  const { data: story } = await supabase.from("stories").select("title, target_minutes").eq("id", input.storyId).maybeSingle();
  if (!story) throw new Error("História não encontrada.");
  const { data: running } = await supabase.from("generation_jobs").select("id, settings, cost_usd").eq("story_id", input.storyId).eq("status", "running");
  const pending = (running ?? []).find((j) => (j.settings as { listenImagesOnly?: boolean } | null)?.listenImagesOnly);
  const info = await listenImagesInfo(supabase, input.storyId);
  if (pending) return { jobId: pending.id, reused: true, info };
  if (!info.hasText) throw new Error("A história ainda não tem texto.");
  if (info.needed <= 0) {
    throw new Error(`Esta história já tem imagens suficientes para o modo ouvir (${info.existing.length} de ${info.target}).`);
  }

  const { data: withBible } = await supabase
    .from("generation_jobs")
    .select("bible")
    .eq("story_id", input.storyId)
    .not("bible", "is", null)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const settings: GenerationSettings = {
    targetMinutes: story.target_minutes ?? 0,
    parts: 0,
    wordsPerPart: 0,
    intensity: info.intensity,
    images: true,
    narration: false,
    ambient: false,
    listenImagesOnly: true,
    textModel: info.textModel || veniceModels.text(),
  };
  const { data: job, error } = await supabase
    .from("generation_jobs")
    .insert({
      story_id: input.storyId,
      created_by: input.userId,
      theme: `Imagens do modo ouvir: ${story.title}`,
      bible: withBible?.bible ?? null,
      settings: {
        ...settings,
        models: { text: settings.textModel, image: veniceModels.image(), intimateImage: veniceModels.intimateImage() },
      } as unknown as NonNullable<Json>,
    })
    .select("id")
    .single();
  if (error) throw error;
  const { error: stepError } = await supabase.from("generation_steps").insert({ job_id: job.id, position: 0, kind: "listen_images" });
  if (stepError) throw stepError;

  // Sem tempo por parágrafo (história antiga): grava a estimativa agora, sem renarrar.
  if (!info.hasListenPlan && info.narrationSeconds) {
    const plan: ListenPlan = { paragraphSeconds: estimateParagraphSeconds(info.paragraphs, info.narrationSeconds), estimated: true, images: [] };
    await supabase.from("story_contents").update({ listen_plan: plan as unknown as Json }).eq("story_id", input.storyId);
  }
  return { jobId: job.id, reused: false, info };
}

/** Elenco (nome, idade e aparência) para as imagens: bíblia da geração; senão, as personagens ligadas à história. */
async function listenCast(supabase: Supabase, bible: Bible | null, storyId: string) {
  if (bible?.characters?.length) {
    return { characters: bible.characters.map((c) => ({ name: c.name, age: c.age, visual: c.visual })), setting: bible.setting ?? "" };
  }
  const { data: links } = await supabase.from("story_characters").select("character_id").eq("story_id", storyId);
  const ids = (links ?? []).map((l) => l.character_id);
  const { data: people } = ids.length ? await supabase.from("characters").select("name, age, visual, kind").in("id", ids) : { data: [] };
  const characters = (people ?? []).filter((c) => c.kind === "individual").map((c) => ({ name: c.name, age: c.age ?? 30, visual: c.visual }));
  const context = await storySoundContext(supabase, storyId);
  return { characters, setting: context.setting || context.synopsis || "" };
}

/** Pedaços de um lote de imagens: concorrência e tempo (a ação do passo tem teto de 300 s). */
const LISTEN_BATCH = 6;
const LISTEN_CONCURRENCY = 3;
const LISTEN_SOFT_BUDGET_MS = 150_000;

type ListenProgress = {
  moments: ListenMoment[];
  minutes: number;
  /** Índice do momento → arquivo já salvo no Storage (retoma sem pagar de novo). */
  generated: Record<string, string>;
  sceneModel: string;
  intimateModel: string;
};

/**
 * Imagens do modo ouvir (1:1), ~1 por minuto da narração (mínimo 3) contando as que já existem. Uma chamada de
 * texto escolhe os momentos (espalhados, crescentes; `intimate` só dentro da cena principal e só na média/
 * intensa — o servidor converte o resto em `scene`); depois cada imagem é gerada em lotes (cena: modelo de cena;
 * íntima: mesmo modelo e MESMAS regras da imagem íntima). Os arquivos vão para o Storage conforme ficam prontos
 * (uma nova tentativa não paga de novo), mas os `story_assets` e o `listen_plan` só são gravados DEPOIS de
 * todas geradas; falhou no meio: as `listen_image` antigas ficam e o custo gasto entra no job. Regerar troca as
 * anteriores.
 */
async function runListenImages(supabase: Supabase, job: Job, bible: Bible | null, settings: GenerationSettings, storyId: string, step: Step): Promise<Executed> {
  let progress = step.result as unknown as ListenProgress | null;
  const media = supabase.storage.from(MEDIA_BUCKET);

  if (!progress?.moments) {
    const info = await listenImagesInfo(supabase, storyId);
    if (!info.hasText) throw new Error("A história ainda não tem texto.");
    if (info.needed <= 0) return { result: { skipped: `Já há imagens suficientes (${info.existing.length} de ${info.target}).` } };
    const { characters, setting } = await listenCast(supabase, bible, storyId);
    const intensity = settings.intensity ?? info.intensity;
    const clip = (t: string) => (t.length > INTIMATE_PARAGRAPH_CLIP ? t.slice(0, INTIMATE_PARAGRAPH_CLIP) + "…" : t);
    const { content: answer, costUsd } = await chat(
      listenMomentsPrompt({
        paragraphs: info.paragraphs.map(clip),
        characters,
        setting,
        intensity,
        targets: info.slots,
        scene: info.scene,
        existing: info.existing,
        sampleParagraphs: info.sampleParagraphs,
      }),
      { jsonSchema: listenMomentsSchema, maxTokens: 800 + 170 * info.needed, temperature: 0.5, model: settings.textModel, disableThinking: true },
    );
    let moments: ListenMoment[];
    try {
      moments = normalizeListenMoments(parseJsonLoose(answer), {
        count: info.needed,
        total: info.paragraphs.length,
        existing: info.existing,
        intensity,
        scene: info.scene,
        sampleParagraphs: info.sampleParagraphs,
        weights: info.paragraphs.map((p) => p.length + 1),
      });
    } catch (e) {
      throw new SpentError(e instanceof Error ? e.message : "Resposta da IA inválida.", costUsd);
    }
    progress = { moments, minutes: info.minutes, generated: {}, sceneModel: veniceModels.image(), intimateModel: veniceModels.intimateImage() };
    return { partial: true, result: progress, costUsd };
  }

  const { characters, setting } = await listenCast(supabase, bible, storyId);
  const sceneRow = await latestIntimateScene(supabase, storyId);
  const people = characters.filter((c) => !sceneRow?.participants?.length || sceneRow.participants.includes(c.name));
  const subjects = (people.length ? people : characters).map((c) => ({ name: c.name, age: c.age, visual: c.visual }));
  const generated = { ...progress.generated };
  const pending = progress.moments.map((_, i) => i).filter((i) => !generated[String(i)]);
  let billedScene = 0;
  let billedIntimate = 0;
  let failure: Error | null = null;

  if (pending.length) {
    const queue = pending.slice(0, LISTEN_BATCH);
    const deadline = Date.now() + LISTEN_SOFT_BUDGET_MS;
    const worker = async () => {
      for (let i = queue.shift(); i !== undefined; i = queue.shift()) {
        if (failure || Date.now() > deadline) return;
        const moment = progress!.moments[i];
        const intimate = moment.kind === "intimate";
        const model = intimate ? progress!.intimateModel : progress!.sceneModel;
        const prompt = intimate
          ? buildIntimatePrompt({ scene: moment.prompt, setting, subjects, format: "square" })
          : sceneImagePrompt(
              `${sanitizeIntimateScene(moment.prompt)}${moment.converted ? ", both fully clothed, tender and romantic, no nudity" : ""}`,
              { characters, setting },
              "square",
            );
        try {
          // Imagem borrada (x-venice-is-blurred): uma nova tentativa sozinha; borrada de novo, falha.
          const result = await generateImagesDetailed(
            prompt,
            intimate
              ? { variants: 1, aspect: "1:1", model, safeMode: false, rejectBlurred: true, negative: INTIMATE_NEGATIVE_PROMPT }
              : { variants: 1, aspect: "1:1", model, rejectBlurred: true },
          );
          if (intimate) billedIntimate += result.billed;
          else billedScene += result.billed;
          const [image] = result.images;
          if (!image) throw new Error(`A imagem ${i + 1} do modo ouvir não veio da Venice.`);
          const path = `${storyId}/ouvir-${randomUUID()}.webp`;
          const { error } = await media.upload(path, Buffer.from(image.base64, "base64"), { contentType: image.mime });
          if (error) throw new Error(`Falha ao salvar a imagem ${i + 1} do modo ouvir.`);
          generated[String(i)] = path;
        } catch (e) {
          if (e instanceof VeniceBlurredError) {
            if (intimate) billedIntimate += e.billed;
            else billedScene += e.billed;
            failure = new Error(`A imagem ${i + 1} do modo ouvir veio borrada pela Venice duas vezes (modelo ${model}). Tente de novo ou troque o modelo.`);
          } else failure = e instanceof Error ? e : new Error("Erro inesperado.");
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(LISTEN_CONCURRENCY, queue.length) }, worker));
  }

  const costUsd = imageCostUsd(progress.sceneModel, billedScene) + imageCostUsd(progress.intimateModel, billedIntimate);
  const next: ListenProgress = { ...progress, generated };
  if (failure) throw new SpentError((failure as Error).message, costUsd, next);
  if (progress.moments.some((_, i) => !generated[String(i)])) return { partial: true, result: next, costUsd };

  // Todas geradas: só agora registra os assets e o plano, e troca as imagens anteriores do modo ouvir.
  const paths = progress.moments.map((_, i) => generated[String(i)]);
  const cleanupNew = async () => {
    await media.remove(paths);
  };
  const { data: olds } = await supabase.from("story_assets").select("id, path").eq("story_id", storyId).eq("kind", "listen_image");
  const { data: rows, error: insertError } = await supabase
    .from("story_assets")
    .insert(paths.map((path) => ({ story_id: storyId, kind: "listen_image" as const, path, caption: null })))
    .select("id, path");
  if (insertError || !rows) {
    await cleanupNew();
    throw new SpentError("Falha ao registrar as imagens do modo ouvir.", costUsd, { ...next, generated: {} });
  }
  const idByPath = new Map(rows.map((r) => [r.path, r.id]));
  const { data: content } = await supabase.from("story_contents").select("body, listen_plan").eq("story_id", storyId).maybeSingle();
  const paragraphs = storyParagraphs(content?.body ?? "");
  const previous = parseListenPlan(content?.listen_plan);
  let paragraphSeconds = previous?.paragraphSeconds ?? null;
  let estimated = previous?.estimated ?? false;
  if (!paragraphSeconds || paragraphSeconds.length !== paragraphs.length) {
    const { data: story } = await supabase.from("stories").select("narration_path, narration_seconds").eq("id", storyId).maybeSingle();
    paragraphSeconds = story?.narration_path && story.narration_seconds ? estimateParagraphSeconds(paragraphs, story.narration_seconds) : null;
    estimated = paragraphSeconds !== null;
  }
  const plan: ListenPlan = {
    paragraphSeconds,
    estimated,
    images: progress.moments
      .map((m, i) => ({ assetId: idByPath.get(paths[i])!, paragraph: m.paragraph, intimate: m.kind === "intimate" }))
      .sort((a, b) => a.paragraph - b.paragraph),
  };
  const { error: planError } = await supabase.from("story_contents").update({ listen_plan: plan as unknown as Json }).eq("story_id", storyId);
  if (planError) {
    await supabase.from("story_assets").delete().in("id", rows.map((r) => r.id));
    await cleanupNew();
    throw new SpentError("Falha ao gravar o plano do modo ouvir.", costUsd, { ...next, generated: {} });
  }
  if (olds?.length) {
    await supabase.from("story_assets").delete().in("id", olds.map((o) => o.id));
    await media.remove(olds.map((o) => o.path));
  }
  return {
    result: {
      images: plan.images,
      count: plan.images.length,
      intimate: plan.images.filter((i) => i.intimate).length,
      converted: progress.moments.filter((m) => m.converted).length,
      minutes: progress.minutes,
      sceneModel: progress.sceneModel,
      intimateModel: progress.intimateModel,
    },
    costUsd,
  };
}

async function runAmbient(supabase: Supabase, job: Job, storyId: string, step: Step): Promise<Executed> {
  const settings = job.settings as unknown as GenerationSettings;
  if (!step.external_id) {
    // Só ambiente (generateAmbient): prompt montado na criação do job. Geração completa: da parte 1.
    const prompt = settings.ambientPrompt || buildAmbientPrompt({ partPrompt: (await partResults(supabase, job.id)).get(1)?.ambient_prompt });
    const queueId = await queueAudio(prompt, veniceModels.sfxSeconds());
    await supabase
      .from("generation_steps")
      .update({ status: "waiting", external_id: queueId, result: { prompt, seconds: veniceModels.sfxSeconds() } })
      .eq("id", step.id);
    return "waiting";
  }

  const audio = await retrieveAudio(step.external_id);
  if (!audio) return "waiting";

  const ext = audio.mime.includes("wav") ? "wav" : audio.mime.includes("ogg") ? "ogg" : "mp3";
  const path = `${storyId}/ambiente-${randomUUID().slice(0, 8)}.${ext}`;
  const media = supabase.storage.from(MEDIA_BUCKET);
  const { error } = await media.upload(path, audio.data, { contentType: audio.mime });
  if (error) throw new Error("Falha ao salvar o som ambiente.");
  // Um som ambiente por história: registra o novo e só então apaga o anterior (se o registro falhar, o
  // antigo continua tocando).
  const { data: olds } = await supabase.from("story_assets").select("id, path").eq("story_id", storyId).eq("kind", "ambient");
  const { error: insertError } = await supabase.from("story_assets").insert({ story_id: storyId, kind: "ambient", path, caption: "Som ambiente" });
  if (insertError) {
    await media.remove([path]);
    throw new Error("Falha ao registrar o som ambiente.");
  }
  if (olds?.length) {
    await supabase.from("story_assets").delete().in("id", olds.map((o) => o.id));
    await media.remove(olds.map((o) => o.path));
  }
  await completeAudio(step.external_id);
  const queued = (step.result ?? {}) as { prompt?: string; seconds?: number };
  const seconds = queued.seconds ?? veniceModels.sfxSeconds();
  return { result: { path, prompt: queued.prompt ?? null, seconds }, costUsd: ambientCostUsd(seconds) };
}

/** Tipo do arquivo devolvido pela fila → extensão e content-type aceitos pelo bucket story-media. */
function audioFile(mime: string, fallback: { ext: string; contentType: string }) {
  const m = mime.toLowerCase();
  if (/mp4|m4a|aac/.test(m)) return { ext: "m4a", contentType: "audio/mp4" };
  if (/wav/.test(m)) return { ext: "wav", contentType: "audio/wav" };
  if (/ogg/.test(m)) return { ext: "ogg", contentType: "audio/ogg" };
  if (/mpeg|mp3/.test(m)) return { ext: "mp3", contentType: "audio/mpeg" };
  if (/flac/.test(m)) throw new Error("O modelo de música devolveu FLAC, que o player não usa. Troque VENICE_MUSIC_MODEL.");
  return fallback;
}

/**
 * Marcação da cena para a música: a da narração atual se já existe e é da mesma cena (exata, gravada pela
 * narração); senão, estimada pela proporção do texto sobre a narração gravada (sem renarrar); sem narração,
 * só os parágrafos.
 */
async function mainSceneForMusic(supabase: Supabase, storyId: string, paragraphs: string[], scene: { start: number; end: number }, current: MainScene | null): Promise<MainScene> {
  const { data: story } = await supabase.from("stories").select("narration_path, narration_seconds").eq("id", storyId).single();
  const anchors = { startAnchor: anchorOf(paragraphs[scene.start]), endAnchor: anchorOf(paragraphs[scene.end]) };
  if (
    current &&
    current.startSeconds !== null &&
    current.narrationPath === story?.narration_path &&
    current.startParagraph === scene.start &&
    current.endParagraph === scene.end
  ) {
    return current;
  }
  const estimate = story?.narration_path && story.narration_seconds ? estimateSceneSeconds(paragraphs, scene, story.narration_seconds) : null;
  return {
    startParagraph: scene.start,
    endParagraph: scene.end,
    ...anchors,
    startSeconds: estimate?.startSeconds ?? null,
    endSeconds: estimate?.endSeconds ?? null,
    narrationPath: estimate ? (story?.narration_path ?? null) : null,
    estimated: Boolean(estimate),
  };
}

/**
 * Música de fundo da cena íntima (instrumental suave, lib/ai/music.ts) na fila de áudio da Venice. Só em
 * história com cena íntima (sem cena: conclui sem gerar). Grava a marcação da cena (story_contents.main_scene)
 * e um story_asset `music` (mesmo acesso das outras mídias: só acesso completo). Uma música por história: a
 * anterior só sai quando a nova está registrada.
 */
async function runMusic(supabase: Supabase, job: Job, storyId: string, step: Step): Promise<Executed> {
  const settings = job.settings as unknown as GenerationSettings;
  if (!step.external_id) {
    const { data: content } = await supabase.from("story_contents").select("body, main_scene").eq("story_id", storyId).maybeSingle();
    const paragraphs = storyParagraphs(content?.body ?? "");
    const scene = locateScene(await latestIntimateScene(supabase, storyId), paragraphs);
    if (!scene) return { result: { skipped: "A história não tem cena íntima: nenhuma música gerada." } };
    const cue = await mainSceneForMusic(supabase, storyId, paragraphs, scene, (content?.main_scene ?? null) as unknown as MainScene | null);
    await saveMainScene(supabase, storyId, cue);

    const model = veniceModels.music();
    const spec = musicSpec(model);
    const context = await storySoundContext(supabase, storyId);
    const prompt = buildMusicPrompt({ intensity: settings.intensity, place: context.partPrompt || context.setting, limit: spec.promptLimit });
    const sceneLength = cue.startSeconds !== null && cue.endSeconds !== null ? cue.endSeconds - cue.startSeconds : null;
    const seconds = musicSeconds(model, veniceModels.musicSeconds(), sceneLength);
    const queueId = await queueMusic(prompt, { model, seconds });
    await supabase
      .from("generation_steps")
      .update({ status: "waiting", external_id: queueId, result: { prompt, seconds, model, scene: cue } as unknown as Json })
      .eq("id", step.id);
    return "waiting";
  }

  const queued = (step.result ?? {}) as { prompt?: string; seconds?: number; model?: string; scene?: MainScene };
  const model = queued.model ?? veniceModels.music();
  const audio = await retrieveAudio(step.external_id, model);
  if (!audio) return "waiting";

  const file = audioFile(audio.mime, musicSpec(model).file);
  const path = `${storyId}/musica-${randomUUID().slice(0, 8)}.${file.ext}`;
  const media = supabase.storage.from(MEDIA_BUCKET);
  const { error } = await media.upload(path, audio.data, { contentType: file.contentType });
  if (error) throw new Error("Falha ao salvar a música da cena.");
  const { data: olds } = await supabase.from("story_assets").select("id, path").eq("story_id", storyId).eq("kind", "music");
  const { error: insertError } = await supabase.from("story_assets").insert({ story_id: storyId, kind: "music", path, caption: "Música da cena" });
  if (insertError) {
    await media.remove([path]);
    throw new Error("Falha ao registrar a música da cena.");
  }
  if (olds?.length) {
    await supabase.from("story_assets").delete().in("id", olds.map((o) => o.id));
    await media.remove(olds.map((o) => o.path));
  }
  await completeAudio(step.external_id, model);
  const seconds = queued.seconds ?? veniceModels.musicSeconds();
  return { result: { path, prompt: queued.prompt ?? null, seconds, model, scene: queued.scene ?? null }, costUsd: musicCostUsd(seconds, model) };
}
