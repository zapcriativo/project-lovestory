import "server-only";
import { randomUUID } from "node:crypto";
import { createClient } from "@/lib/supabase/server";
import type { Database, Json } from "@/lib/database.types";
import {
  chat,
  completeAudio,
  generateImages,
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
import { buildIntimatePrompt, INTIMATE_NEGATIVE_PROMPT } from "@/lib/venice/intimate-prompt";
import {
  allowedSounds,
  applyIntimateEffects,
  imageCount,
  intimateImageParagraphs,
  locateParagraph,
  maxEffects,
  normalizeIntimateAnalysis,
  noScene,
  sceneMoments,
  type IntimateScene,
} from "@/lib/ai/intimate";
import { storeCharacterAvatar } from "@/lib/ai/avatar";
import { concatMp3, mp3DurationSeconds } from "@/lib/mp3";
import { storyIdsByCharacter } from "@/lib/character-stories";
import {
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
import { buildNarrationPlan, PAUSE_SCALE, pauseStyleFor, planCharacters, type TtsRequest } from "@/lib/ai/narration";
import { ensureStoryVoices } from "@/lib/ai/voice-cast";
import { ambientCostUsd, hasIntimateMedia, imageCostUsd, ttsRequestsCostUsd } from "@/lib/ai/estimate";
import { buildAmbientPrompt } from "@/lib/ai/ambient";
import { sceneImageFraction, sceneImagePart } from "@/lib/ai/length";
import { MAX_CAST_STORIES, nextFreeSlug, reconcileCast, slugify, type CastCharacter } from "@/lib/ai/cast";
import {
  bibleSchema,
  biblePrompt,
  intimateScenePrompt,
  intimateSceneSchema,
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
        },
      },
    })
    .select("id")
    .single();
  if (jobError) throw jobError;

  // Ordem: bíblia → avatares (com imagens) → capa → partes do texto → imagem de cena → cena íntima (todas as
  // intensidades: análise; com imagens, as imagens íntimas — 1 na leve/média, 2 na intensa) → narração (com
  // os efeitos da cena íntima) → ambiente.
  const steps: { kind: Step["kind"]; part_number: number | null }[] = [{ kind: "bible", part_number: null }];
  if (settings.images) steps.push({ kind: "avatars", part_number: null });
  steps.push({ kind: "cover", part_number: null });
  for (let n = 1; n <= settings.parts; n++) steps.push({ kind: "part_text", part_number: n });
  if (settings.images) steps.push({ kind: "scene_image", part_number: null });
  if (hasIntimateMedia(settings.intensity) && (settings.images || settings.narration)) {
    steps.push({ kind: "intimate_scene", part_number: null });
    if (settings.images) steps.push({ kind: "intimate_image", part_number: null });
  }
  if (settings.narration) steps.push({ kind: "narration", part_number: null });
  if (settings.ambient) steps.push({ kind: "ambient", part_number: null });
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
  return buildAmbientPrompt({ partPrompt, setting, synopsis: story?.synopsis });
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
    case "narration":
      return runNarrationStep(supabase, settings, storyId, step);
    case "ambient":
      return runAmbient(supabase, job, storyId, step);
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
  const tagIds = (tags ?? [])
    .filter((t) => (t.kind === "intensity" ? t.slug === settings.intensity : bible.tags?.includes(t.slug)))
    .map((t) => t.id);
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

/**
 * Efeitos da cena íntima para a narração: o passo intimate_scene mais recente da história (de qualquer
 * geração). Os parágrafos são achados de novo pelo começo do texto (o admin pode ter editado). Só com
 * modelo xAI (as tags [sigh]/[moan]… são dele) e só os sons da intensidade.
 */
async function intimateEffectsFor(supabase: Supabase, storyId: string, paragraphs: string[], intensity: Intensity) {
  const allowed = allowedSounds(intensity);
  if (!allowed.length) return [];
  const { data } = await supabase
    .from("generation_steps")
    .select("result, finished_at, generation_jobs!inner(story_id)")
    .eq("kind", "intimate_scene")
    .eq("status", "done")
    .eq("generation_jobs.story_id", storyId)
    .order("finished_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  const scene = data?.result as unknown as IntimateScene | null;
  if (!scene?.found) return [];
  return (scene.effects ?? [])
    .map((e) => ({ ...e, sound: e.sound === "moan" && !allowed.includes("moan") ? ("sigh" as const) : e.sound }))
    .filter((e) => allowed.includes(e.sound))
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
  /** Efeitos sonoros da cena íntima incluídos no plano (tags do xAI). */
  effects?: number;
  /** Pasta temporária dos pedaços (story-media/<story_id>/tmp-<step_id>). */
  tmp: string;
};

/** Plano da narração da história inteira: uma voz por personagem (modelos com vozes) ou voz única. */
async function planStoryNarration(supabase: Supabase, storyId: string, opts: { intensity?: Intensity; textModel?: string }) {
  const { data: content } = await supabase.from("story_contents").select("body").eq("story_id", storyId).maybeSingle();
  const body = content?.body ?? "";
  const text = plainTextForNarration(body);
  if (!text) throw new Error("A história ainda não tem texto para narrar.");

  const model = veniceModels.tts();
  if (!isMultiVoiceModel(model)) {
    // Modelo de uma voz só: sem marcadores, a voz vem do .env.
    const requests = splitForTts(text, TTS_MAX_CHARS).map((chunk) => ({ voice: veniceModels.ttsVoice(), text: chunk }));
    return { model, requests, llmCost: 0, voices: [veniceModels.ttsVoice()], ambiguousLeft: 0, effects: 0 };
  }
  const cast = await ensureStoryVoices(supabase, storyId, model);
  const people = cast.members.map((m) => ({ name: m.name, gender: m.gender }));
  const segments = segmentForNarration(body, people);
  const llmCost = await resolveAmbiguousSpeakers(segments, people.map((p) => p.name), opts.textModel);
  const voices = new Map(cast.members.map((m) => [m.name, m.voice]));
  const pauses = pauseStyleFor(model);
  // Suspiros/respiração (e gemidos na intensa) da cena íntima, na voz de cada personagem (tags do xAI).
  const effects = pauses === "xai" ? await intimateEffectsFor(supabase, storyId, storyParagraphs(body), opts.intensity ?? "leve") : [];
  const withEffects = applyIntimateEffects(segments, effects, voices);
  const requests = buildNarrationPlan(withEffects, {
    maxChars: TTS_MAX_CHARS,
    narratorVoice: cast.narrator,
    voices,
    pauses,
    pauseScale: PAUSE_SCALE[opts.intensity ?? "media"],
  });
  return {
    model,
    requests,
    llmCost,
    voices: [...new Set(requests.map((r) => r.voice))],
    ambiguousLeft: segments.filter((s) => s.ambiguous && !s.speaker).length,
    effects: withEffects.length - segments.length,
  };
}

const partPath = (tmp: string, index: number) => `${tmp}/${String(index).padStart(5, "0")}.mp3`;
const LIST_PAGE = 1000;

/** Índices dos trechos já salvos na pasta temporária (o que já foi pago não é pedido de novo). */
async function savedPieces(media: ReturnType<Supabase["storage"]["from"]>, tmp: string, total: number): Promise<Set<number>> {
  const saved = new Set<number>();
  for (let offset = 0; ; offset += LIST_PAGE) {
    const { data, error } = await media.list(tmp, { limit: LIST_PAGE, offset, sortBy: { column: "name", order: "asc" } });
    if (error) throw new Error("Não foi possível ler o progresso da narração. Tente de novo.");
    for (const file of data ?? []) {
      const match = /^(\d{5})\.mp3$/.exec(file.name);
      if (match && Number(match[1]) < total) saved.add(Number(match[1]));
    }
    if (!data || data.length < LIST_PAGE) return saved;
  }
}

/**
 * Narração única da história, em lotes: 1ª chamada monta o plano (falantes + vozes); as seguintes narram
 * os trechos que ainda não estão no Storage (cada um é salvo assim que fica pronto, então uma falha ou
 * nova tentativa não paga de novo o que já foi narrado); a última junta tudo num MP3 só,
 * troca stories.narration_path (o áudio antigo é apagado) e grava a duração.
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
    };
    return { partial: true, result: progress, costUsd: planned.llmCost };
  }

  const media = supabase.storage.from(MEDIA_BUCKET);
  const tmp = progress.tmp;
  const saved = await savedPieces(media, tmp, progress.plan.length);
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
        speak: (r, timeoutMs) => speechWithRateLimit(r.text, { voice: r.voice, model, timeoutMs }),
        save: async (index, audio) => {
          const { error } = await media.upload(partPath(tmp, index), audio, { contentType: "audio/mpeg", upsert: true });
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

  const paths = progress.plan.map((_, i) => partPath(tmp, i));
  const pieces = await mapLimited(paths, 6, async (p) => {
    const { data, error } = await media.download(p);
    if (error || !data) throw new Error("Falha ao juntar a narração (pedaço ausente). Tente de novo.");
    return new Uint8Array(await data.arrayBuffer());
  });
  const audio = concatMp3(pieces);
  const path = `${storyId}/narracao-${randomUUID().slice(0, 8)}.mp3`;
  const { error } = await media.upload(path, audio, { contentType: "audio/mpeg" });
  if (error) throw new Error("Falha ao salvar a narração.");
  const seconds = Math.round(mp3DurationSeconds(audio));

  const { data: old } = await supabase.from("stories").select("narration_path").eq("id", storyId).single();
  const { error: updateError } = await supabase.from("stories").update({ narration_path: path, narration_seconds: seconds }).eq("id", storyId);
  if (updateError) throw new Error("Falha ao registrar a narração.");
  await media.remove([...(old?.narration_path ? [old.narration_path] : []), ...paths]);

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
      /** Custo do TTS da narração inteira (já somado ao job lote a lote). */
      ttsCostUsd: ttsRequestsCostUsd(progress.plan, progress.model),
    },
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
