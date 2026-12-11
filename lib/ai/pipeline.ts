import "server-only";
import { publicErrorMessage } from "@/lib/safe-error";
import { mergeStoryTagIds } from "@/lib/ai/tags";
import { randomUUID } from "node:crypto";
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, sql, type InferSelectModel } from "drizzle-orm";
import { pgErrorCode, pgErrorMessage, viewerDb, type DbRunner, type Tx } from "@/lib/db/client";
import {
  character_members,
  characters,
  generation_jobs,
  generation_steps,
  stories,
  story_assets,
  story_categories,
  story_characters,
  story_contents,
  story_tags,
  story_text_backups,
  story_translation_contents,
  story_translations,
  languages as languagesTable,
  tags,
} from "@/lib/db/schema";
import { storage, type StorageBucket } from "@/lib/storage";
import {
  chat,
  completeAudio,
  queueMusic,
  parseJsonLoose,
  queueAudio,
  retrieveAudio,
  VeniceAudioFailedError,
  speechWithRateLimit,
  isMultiVoiceModel,
  TTS_MAX_CHARS,
  veniceModels,
  VeniceBlurredError,
  VeniceError,
} from "@/lib/venice/client";
import { narratePending, narrationErrorMessage, RateGate, ttsConcurrency } from "@/lib/ai/tts-batch";
import { buildCoverPrompt, coverNegativePrompt } from "@/lib/venice/cover-prompt";
import { cleanMoodLight, cleanPalette, compositionFor } from "@/lib/ai/art-direction";
import { fallbackCoverConcept, normalizeCoverStyle, resolveCoverStyle, type CoverStyle, type CoverStyleChoice } from "@/lib/ai/cover-style";
import { buildPortraitPrompt } from "@/lib/venice/portrait-prompt";
import { sanitizeIntimateField, sanitizeIntimateScene } from "@/lib/venice/intimate-prompt";
import { isMenage, MENAGE_PEOPLE, MENAGE_TAG } from "@/lib/ai/menage";
import { generateIntimateImage, IntimateImageError, INTIMATE_EDIT_MAX_IMAGES, qwenAgeAllowed } from "@/lib/ai/intimate-image";
import { generateSceneImage, SceneImageError } from "@/lib/ai/scene-image";
import {
  anchorOf,
  applyIntimateEffects,
  imageCount,
  imagesPerAct,
  intimateImageParagraphs,
  locateParagraph,
  maxEffects,
  normalizeIntimateAnalysis,
  normalizeSound,
  resolveMainScene,
  noScene,
  choosePoses,
  poseDescription,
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
  listenInventory,
  listenSlots,
  listenTotalsText,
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
  countWords,
  insertAssetAfterParagraph,
  insertAssetMarker,
  paragraphBeforeAsset,
  plainTextForNarration,
  sampleParagraphCount,
  storyParagraphs,
  segmentForNarration,
  segmentTranslationByParagraph,
  checkTranslationAlignment,
  translatableParagraphs,
  rebuildTranslatedBody,
  chunkParagraphRanges,
  splitForTts,
  type NarrationSegment,
} from "@/lib/story-text";
import { languageProfile } from "@/lib/ai/languages";
import { translateFields, translateParagraphChunk, TranslationMismatchError, TRANSLATE_CHUNK_CHARS } from "@/lib/ai/translate";
import { createHash } from "node:crypto";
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
import { ambientCostUsd, hasIntimateMedia, listenImagesCostUsd, regenerateImagesCostUsd, regenerateImageUnitCostUsd, REGENERATE_DESCRIBE_USD, ttsRequestsCostUsd } from "@/lib/ai/estimate";
import { layoutListenImages } from "@/lib/ai/edit-image";
import {
  applyDescribedMoments,
  buildImageRecipes,
  CONVERTED_SCENE_SUFFIX,
  isRegenProgress,
  regenFailureMessage,
  regenShotIndex,
  type ImageRecipe,
  type RegenProgress,
} from "@/lib/ai/image-regen";
import { AMBIENT_MAX_SEGMENTS, AMBIENT_PARAGRAPH_CLIP, buildAmbientPrompt, normalizeAmbientPlan, type AmbientPlan, type AmbientSegment } from "@/lib/ai/ambient";
import { planParts, sceneImageFraction, sceneImagePart } from "@/lib/ai/length";
import { matchAvatarPaths, MAX_CAST_STORIES, nextFreeSlug, reconcileCast, slugify, type CastCharacter } from "@/lib/ai/cast";
import { actForImage, actForPose, defaultActs, MAX_ACTS, normalizeActs, preferredPosesForImages, posesForActs } from "@/lib/ai/acts";
import { drawActReferenceImage, loadActReferencePaths } from "@/lib/ai/act-reference-files";
import { buildSceneLook, cleanLookField } from "@/lib/ai/scene-look";
import { resolveNarrator, resolveSignature } from "@/lib/ai/pov";
import { applyRenamesToBible, countNamesInUse, findNameConflicts, nameFixPrompt, nameFixSchema, namesInUseBlock, parseNameFix, signatureConflicts, type Rename } from "@/lib/ai/names";
import { fallbackBriefing, regenContext, resolveRegenCast, textRegenWarnings } from "@/lib/ai/regen-text";
import {
  ambientPlanPrompt,
  ambientPlanSchema,
  bibleSchema,
  biblePrompt,
  settingsLanguage,
  intimateScenePrompt,
  intimateSceneSchema,
  listenMomentsPrompt,
  listenMomentsSchema,
  isFirstPerson,
  partPrompt,
  partSchema,
  sceneImagePrompt,
  speakerPrompt,
  speakerSchema,
  type Bible,
  coverKindFor,
  type Intensity,
  type PartDraft,
  type GenerationSettings,
} from "@/lib/ai/prompts";
import { isPeriodEra, normalizeEra, parseAudienceMinAge, settingWithEra, type Era } from "@/lib/eras";

// Pipeline de geração de uma história completa: primeiro o texto — bíblia (roteiro em partes) → texto em partes
// internas (juntas num texto único a cada passo) → análise da cena íntima —, depois as imagens — avatares das
// personagens novas → capa → imagem de cena → imagens íntimas → imagens do modo ouvir — e o áudio — narração única
// com várias vozes → análise do ambiente → som ambiente por trecho → música da cena (ordem em generationStepKinds). Cada passo é curto e idempotente o bastante para ser chamado de novo. Quem dirige é
// a página do admin (um passo por chamada), o que funciona em hospedagem serverless sem fila própria.
// Fechou a aba? Ao voltar, continua. Passos longos (narração) avançam em lotes e se retomam sozinhos.

type Step = InferSelectModel<typeof generation_steps>;
type Job = InferSelectModel<typeof generation_jobs>;

export type StepOutcome = { state: "advanced" | "waiting" | "done" | "failed" | "stopped"; message?: string };

const MEDIA_BUCKET = "story-media";

/**
 * Passos de uma geração completa, em ordem (decisão de produto, dez/2026): primeiro TODO o texto, depois imagens e
 * áudio.
 *   texto: bíblia (título, sinopse, personagens, roteiro) → partes do texto → cena íntima (análise do texto pronto;
 *          todas as intensidades, com imagens, narração ou ambiente);
 *   imagens: avatares das personagens novas → capa → imagem de cena → imagens íntimas (1 na leve; 1 por ato na
 *          média/intensa; usam os avatares como base no Qwen) → imagens do modo ouvir (com imagens e narração);
 *   áudio: narração (sons de prazer da cena íntima, marcação da cena e tempo de cada parágrafo) → análise do ambiente (trechos
 *          por lugar) → ambiente (uma faixa por trecho) → música da cena (com ambiente; só se a análise achar a cena).
 * Dependências: tudo depende da bíblia; a capa usa a bíblia; a imagem de cena usa as partes; as íntimas usam a análise,
 * a imagem de cena (para ficar longe dela) e os avatares; o modo ouvir usa o texto com os marcadores das imagens
 * anteriores; a narração vem depois das imagens do modo ouvir (grava o tempo exato de cada parágrafo no listen_plan).
 * Gerações antigas guardam a ordem delas em generation_steps.position e continuam funcionando.
 */
export function generationStepKinds(
  settings: Pick<GenerationSettings, "images" | "narration" | "ambient" | "parts" | "intensity"> & Partial<Pick<GenerationSettings, "translateTo" | "translateNarration">>,
): { kind: Step["kind"]; part_number: number | null; language?: string }[] {
  const intimate = hasIntimateMedia(settings.intensity);
  const steps: { kind: Step["kind"]; part_number: number | null; language?: string }[] = [{ kind: "bible", part_number: null }];
  for (let n = 1; n <= settings.parts; n++) steps.push({ kind: "part_text", part_number: n });
  if (intimate && (settings.images || settings.narration || settings.ambient)) steps.push({ kind: "intimate_scene", part_number: null });
  if (settings.images) {
    steps.push({ kind: "avatars", part_number: null });
    steps.push({ kind: "cover", part_number: null });
    steps.push({ kind: "scene_image", part_number: null });
    if (intimate) steps.push({ kind: "intimate_image", part_number: null });
  } else {
    steps.push({ kind: "cover", part_number: null });
  }
  // Imagens do modo ouvir (~1 por minuto, 1:1): só com imagens E narração (sem áudio não há modo ouvir).
  if (settings.images && settings.narration) steps.push({ kind: "listen_images", part_number: null });
  if (settings.narration) steps.push({ kind: "narration", part_number: null });
  if (settings.ambient) steps.push({ kind: "ambient_plan", part_number: null });
  if (settings.ambient) steps.push({ kind: "ambient", part_number: null });
  if (settings.ambient && intimate) steps.push({ kind: "music", part_number: null });
  // Idiomas extras (depois de TUDO do original, que as traduções usam como fonte): o texto e os metadados de cada idioma e,
  // por fim, a narração de cada um (a narração de tradução precisa do texto traduzido e das vozes do elenco).
  steps.push(...translationStepKinds(settings.translateTo ?? [], { text: true, narration: settings.translateNarration ?? settings.narration }));
  return steps;
}

/** Passos de tradução: translate_text + translate_meta por idioma e, se `narration`, a narração de cada idioma ao final. */
export function translationStepKinds(languages: readonly string[], o: { text: boolean; narration: boolean }): { kind: Step["kind"]; part_number: number | null; language: string }[] {
  const list = [...new Set(languages)];
  return [
    ...(o.text ? list.flatMap((language) => [{ kind: "translate_text" as const, part_number: null, language }, { kind: "translate_meta" as const, part_number: null, language }]) : []),
    ...(o.narration ? list.map((language) => ({ kind: "narration" as const, part_number: null, language })) : []),
  ];
}

/**
 * Ponto de vista, época e público-alvo da história (colunas de `stories`), para os jobs derivados (renarrar, traduzir,
 * ambiente, música, mais imagens, gerar novo texto) não os perderem. 3ª pessoa/história/contemporânea/todos os adultos:
 * nada a acrescentar (os settings ficam como sempre foram).
 */
async function storyPovSettings(tx: Tx, storyId: string): Promise<Pick<GenerationSettings, "pointOfView" | "format" | "narratorId" | "era" | "audienceMinAge" | "tagSlugs">> {
  const [row] = await tx
    .select({ point_of_view: stories.point_of_view, format: stories.format, narrator_character_id: stories.narrator_character_id, era: stories.era, audience_min_age: stories.audience_min_age })
    .from(stories)
    .where(eq(stories.id, storyId))
    .limit(1);
  if (!row) return {};
  const period = isPeriodEra(row.era) ? { era: row.era } : {};
  const audience = parseAudienceMinAge(row.audience_min_age);
  // Ménage: a tag da história volta aos settings dos jobs derivados (texto novo, análise da cena, imagens).
  const [menageTag] = await tx
    .select({ slug: tags.slug })
    .from(story_tags)
    .innerJoin(tags, eq(tags.id, story_tags.tag_id))
    .where(and(eq(story_tags.story_id, storyId), eq(tags.slug, MENAGE_TAG)))
    .limit(1);
  const eraSettings = { ...period, ...(audience ? { audienceMinAge: audience } : {}), ...(menageTag ? { tagSlugs: [MENAGE_TAG] } : {}) };
  if (row.point_of_view !== "first" && row.format !== "anonymous") return eraSettings;
  return {
    ...eraSettings,
    pointOfView: "first",
    ...(row.format === "anonymous" ? { format: "anonymous" as const } : {}),
    ...(row.narrator_character_id ? { narratorId: row.narrator_character_id } : {}),
  };
}

/** Época da história gravada no banco (padrão "contemporary"): para os prompts de imagem dos passos. */
async function storyEra(tx: Tx, storyId: string): Promise<Era> {
  const [row] = await tx.select({ era: stories.era }).from(stories).where(eq(stories.id, storyId)).limit(1);
  return normalizeEra(row?.era);
}

/** Nome de quem narra em 1ª pessoa (a personagem gravada na história; senão a da bíblia), ou undefined em 3ª pessoa. */
async function narratorNameOf(db: DbRunner, storyId: string, settings: Pick<GenerationSettings, "pointOfView" | "format">, bible?: Pick<Bible, "narrator"> | null): Promise<string | undefined> {
  if (!isFirstPerson(settings)) return undefined;
  const [row] = await db((tx) =>
    tx.select({ name: characters.name }).from(stories).innerJoin(characters, eq(characters.id, stories.narrator_character_id)).where(eq(stories.id, storyId)).limit(1),
  );
  return row?.name || bible?.narrator?.trim() || undefined;
}

export async function createGenerationJob(input: { theme: string; context: string; settings: GenerationSettings; userId: string }) {
  const settings0 = input.settings;
  const db = viewerDb(input.userId);
  // Geração completa (não só de mídia): os atos/posições da cena íntima entram no job. Sem escolha: padrão sorteado
  // (4 atos, o 1º sempre sexo oral); a lista fica gravada para a retomada e a página do job mostrarem os mesmos atos.
  const fullGeneration = !settings0.narrationOnly && !settings0.ambientOnly && !settings0.musicOnly && !settings0.listenImagesOnly;
  const settings1: GenerationSettings = fullGeneration ? { ...settings0, acts: settings0.acts?.length ? normalizeActs(settings0.acts, undefined, { menage: isMenage(settings0) }) : defaultActs(undefined, { menage: isMenage(settings0) }) } : settings0;
  // Conto anônimo é sempre em 1ª pessoa; "quem narra" só vale em 1ª pessoa.
  const first = settings1.format === "anonymous" || settings1.pointOfView === "first";
  const { narratorId: narratorId0, era: era0, audienceMinAge: audience0, ...settingsRest } = settings1;
  const audience = parseAudienceMinAge(audience0);
  const settings: GenerationSettings = {
    ...settingsRest,
    // Época e público-alvo só entram nos settings quando fogem do padrão (jobs de sempre não mudam).
    ...(isPeriodEra(era0) ? { era: era0 } : {}),
    ...(audience ? { audienceMinAge: audience } : {}),
    pointOfView: first ? "first" : "third",
    format: settings1.format === "anonymous" ? "anonymous" : "story",
    ...(first && narratorId0 ? { narratorId: narratorId0 } : {}),
  };

  const steps = generationStepKinds(settings);

  // História, geração e passos na mesma transação: falhou em qualquer um, nada fica pela metade.
  return db(async (tx) => {
    const [story] = await tx
      .insert(stories)
      .values({
        slug: `rascunho-${randomUUID().slice(0, 8)}`,
        title: "Gerando história…",
        status: "draft",
        target_minutes: settings.targetMinutes,
        original_language: settings.language || "pt-BR",
        point_of_view: settings.pointOfView ?? "third",
        format: settings.format ?? "story",
        narrator_character_id: settings.narratorId ?? null,
        era: normalizeEra(settings.era),
        audience_min_age: parseAudienceMinAge(settings.audienceMinAge),
      })
      .returning({ id: stories.id });

    // Estilo da capa: "auto" (padrão) vira sensual/romântica de forma determinística pelo id da história (~35% sensual em
    // média/intensa, nunca em leve); escolha explícita prevalece. O valor concreto vai à bíblia (settings) e a stories.cover_style.
    if (fullGeneration) {
      const coverStyle = resolveCoverStyle(settings.coverStyle, story.id, settings.intensity);
      settings.coverStyle = coverStyle;
      await tx.update(stories).set({ cover_style: coverStyle }).where(eq(stories.id, story.id));
    }

    const [job] = await tx
      .insert(generation_jobs)
      .values({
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
            sceneImage: veniceModels.sceneImage(),
            tts: veniceModels.tts(),
            sfx: veniceModels.sfx(),
            ...(hasIntimateMedia(settings.intensity) && settings.images ? { intimateEdit: veniceModels.intimateEdit(), intimateImage: veniceModels.intimateImage() } : {}),
            ...(hasIntimateMedia(settings.intensity) && settings.ambient ? { music: veniceModels.music() } : {}),
          },
        },
      })
      .returning({ id: generation_jobs.id });

    await tx.insert(generation_steps).values(steps.map((s, i) => ({ ...s, job_id: job.id, position: i })));
    // Categorias (temas) escolhidas no formulário: a história rascunho já nasce ligada a elas.
    const categoryIds = [...new Set(settings.categoryIds ?? [])];
    if (categoryIds.length) await tx.insert(story_categories).values(categoryIds.map((category_id) => ({ story_id: story.id, category_id })));
    return { jobId: job.id, storyId: story.id };
  });
}

/**
 * Narra de novo a história inteira com as vozes atuais (uma geração só com o passo de narração,
 * acompanhada pela mesma página do admin). O áudio antigo é trocado quando o novo fica pronto.
 */
export async function createNarrationJob(input: { storyId: string; userId: string }) {
  const db = viewerDb(input.userId);
  return db(async (tx) => {
    const [story] = await tx.select({ title: stories.title, target_minutes: stories.target_minutes }).from(stories).where(eq(stories.id, input.storyId)).limit(1);
    const [last] = await tx
      .select({ settings: generation_jobs.settings })
      .from(generation_jobs)
      .where(eq(generation_jobs.story_id, input.storyId))
      .orderBy(desc(generation_jobs.created_at))
      .limit(1);
    const tagRows = await tx
      .select({ slug: tags.slug, kind: tags.kind })
      .from(story_tags)
      .innerJoin(tags, eq(tags.id, story_tags.tag_id))
      .where(eq(story_tags.story_id, input.storyId));
    const [content] = await tx.select({ body: story_contents.body }).from(story_contents).where(eq(story_contents.story_id, input.storyId)).limit(1);
    if (!story) throw new Error("História não encontrada.");
    if (!plainTextForNarration(content?.body ?? "")) throw new Error("A história ainda não tem texto para narrar.");

    const previous = (last?.settings ?? {}) as Partial<GenerationSettings>;
    const tagIntensity = tagRows.find((t) => t.kind === "intensity")?.slug;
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
      ...(await storyPovSettings(tx, input.storyId)),
    };

    const [job] = await tx
      .insert(generation_jobs)
      .values({
        story_id: input.storyId,
        created_by: input.userId,
        theme: `Narração: ${story.title}`,
        settings: { ...settings, models: { tts: veniceModels.tts(), text: settings.textModel } },
      })
      .returning({ id: generation_jobs.id });
    await tx.insert(generation_steps).values({ job_id: job.id, position: 0, kind: "narration" });
    return { jobId: job.id };
  });
}

/**
 * Gera (de novo) traduções de uma história existente: uma geração só com os passos de tradução (`translationOnly`),
 * acompanhada pela mesma página do admin. `text`: traduz o corpo e os metadados de cada idioma; `narration`: narra o texto
 * traduzido de cada idioma (exige texto original; com `text: false`, o idioma precisa já ter texto traduzido). O original
 * não muda. Já existe um job de tradução em andamento com os mesmos idiomas: devolve o mesmo. Roda como a admin `userId` (RLS).
 */
export async function createTranslationJob(input: { storyId: string; userId: string; languages: string[]; options: { text: boolean; narration: boolean } }) {
  const db = viewerDb(input.userId);
  const { text, narration } = input.options;
  if (!text && !narration) throw new Error("Escolha o que gerar: texto, narração ou os dois.");
  return db(async (tx) => {
    const [story] = await tx
      .select({ title: stories.title, target_minutes: stories.target_minutes, original_language: stories.original_language })
      .from(stories)
      .where(eq(stories.id, input.storyId))
      .limit(1);
    if (!story) throw new Error("História não encontrada.");
    const languages = [...new Set(input.languages)].filter((l) => l !== story.original_language);
    if (!languages.length) throw new Error("Escolha ao menos um idioma diferente do original.");
    const [content] = await tx.select({ body: story_contents.body }).from(story_contents).where(eq(story_contents.story_id, input.storyId)).limit(1);
    if (!plainTextForNarration(content?.body ?? "")) throw new Error("A história ainda não tem texto para traduzir.");
    if (!text) {
      const ready = await tx
        .select({ language: story_translations.language })
        .from(story_translations)
        .where(and(eq(story_translations.story_id, input.storyId), inArray(story_translations.language, languages), eq(story_translations.text_ready, true)));
      const missing = languages.filter((l) => !ready.some((r) => r.language === l));
      if (missing.length) throw new Error(`Falta o texto traduzido em: ${missing.join(", ")}. Traduza o texto antes de narrar.`);
    }
    const running = await tx
      .select({ id: generation_jobs.id, settings: generation_jobs.settings })
      .from(generation_jobs)
      .where(and(eq(generation_jobs.story_id, input.storyId), eq(generation_jobs.status, "running")));
    const same = running.find((j) => {
      const st = j.settings as { translationOnly?: boolean; translateTo?: string[] } | null;
      return st?.translationOnly && [...(st.translateTo ?? [])].sort().join() === [...languages].sort().join();
    });
    if (same) return { jobId: same.id, reused: true };

    const { intensity, textModel } = await storyIntensity(tx, input.storyId);
    const settings: GenerationSettings = {
      targetMinutes: story.target_minutes ?? 0,
      parts: 0,
      wordsPerPart: 0,
      intensity,
      images: false,
      narration,
      ambient: false,
      textModel: textModel || veniceModels.text(),
      language: story.original_language,
      translateTo: languages,
      translateNarration: narration,
      translationOnly: true,
      ...(await storyPovSettings(tx, input.storyId)),
    };
    const [job] = await tx
      .insert(generation_jobs)
      .values({
        story_id: input.storyId,
        created_by: input.userId,
        theme: `Tradução (${languages.join(", ")}): ${story.title}`,
        settings: { ...settings, models: { text: settings.textModel, ...(narration ? { tts: veniceModels.tts() } : {}) } },
      })
      .returning({ id: generation_jobs.id });
    const steps = translationStepKinds(languages, { text, narration });
    await tx.insert(generation_steps).values(steps.map((s, position) => ({ ...s, job_id: job.id, position })));
    return { jobId: job.id, reused: false };
  });
}

/**
 * Prompt do som ambiente de uma história já escrita: `ambient_prompt` da parte 1 da geração mais recente
 * que tenha um; senão o cenário da bíblia; senão a sinopse (buildAmbientPrompt).
 */
export async function ambientPromptForStory(db: DbRunner, storyId: string): Promise<string> {
  return buildAmbientPrompt(await db((tx) => storySoundContext(tx, storyId)));
}

/** De onde sai a cor local do som (ambiente e música): `ambient_prompt` da parte 1, cenário da bíblia, sinopse. */
async function storySoundContext(tx: Tx, storyId: string) {
  const jobs = await tx
    .select({ id: generation_jobs.id, bible: generation_jobs.bible })
    .from(generation_jobs)
    .where(eq(generation_jobs.story_id, storyId))
    .orderBy(desc(generation_jobs.created_at));
  const [story] = await tx.select({ synopsis: stories.synopsis }).from(stories).where(eq(stories.id, storyId)).limit(1);
  const jobIds = jobs.map((j) => j.id);
  const parts = jobIds.length
    ? await tx
        .select({ job_id: generation_steps.job_id, result: generation_steps.result })
        .from(generation_steps)
        .where(
          and(inArray(generation_steps.job_id, jobIds), eq(generation_steps.kind, "part_text"), eq(generation_steps.part_number, 1), eq(generation_steps.status, "done")),
        )
    : [];
  const partPrompt = jobIds
    .map((id) => parts.find((p) => p.job_id === id))
    .map((p) => (p?.result as { ambient_prompt?: string } | null)?.ambient_prompt?.trim())
    .find(Boolean);
  const setting = jobs.map((j) => (j.bible as { setting?: string } | null)?.setting?.trim()).find(Boolean);
  return { partPrompt, setting, synopsis: story?.synopsis };
}

/** Intensidade da história: a da geração mais recente; senão a tag; senão média. */
async function storyIntensity(tx: Tx, storyId: string): Promise<{ intensity: Intensity; textModel?: string }> {
  const [last] = await tx
    .select({ settings: generation_jobs.settings })
    .from(generation_jobs)
    .where(eq(generation_jobs.story_id, storyId))
    .orderBy(desc(generation_jobs.created_at))
    .limit(1);
  const tagRows = await tx
    .select({ slug: tags.slug, kind: tags.kind })
    .from(story_tags)
    .innerJoin(tags, eq(tags.id, story_tags.tag_id))
    .where(eq(story_tags.story_id, storyId));
  const previous = (last?.settings ?? {}) as Partial<GenerationSettings>;
  const tag = tagRows.find((t) => t.kind === "intensity")?.slug;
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
export async function createMusicJob(input: { storyId: string; userId: string }) {
  const db = viewerDb(input.userId);
  return db(async (tx) => {
    const [story] = await tx.select({ title: stories.title, target_minutes: stories.target_minutes }).from(stories).where(eq(stories.id, input.storyId)).limit(1);
    if (!story) throw new Error("História não encontrada.");
    const running = await tx
      .select({ id: generation_jobs.id, settings: generation_jobs.settings })
      .from(generation_jobs)
      .where(and(eq(generation_jobs.story_id, input.storyId), eq(generation_jobs.status, "running")));
    const pending = running.find((j) => (j.settings as { musicOnly?: boolean } | null)?.musicOnly);
    if (pending) return { jobId: pending.id, reused: true, analysis: false };

    const analysis = await latestIntimateScene(tx, input.storyId);
    if (analysis && !analysis.found) throw new Error("A análise não achou cena íntima nesta história: não há onde pôr a música.");
    const { intensity, textModel } = await storyIntensity(tx, input.storyId);
    let bible: unknown = null;
    if (!analysis) {
      const [withBible] = await tx
        .select({ bible: generation_jobs.bible })
        .from(generation_jobs)
        .where(and(eq(generation_jobs.story_id, input.storyId), isNotNull(generation_jobs.bible)))
        .orderBy(desc(generation_jobs.created_at))
        .limit(1);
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
      ...(await storyPovSettings(tx, input.storyId)),
    };
    const [job] = await tx
      .insert(generation_jobs)
      .values({
        story_id: input.storyId,
        created_by: input.userId,
        theme: `Música da cena: ${story.title}`,
        bible,
        settings: { ...settings, models: { music: veniceModels.music(), text: settings.textModel } },
      })
      .returning({ id: generation_jobs.id });
    const kinds: Step["kind"][] = analysis ? ["music"] : ["intimate_scene", "music"];
    await tx.insert(generation_steps).values(kinds.map((kind, position) => ({ job_id: job.id, position, kind })));
    return { jobId: job.id, reused: false, analysis: !analysis };
  });
}

/**
 * Gera (de novo) só o som ambiente de uma história existente, por trecho: uma geração com dois passos, `ambient_plan`
 * (a IA divide o texto por lugar) e `ambient` (uma faixa por trecho), acompanhada pela mesma página do admin
 * (/admin/gerar/<jobId>). O ambiente anterior (único ou por trecho) só é trocado (e apagado) quando o novo fica pronto.
 * Roda como a admin `input.userId` (RLS).
 */
export async function createAmbientJob(input: { storyId: string; userId: string }) {
  const db = viewerDb(input.userId);
  return db(async (tx) => {
    const [story] = await tx.select({ title: stories.title, target_minutes: stories.target_minutes }).from(stories).where(eq(stories.id, input.storyId)).limit(1);
    if (!story) throw new Error("História não encontrada.");
    const running = await tx
      .select({ id: generation_jobs.id, settings: generation_jobs.settings })
      .from(generation_jobs)
      .where(and(eq(generation_jobs.story_id, input.storyId), eq(generation_jobs.status, "running")));
    const pending = running.find((j) => (j.settings as { ambientOnly?: boolean } | null)?.ambientOnly);
    if (pending) return { jobId: pending.id, reused: true };

    // Prompt de um trecho só, usado se a análise do texto falhar.
    const ambientPrompt = buildAmbientPrompt(await storySoundContext(tx, input.storyId));
    const { textModel } = await storyIntensity(tx, input.storyId);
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
      ...(textModel ? { textModel } : {}),
      ...(await storyPovSettings(tx, input.storyId)),
    };
    const [job] = await tx
      .insert(generation_jobs)
      .values({
        story_id: input.storyId,
        created_by: input.userId,
        theme: `Som ambiente: ${story.title}`,
        settings: { ...settings, models: { sfx: veniceModels.sfx() } },
      })
      .returning({ id: generation_jobs.id });
    await tx.insert(generation_steps).values([
      { job_id: job.id, position: 0, kind: "ambient_plan" },
      { job_id: job.id, position: 1, kind: "ambient" },
    ]);
    return { jobId: job.id, reused: false };
  });
}

/**
 * Executa o próximo passo pendente (ou consulta um passo em espera), como a admin `userId` (RLS de admin).
 *
 * Sem transação longa: cada acesso ao banco é uma transação curta (`withViewer`); as chamadas à Venice, a
 * geração de imagem/áudio e os uploads acontecem FORA de qualquer transação (o pool é pequeno).
 */
export async function runNextStep(jobId: string, userId: string): Promise<StepOutcome> {
  const db = viewerDb(userId);
  const [job] = await db((tx) => tx.select().from(generation_jobs).where(eq(generation_jobs.id, jobId)).limit(1));
  if (!job) return { state: "failed", message: "Geração não encontrada." };
  if (job.status !== "running") return { state: "stopped" };

  const open = await db((tx) =>
    tx
      .select()
      .from(generation_steps)
      .where(and(eq(generation_steps.job_id, jobId), inArray(generation_steps.status, ["pending", "waiting", "running", "failed"])))
      .orderBy(asc(generation_steps.position)),
  );

  if (!open.length) {
    await db((tx) => tx.update(generation_jobs).set({ status: "done" }).where(eq(generation_jobs.id, jobId)));
    return { state: "done" };
  }
  const failed = open.find((s) => s.status === "failed");
  if (failed) {
    await db((tx) => tx.update(generation_jobs).set({ status: "failed", error: failed.error }).where(eq(generation_jobs.id, jobId)));
    return { state: "failed", message: failed.error ?? undefined };
  }

  // Passos em fila na Venice (som ambiente) não seguram os demais: seguimos com o
  // próximo pendente e só consultamos a fila quando não há outro trabalho.
  // "running" recente = outra aba está executando (há menos de 5 min).
  const stale = (s: Step) => s.status === "running" && (!s.started_at || Date.now() - new Date(s.started_at).getTime() > 5 * 60_000);
  const step = open.find((s) => s.status === "pending" || stale(s)) ?? open.find((s) => s.status === "waiting");
  if (!step) return { state: "waiting" };

  if (step.status !== "waiting") {
    const [claimed] = await db((tx) =>
      tx
        .update(generation_steps)
        .set({ status: "running", started_at: new Date().toISOString(), attempts: step.attempts + 1, error: null })
        .where(and(eq(generation_steps.id, step.id), eq(generation_steps.status, step.status)))
        .returning({ id: generation_steps.id }),
    );
    if (!claimed) return { state: "waiting" };
  }

  try {
    const outcome = await executeStep(db, userId, job, step);
    if (outcome === "waiting") return { state: "waiting" };
    await db((tx) =>
      tx
        .update(generation_steps)
        .set(
          outcome.partial
            ? // Passo em lotes: guarda o progresso e volta para a fila (a próxima chamada continua).
              { status: "pending", result: outcome.result }
            : { status: "done", finished_at: new Date().toISOString(), result: outcome.result },
        )
        .where(eq(generation_steps.id, step.id)),
    );
    await addJobCost(db, job.id, outcome.costUsd);
    return { state: "advanced" };
  } catch (e) {
    const message = stepErrorMessage(e);
    // O que já foi gasto antes da falha (ex.: parte de um lote de TTS) também entra no custo.
    if (e instanceof SpentError) await addJobCost(db, job.id, e.costUsd);
    // Passo em lotes que falhou no meio: o progresso (ex.: trechos de narração já salvos) fica guardado.
    const progress = e instanceof SpentError && e.result !== undefined ? { result: e.result } : {};
    await db(async (tx) => {
      await tx
        .update(generation_steps)
        .set({ status: "failed", error: message, finished_at: new Date().toISOString(), ...progress })
        .where(eq(generation_steps.id, step.id));
      await tx.update(generation_jobs).set({ status: "failed", error: message }).where(eq(generation_jobs.id, job.id));
    });
    return { state: "failed", message };
  }
}

/** Texto curto para o admin: erro do banco vira só o código (o `Error.message` do Drizzle traz o SQL e os parâmetros). */
function stepErrorMessage(e: unknown): string {
  const code = pgErrorCode(e);
  if (code) return `Erro no banco de dados (${code}). Tente de novo.`;
  return publicErrorMessage(e, "Erro inesperado. Tente de novo.");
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

/** Soma atômica em generation_jobs.cost_usd (RPC add_generation_cost, `security invoker`; RLS: só admin). */
async function addJobCost(db: DbRunner, jobId: string, usd: number | undefined) {
  if (!usd || !(usd > 0)) return;
  try {
    await db((tx) => tx.execute(sql`select public.add_generation_cost(${jobId}::uuid, ${usd}::numeric)`));
  } catch (e) {
    console.error("Não foi possível registrar o custo da geração", pgErrorMessage(e));
  }
}

async function executeStep(db: DbRunner, userId: string, job: Job, step: Step): Promise<Executed> {
  const settings = job.settings as unknown as GenerationSettings;
  const storyId = job.story_id;
  if (!storyId) throw new Error("A história deste rascunho foi excluída.");
  const bible = job.bible as unknown as Bible | null;

  switch (step.kind) {
    case "bible":
      return runBible(db, job, settings, storyId);
    case "avatars":
      return runAvatars(db, userId, job, storyId);
    case "cover":
      return runCover(db, requireBible(bible), storyId, settings);
    case "part_text":
      return runPartText(db, job, requireBible(bible), settings, storyId, step.part_number!);
    case "scene_image":
      return runSceneImage(db, job, requireBible(bible), settings, storyId);
    case "intimate_scene":
      return runIntimateScene(db, requireBible(bible), settings, storyId);
    case "intimate_image":
      return runIntimateImage(db, job, requireBible(bible), storyId, step);
    case "listen_images":
      return runListenImages(db, job, bible, settings, storyId, step);
    case "narration":
      return runNarrationStep(db, settings, storyId, step);
    case "translate_text":
      return runTranslateText(db, settings, storyId, step);
    case "translate_meta":
      return runTranslateMeta(db, settings, storyId, step);
    case "ambient_plan":
      return runAmbientPlan(db, settings, storyId);
    case "ambient":
      return runAmbient(db, job, storyId, step);
    case "music":
      return runMusic(db, job, storyId, step);
    default:
      throw new Error("Passo do modelo antigo (capítulos). Crie uma nova geração.");
  }
}

function requireBible(bible: Bible | null): Bible {
  if (!bible) throw new Error("A bíblia da história ainda não foi gerada.");
  return bible;
}

/** Resultados das partes já escritas nesta geração, por número. */
async function partResults(db: DbRunner, jobId: string): Promise<Map<number, PartDraft>> {
  const data = await db((tx) =>
    tx
      .select({ part_number: generation_steps.part_number, result: generation_steps.result })
      .from(generation_steps)
      .where(and(eq(generation_steps.job_id, jobId), eq(generation_steps.kind, "part_text"), eq(generation_steps.status, "done"))),
  );
  return new Map(data.filter((s) => s.part_number && s.result).map((s) => [s.part_number!, s.result as unknown as PartDraft]));
}

// --- Passos -------------------------------------------------------------------------

/**
 * Carrega o elenco escolhido no formulário. Um casal escolhido vira as duas pessoas
 * (cada uma com o `visual` do banco) e o próprio casal também é vinculado à história.
 */
async function loadExistingCast(db: DbRunner, castIds: string[]): Promise<{ cast: CastCharacter[]; coupleIds: string[] }> {
  if (!castIds.length) return { cast: [], coupleIds: [] };
  return db(async (tx) => {
    const castColumns = {
      id: characters.id,
      slug: characters.slug,
      name: characters.name,
      kind: characters.kind,
      age: characters.age,
      origin_country: characters.origin_country,
      personality: characters.personality,
      visual: characters.visual,
    };
    const chosen = await tx.select(castColumns).from(characters).where(inArray(characters.id, castIds));
    if (chosen.length !== new Set(castIds).size) throw new Error("Alguma personagem do elenco não existe mais.");

    const couples = chosen.filter((c) => c.kind === "couple");
    const coupleName = new Map<string, string>();
    const people = new Map(chosen.filter((c) => c.kind === "individual").map((c) => [c.id, c]));
    if (couples.length) {
      const members = await tx
        .select({ couple_id: character_members.couple_id, member_id: character_members.member_id })
        .from(character_members)
        .where(inArray(character_members.couple_id, couples.map((c) => c.id)));
      const memberIds = [...new Set(members.map((m) => m.member_id))];
      const memberRows = memberIds.length ? await tx.select(castColumns).from(characters).where(inArray(characters.id, memberIds)) : [];
      for (const m of memberRows) people.set(m.id, m);
      for (const link of members) coupleName.set(link.member_id, couples.find((c) => c.id === link.couple_id)?.name ?? "");
    }

    const ids = [...people.keys()];
    const storyMap = await storyIdsByCharacter(tx, ids);
    const allStoryIds = [...new Set([...storyMap.values()].flatMap((set) => [...set]))];
    const published = allStoryIds.length
      ? await tx
          .select({ id: stories.id, title: stories.title, synopsis: stories.synopsis, publish_at: stories.publish_at })
          .from(stories)
          .where(and(inArray(stories.id, allStoryIds), eq(stories.status, "published")))
          .orderBy(desc(stories.publish_at))
      : [];

    const cast: CastCharacter[] = [...people.values()].map((p) => ({
      id: p.id,
      slug: p.slug,
      name: p.name,
      age: p.age ?? 18,
      origin: p.origin_country,
      personality: p.personality,
      visual: p.visual,
      coupleName: coupleName.get(p.id) || null,
      stories: published
        .filter((s) => storyMap.get(p.id)?.has(s.id))
        .slice(0, MAX_CAST_STORIES)
        .map((s) => ({ title: s.title, synopsis: s.synopsis })),
    }));
    return { cast, coupleIds: couples.map((c) => c.id) };
  });
}

/**
 * Nomes das personagens NOVAS da bíblia: se o primeiro nome já existe no catálogo, se repete na história ou se a inicial
 * se repete, pede à IA UMA correção (só os nomes em conflito) e aplica em toda a bíblia. Conflito que sobra vira aviso
 * (`warnings`, visível no passo) e a geração segue. Devolve o custo da chamada extra (0 sem conflito).
 */
async function fixConflictingNames(
  bible: Bible,
  cast: CastCharacter[],
  used: { names: { name: string }[]; signatures: string[] },
  settings: GenerationSettings,
  warnings: string[],
): Promise<number> {
  const castSlugs = new Set(cast.map((c) => c.slug));
  const isCast = (c: Bible["characters"][number]) => Boolean(c.existing_slug && castSlugs.has(c.existing_slug));
  const catalog = [...used.names, ...used.signatures.map((name) => ({ name }))];
  const anonymous = settings.format === "anonymous" && typeof bible.signature?.name === "string" && bible.signature.name.trim() !== "";
  const evaluate = () => {
    const fresh = bible.characters.filter((c) => !isCast(c));
    const kept = bible.characters.filter(isCast);
    const conflicts = findNameConflicts(fresh, catalog, [...cast, ...kept]).map((k) => fresh[k.index]);
    const sig = anonymous && signatureConflicts(bible.signature?.name ?? "", catalog, bible.characters);
    return { fresh, conflicts, sig };
  };
  const first = evaluate();
  if (!first.conflicts.length && !first.sig) return 0;

  const language = settingsLanguage(settings).writing;
  const keep = bible.characters.filter((c) => !first.conflicts.includes(c)).map((c) => c.name);
  const inUse = countNamesInUse(used.names, used.signatures).firsts.slice(0, 150).map((n) => n.name);
  let spent = 0;
  try {
    const { content, costUsd } = await chat(
      nameFixPrompt({
        conflicts: first.conflicts.map((c) => ({ name: c.name, age: Number(c.age), description: c.description ?? "" })),
        signatureName: first.sig ? bible.signature?.name : undefined,
        setting: bible.setting ?? "",
        language,
        forbiddenFirstNames: inUse,
        keepNames: keep,
        era: isPeriodEra(settings.era) ? String(settings.era) : undefined,
      }),
      { jsonSchema: nameFixSchema as unknown as { name: string; schema: object }, maxTokens: 1500, temperature: 0.8, model: settings.textModel, disableThinking: true },
    );
    spent = costUsd;
    const fix = parseNameFix(parseJsonLoose(content), first.conflicts.map((c) => c.name));
    // Só vale o nome novo que não cria outro conflito (testado sobre a lista já trocada).
    const accepted: Rename[] = [];
    for (const r of fix.renames) {
      const trial = bible.characters.map((c) => (c.name === r.from ? { ...c, name: r.to } : c)).filter((c) => !isCast(c));
      const kept = bible.characters.filter(isCast);
      const clash = findNameConflicts(trial, catalog, [...cast, ...kept]).some((k) => trial[k.index].name === r.to);
      if (!clash) {
        accepted.push(r);
        applyRenamesToBible(bible, [r]);
      }
    }
    if (first.sig && fix.signature && !signatureConflicts(fix.signature, catalog, bible.characters)) {
      bible.signature = { name: fix.signature, city: bible.signature?.city ?? "" };
    }
  } catch (e) {
    console.error("[bible] correção de nomes falhou:", e);
  }
  const left = evaluate();
  for (const c of left.conflicts) warnings.push(`Nome repetido: "${c.name}" já existe no catálogo ou se repete na história (primeiro nome ou inicial). Revise e renomeie em /admin/personagens.`);
  if (left.sig) warnings.push(`A assinatura "${bible.signature?.name}" repete um nome já usado. Edite a assinatura na história.`);
  return spent;
}

async function runBible(db: DbRunner, job: Job, settings: GenerationSettings, storyId: string): Promise<Executed> {
  const allTags = await db((tx) => tx.select({ id: tags.id, slug: tags.slug, kind: tags.kind }).from(tags));
  const slugs = allTags.map((t) => t.slug);
  const { cast, coupleIds } = await loadExistingCast(db, settings.castIds ?? []);

  // Chamada à IA: FORA de qualquer transação.
  // Reescrita: a história atual (título, sinopse, paleta, assinatura) entra no pedido e depois é preservada.
  const current = settings.regenerateText
    ? (
        await db((tx) =>
          tx.select({ title: stories.title, tagline: stories.tagline, synopsis: stories.synopsis, art_direction: stories.art_direction, signature_name: stories.signature_name, signature_city: stories.signature_city }).from(stories).where(eq(stories.id, storyId)).limit(1),
        )
      )[0]
    : undefined;
  if (settings.regenerateText && !current) throw new Error("História não encontrada.");
  const context = current ? regenContext({ context: job.context_prompt, title: current.title, synopsis: current.synopsis, instruction: settings.regenerateText?.instruction ?? "" }) : job.context_prompt;
  // Nomes já usados (personagens individuais, também rascunho, e assinaturas): variedade e validação. Reescrita de texto não cria personagem.
  const usedNames = settings.regenerateText
    ? { names: [] as { name: string }[], signatures: [] as string[] }
    : await db(async (tx) => ({
        names: await tx.select({ name: characters.name }).from(characters).where(eq(characters.kind, "individual")),
        signatures: (
          await tx.select({ n: stories.signature_name }).from(stories).where(and(isNotNull(stories.signature_name), ne(stories.id, storyId)))
        ).map((r) => r.n as string),
      }));
  const namesBlock = settings.regenerateText ? "" : namesInUseBlock(countNamesInUse(usedNames.names, usedNames.signatures));
  const { content, costUsd: bibleCostUsd } = await chat(biblePrompt(job.theme, context, settings, slugs, cast, namesBlock), {
    jsonSchema: bibleSchema,
    maxTokens: 12_000,
    model: settings.textModel,
  });
  let costUsd = bibleCostUsd;
  const bible = parseJsonLoose<Bible>(content);
  // Paleta da história: a do formulário (série) vale mais que a da IA; limpa pelo mesmo sanitizador das imagens.
  bible.art_direction = cleanPalette(settings.artDirection) || cleanPalette(bible.art_direction);
  if (!bible.title || !Array.isArray(bible.parts) || bible.parts.length < settings.parts) {
    throw new Error("A IA devolveu uma bíblia incompleta. Tente de novo.");
  }
  // Partes numeradas em ordem (a IA às vezes repete ou pula números).
  bible.parts = bible.parts.slice(0, settings.parts).map((p, i) => ({ number: i + 1, outline: String(p.outline ?? "") }));
  // Rejeita menores e cruza com o elenco existente (o `visual` do banco vale mais que o da IA).
  // Variedade de nomes (determinística; no máximo UMA correção barata de texto). Roda ANTES de gravar a bíblia, então partes,
  // elenco e avatares já usam os nomes finais. Não vale para o elenco existente nem para a reescrita de texto.
  const nameWarnings: string[] = [];
  let nameFixCostUsd = 0;
  if (!settings.regenerateText && Array.isArray(bible.characters)) {
    nameFixCostUsd = await fixConflictingNames(bible, cast, usedNames, settings, nameWarnings);
    costUsd += nameFixCostUsd;
  }
  const { assignments, characters: bibleCharacters } = reconcileCast(bible.characters ?? [], cast);
  bible.characters = bibleCharacters;

  // Ponto de vista: em 1ª pessoa precisa haver quem narra (a escolhida no formulário ou a que a IA indicou, sempre uma
  // personagem da bíblia); no conto anônimo, a assinatura (nome fictício + cidade). Em 3ª pessoa os campos ficam vazios.
  const firstPerson = isFirstPerson(settings);
  if (firstPerson) {
    const forced = settings.narratorId ? cast.find((c) => c.id === settings.narratorId)?.name : undefined;
    if (settings.narratorId && !forced) throw new Error("A personagem escolhida para narrar não está no elenco; gere novamente.");
    bible.narrator = resolveNarrator(bible.characters, bible.narrator, forced);
    bible.signature = settings.format === "anonymous" ? resolveSignature(bible.signature, bible.setting) : { name: "", city: "" };
  } else {
    bible.narrator = "";
    bible.signature = { name: "", city: "" };
  }

  // Reescrita do texto (regenerateStoryText): a história, o elenco, as tags e as vozes NÃO mudam; só a bíblia nova fica no job.
  // Título, chamada e sinopse seguem os atuais (o roteiro novo parte deles); a IA não pode criar personagem fora do elenco atual.
  if (settings.regenerateText) {
    // A chamada à IA já foi paga: a falha leva o custo ao job (SpentError), como nos outros passos.
    if (assignments.some((a) => a.type === "new")) throw new SpentError("A IA criou personagens fora do elenco atual da história. Tente de novo.", costUsd);
    if (!current) throw new SpentError("História não encontrada.", costUsd);
    bible.title = current.title;
    bible.subtitle = current.tagline ?? "";
    bible.synopsis = current.synopsis;
    bible.art_direction = current.art_direction ?? bible.art_direction;
    if (settings.format === "anonymous") bible.signature = { name: current.signature_name ?? "", city: current.signature_city ?? "" };
    await db((tx) => tx.update(generation_jobs).set({ bible }).where(eq(generation_jobs.id, job.id)));
    return { result: { title: bible.title, parts: bible.parts.length, existingCast: cast.length, newCharacters: 0, newCharacterIds: [], regenerateText: true }, costUsd };
  }

  // Gravação: uma transação só (história, tags, elenco novo, vínculos, vozes e bíblia). Falhou no meio, nada
  // fica pela metade (antes, uma nova tentativa duplicava as personagens criadas).
  const fresh = assignments.filter((a) => a.type === "new");
  const newCharacterIds: string[] = [];
  const idByName = new Map<string, string>();
  await db(async (tx) => {
    // Slug único a partir do título.
    const base = slugify(bible.title, "historia");
    let slug = base;
    for (let i = 2; ; i++) {
      const [taken] = await tx.select({ id: stories.id }).from(stories).where(and(eq(stories.slug, slug), ne(stories.id, storyId))).limit(1);
      if (!taken) break;
      slug = `${base}-${i}`;
    }

    await tx
      .update(stories)
      .set({
        title: bible.title.slice(0, 120),
        slug,
        tagline: bible.subtitle?.slice(0, 200) || null,
        synopsis: bible.synopsis?.slice(0, 2000) ?? "",
        cover_brief: bible.cover_brief?.slice(0, 1500) || null,
        art_direction: bible.art_direction || null,
        cover_alt: bible.cover_alt?.slice(0, 200) || null,
        target_minutes: settings.targetMinutes,
      })
      .where(eq(stories.id, storyId));

    // A intensidade vem do formulário (as tags leve/media/intensa têm o mesmo slug); a IA escolhe o resto.
    // As escolhidas pelo editor sempre ficam, mesmo que a IA não as devolva.
    const tagIds = mergeStoryTagIds(allTags, { intensity: settings.intensity, chosen: settings.tagSlugs, fromAi: bible.tags });
    await tx.delete(story_tags).where(eq(story_tags.story_id, storyId));
    if (tagIds.length) await tx.insert(story_tags).values(tagIds.map((tag_id) => ({ story_id: storyId, tag_id })));

    // Elenco: vincula as existentes e cria as novas como RASCUNHO (revisão humana antes de publicar).
    const links: { story_id: string; character_id: string; role: "protagonist" | "supporting" }[] = coupleIds.map((id) => ({
      story_id: storyId,
      character_id: id,
      role: "protagonist",
    }));
    const takenSlugs = new Set<string>();
    if (fresh.length) {
      const existingSlugs = await tx.select({ slug: characters.slug }).from(characters);
      for (const row of existingSlugs) takenSlugs.add(row.slug);
    }
    for (const a of assignments) {
      if (a.type === "existing") {
        links.push({ story_id: storyId, character_id: a.character.id, role: a.role });
        idByName.set(a.character.name, a.character.id);
        continue;
      }
      const characterSlug = nextFreeSlug(slugify(a.character.name, "personagem"), takenSlugs);
      takenSlugs.add(characterSlug);
      const [created] = await tx
        .insert(characters)
        .values({
          slug: characterSlug,
          name: a.character.name.trim().slice(0, 80),
          kind: "individual",
          age: Math.round(Number(a.character.age)),
          personality: (a.character.description ?? "").slice(0, 2000),
          visual: (a.character.visual ?? "").slice(0, 1000),
          status: "draft",
        })
        .returning({ id: characters.id });
      newCharacterIds.push(created.id);
      idByName.set(a.character.name, created.id);
      links.push({ story_id: storyId, character_id: created.id, role: a.role });
    }
    await tx.delete(story_characters).where(eq(story_characters.story_id, storyId));
    if (links.length) await tx.insert(story_characters).values(links);

    // Vozes da narração: sugere (e grava) para quem ainda não tem, para o admin poder trocar na revisão.
    // Quem narra e a assinatura ficam na história (os jobs derivados leem daqui); a assinatura NÃO entra no texto.
    const narratorCharacterId = firstPerson ? (idByName.get(bible.narrator ?? "") ?? null) : null;
    await tx
      .update(stories)
      .set({
        point_of_view: firstPerson ? "first" : "third",
        format: settings.format === "anonymous" ? "anonymous" : "story",
        narrator_character_id: narratorCharacterId,
        signature_name: settings.format === "anonymous" ? bible.signature?.name || null : null,
        signature_city: settings.format === "anonymous" ? bible.signature?.city || null : null,
      })
      .where(eq(stories.id, storyId));
    if (settings.narration && isMultiVoiceModel(veniceModels.tts())) await ensureStoryVoices(tx, storyId, veniceModels.tts());

    await tx.insert(story_contents).values({ story_id: storyId }).onConflictDoNothing({ target: story_contents.story_id });
    await tx.update(generation_jobs).set({ bible }).where(eq(generation_jobs.id, job.id));
  });
  // newCharacterIds: personagens criadas por esta geração (o passo de avatares gera a foto só delas).
  return { result: { title: bible.title, parts: bible.parts.length, existingCast: cast.length, newCharacters: fresh.length, newCharacterIds, ...(nameWarnings.length ? { warnings: nameWarnings } : {}) }, costUsd };
}

const AVATAR_CONCURRENCY = 2;

/**
 * Foto de perfil (retrato 1:1, só adultos e vestidos: lib/venice/portrait-prompt.ts) das personagens que a
 * bíblia desta geração CRIOU. Personagens que já existiam não são tocadas. Idempotente: quem já ganhou foto
 * (avatar_path preenchido) fica de fora numa nova tentativa. Se alguma falhar, o passo falha depois de tentar
 * todas (o custo das imagens geradas entra no job) e o admin escolhe "Tentar de novo" ou "Pular".
 */
async function runAvatars(db: DbRunner, userId: string, job: Job, storyId: string): Promise<Executed> {
  const pending = await db(async (tx) => {
    const [bibleStep] = await tx
      .select({ result: generation_steps.result })
      .from(generation_steps)
      .where(and(eq(generation_steps.job_id, job.id), eq(generation_steps.kind, "bible"), eq(generation_steps.status, "done")))
      .limit(1);
    let ids = (bibleStep?.result as { newCharacterIds?: string[] } | null)?.newCharacterIds;
    if (!ids) {
      // Sem a lista (não deveria acontecer): personagens em rascunho ligadas a esta história.
      const links = await tx
        .select({ character_id: story_characters.character_id })
        .from(story_characters)
        .innerJoin(characters, eq(characters.id, story_characters.character_id))
        .where(and(eq(story_characters.story_id, storyId), eq(characters.status, "draft")));
      ids = links.map((l) => l.character_id);
    }
    if (!ids.length) return [];
    return tx
      .select({ id: characters.id, name: characters.name, age: characters.age, visual: characters.visual })
      .from(characters)
      .where(and(inArray(characters.id, ids), eq(characters.kind, "individual"), isNull(characters.avatar_path)));
  });
  if (!pending.length) return { result: { generated: [] } };

  let spentUsd = 0;
  const era = await db((tx) => storyEra(tx, storyId));
  const outcomes = await mapLimited(pending, AVATAR_CONCURRENCY, async (c) => {
    try {
      if (!c.visual.trim()) return { name: c.name, error: "sem aparência (visual)" };
      const prompt = buildPortraitPrompt({ kind: "individual", name: c.name, age: c.age, visual: c.visual, era });
      // Seedream (o mesmo da cena e da capa); borrada, bloqueada ou erro: Qwen Image 3 Pro. Falhou nos dois, a foto falha com aviso claro.
      const generated = await generateSceneImage(prompt, { aspect: "1:1", model: veniceModels.image() });
      spentUsd += generated.costUsd;
      const { image } = generated;
      const stored = await storeCharacterAvatar(userId, c.id, Buffer.from(image.base64, "base64"), "webp", image.mime);
      return stored.ok ? { id: c.id, name: c.name, path: stored.path } : { name: c.name, error: stored.error };
    } catch (e) {
      if (e instanceof SceneImageError) {
        spentUsd += e.costUsd;
        if (e.blurred) return { name: c.name, error: "a foto veio borrada pelo filtro de conteúdo da Venice nos dois modelos; tente de novo ou envie uma foto" };
      }
      // Detalhe técnico (status/JSON da Venice) só no log do servidor; o admin vê um texto curto.
      console.error(`[avatars] ${c.name}:`, e);
      return { name: c.name, error: "a Venice não conseguiu gerar a foto agora" };
    }
  });
  const costUsd = spentUsd;
  const failed = outcomes.filter((o) => "error" in o);
  if (failed.length) {
    throw new SpentError(`Avatar não gerado para ${failed.map((f) => `${f.name} (${f.error})`).join("; ")}.`, costUsd);
  }
  return { result: { generated: outcomes }, costUsd };
}

/**
 * Prompt da capa (um só para o Seedream e a reserva Qwen) e o negativo do estilo. Compartilhado pela geração (`runCover`) e
 * por "Refazer capa" (`regenerateCoverImage`). Sensual: só os 2 primeiros personagens (3 no ménage), sem termo explícito
 * (briefing, título e aparência passam pelos sanitizadores), adultos 21+, época via `eraImageClause`.
 */
export function coverPromptFor(o: {
  bible: Pick<Bible, "title" | "setting" | "tags" | "art_direction" | "characters">;
  /** Conceito escrito para ESTE estilo (bíblia da geração, ou o que `fallbackCoverConcept` montou). */
  concept: string;
  style: CoverStyle;
  era: string | null | undefined;
  intensity: string | null | undefined;
  menage?: boolean;
}): { prompt: string; negative: string } {
  const sensual = o.style === "sensual";
  const cast = sensual ? o.bible.characters.slice(0, o.menage ? 3 : 2) : o.bible.characters;
  const visuals = cast.map((c) => sanitizeIntimateField(c.visual ?? "")).filter(Boolean);
  const people = !visuals.length ? "" : sensual ? `\nCharacters (all adults over 21): ${visuals.join("; ")}` : `\nCharacters (only if they appear in the composition): ${visuals.join("; ")}`;
  const prompt = buildCoverPrompt({ title: o.bible.title, brief: `${o.concept}${people}`, tags: o.bible.tags, palette: o.bible.art_direction, era: o.era, style: o.style, intensity: o.intensity, menage: o.menage });
  return { prompt, negative: coverNegativePrompt(o.style) };
}

async function runCover(db: DbRunner, bible: Bible, storyId: string, settings: GenerationSettings): Promise<Executed> {
  const [row] = await db((tx) => tx.select({ era: stories.era, cover_style: stories.cover_style }).from(stories).where(eq(stories.id, storyId)).limit(1));
  const style = normalizeCoverStyle(row?.cover_style ?? settings.coverStyle);
  // Bíblias antigas (sem conceito) caem num tipo de composição sorteado pelo título, nunca no casal abraçado.
  const concept = bible.cover_brief?.trim() || fallbackCoverConcept(style, { setting: bible.setting, romanticHint: coverKindFor(bible.title).hint, menage: isMenage(settings) });
  const { prompt, negative } = coverPromptFor({ bible, concept, style, era: row?.era, intensity: settings.intensity, menage: isMenage(settings) });
  // Seedream 3:4 (o mesmo da cena); borrada, bloqueada ou erro: Qwen Image 3 Pro com o MESMO prompt e negativo (lib/ai/scene-image.ts).
  let generated: Awaited<ReturnType<typeof generateSceneImage>>;
  try {
    generated = await generateSceneImage(prompt, { aspect: "3:4", model: veniceModels.image(), negative });
  } catch (e) {
    throw sceneImageFailure(e);
  }
  const { image } = generated;
  const path = `${storyId}/${Date.now()}.webp`;
  const { error } = await storage("covers").upload(path, Buffer.from(image.base64, "base64"), { contentType: image.mime });
  if (error) throw new Error("Falha ao salvar a capa.");
  await db((tx) => tx.update(stories).set({ cover_path: path }).where(eq(stories.id, storyId)));
  return { result: { path, model: generated.model, fallback: generated.fallback, coverStyle: style }, costUsd: generated.costUsd };
}

export type RegenerateCoverResult = { ok: true; path: string; coverStyle: CoverStyle; costUsd: number; model: string; fallback: boolean } | { ok: false; error: string };

/**
 * "Refazer capa" (admin): gera UMA capa nova (3:4, mesmo modelo, mesma reserva Qwen e mesmo prompt/negativo da geração) no
 * estilo pedido e troca `stories.cover_path`; o arquivo antigo só some DEPOIS de o novo estar gravado. `choice`: "auto" mantém
 * o estilo gravado (ou, sem ele, decide como a geração: hash do id, ~35% sensual em média/intensa, nunca em leve);
 * "sensual"/"romantic" prevalecem (sensual numa leve = mais contida). Grava `stories.cover_style`. O conceito guardado em
 * `cover_brief` só é reaproveitado quando o estilo não muda; ao trocar, monta um conceito novo do cenário e do elenco da bíblia.
 */
export async function regenerateCoverImage(input: { storyId: string; userId: string; choice: CoverStyleChoice }): Promise<RegenerateCoverResult> {
  const db = viewerDb(input.userId);
  const loaded = await db(async (tx) => {
    const [story] = await tx
      .select({ title: stories.title, era: stories.era, art: stories.art_direction, brief: stories.cover_brief, style: stories.cover_style, cover_path: stories.cover_path })
      .from(stories)
      .where(eq(stories.id, input.storyId))
      .limit(1);
    if (!story) return null;
    const { intensity } = await storyIntensity(tx, input.storyId);
    const pov = await storyPovSettings(tx, input.storyId);
    const tagNames = await tx.select({ name: tags.name }).from(story_tags).innerJoin(tags, eq(tags.id, story_tags.tag_id)).where(eq(story_tags.story_id, input.storyId));
    const jobs = await tx.select({ bible: generation_jobs.bible }).from(generation_jobs).where(eq(generation_jobs.story_id, input.storyId)).orderBy(desc(generation_jobs.created_at));
    const bible = jobs.map((j) => j.bible as Bible | null).find((b) => b && Array.isArray(b.characters) && b.characters.length);
    return { story, intensity, menage: isMenage(pov), tags: tagNames.map((t) => t.name), bible };
  });
  if (!loaded) return { ok: false, error: "História não encontrada." };
  const { story, intensity, menage } = loaded;

  const style = input.choice === "auto" && story.style ? normalizeCoverStyle(story.style) : resolveCoverStyle(input.choice, input.storyId, intensity);
  const bible = {
    title: story.title,
    setting: loaded.bible?.setting ?? "",
    tags: loaded.tags,
    art_direction: story.art ?? loaded.bible?.art_direction ?? undefined,
    characters: loaded.bible?.characters ?? [],
  };
  const sameStyle = normalizeCoverStyle(story.style) === style;
  const concept = sameStyle && story.brief?.trim() ? story.brief.trim() : fallbackCoverConcept(style, { setting: bible.setting, romanticHint: coverKindFor(story.title).hint, menage });
  const { prompt, negative } = coverPromptFor({ bible, concept, style, era: story.era, intensity, menage });

  let generated: Awaited<ReturnType<typeof generateSceneImage>>;
  try {
    generated = await generateSceneImage(prompt, { aspect: "3:4", model: veniceModels.image(), negative });
  } catch (e) {
    const failure = sceneImageFailure(e);
    return { ok: false, error: failure instanceof SpentError || failure instanceof Error ? publicErrorMessage(failure, "Falha ao gerar a capa.") : "Falha ao gerar a capa." };
  }
  const covers = storage("covers");
  const path = `${input.storyId}/${Date.now()}.webp`;
  const { error } = await covers.upload(path, Buffer.from(generated.image.base64, "base64"), { contentType: generated.image.mime });
  if (error) return { ok: false, error: "Falha ao salvar a capa." };
  try {
    await db((tx) => tx.update(stories).set({ cover_path: path, cover_style: style, ...(sameStyle ? {} : { cover_brief: concept }) }).where(eq(stories.id, input.storyId)));
  } catch (e) {
    console.error("[regenerate-cover] falha ao registrar a nova capa:", pgErrorMessage(e));
    await removeQuietly(covers, [path]);
    return { ok: false, error: "Falha ao registrar a nova capa." };
  }
  if (story.cover_path && story.cover_path !== path) await removeQuietly(covers, [story.cover_path]);
  return { ok: true, path, coverStyle: style, costUsd: generated.costUsd, model: generated.model, fallback: generated.fallback };
}

/** Junta as partes escritas (em ordem) num texto único e grava em story_contents. */
function joinParts(parts: Map<number, PartDraft>) {
  return [...parts.entries()]
    .sort(([a], [b]) => a - b)
    .map(([, p]) => (p.body ?? "").trim())
    .filter(Boolean)
    .join("\n\n");
}

/**
 * Último passo da reescrita: numa transação, guarda o texto atual (e a marcação que dependia dos parágrafos) em
 * `story_text_backups`, grava o novo em `story_contents.body` e zera o que ficaria dessincronizado (cena principal,
 * plano do ambiente por trecho, tempos por parágrafo do modo ouvir). Não apaga arquivos nem assets; as traduções ficam
 * "desatualizadas" sozinhas (`source_hash` ≠ md5 do novo texto). Status e publicação da história não mudam.
 * Devolve os avisos (pt-BR) para a tela do job.
 */
async function applyRegeneratedText(db: DbRunner, job: Job, storyId: string, body: string): Promise<string[]> {
  if (!storyParagraphs(body).length) throw new Error("O texto novo veio vazio. Tente de novo.");
  return db(async (tx) => {
    // Mesma chave da criação e do "Desfazer": serializa a troca do texto com eles (sem outro lock na transação: sem deadlock).
    await lockRegenerateText(tx, storyId);
    const [cur] = await tx
      .select({ body: story_contents.body, main_scene: story_contents.main_scene, listen_plan: story_contents.listen_plan, ambient_plan: story_contents.ambient_plan })
      .from(story_contents)
      .where(eq(story_contents.story_id, storyId))
      .limit(1);
    const [story] = await tx.select({ narration_path: stories.narration_path }).from(stories).where(eq(stories.id, storyId)).limit(1);
    const [prior] = await tx.select({ job_id: story_text_backups.job_id }).from(story_text_backups).where(eq(story_text_backups.story_id, storyId)).limit(1);
    // Repetição do mesmo job (queda entre gravar e marcar o passo): o backup já guarda o texto antigo de verdade.
    if (cur?.body && prior?.job_id !== job.id) {
      const snapshot = { body: cur.body, main_scene: cur.main_scene, listen_plan: cur.listen_plan, ambient_plan: cur.ambient_plan, job_id: job.id, replaced_by: job.created_by, replaced_at: new Date().toISOString() };
      await tx.insert(story_text_backups).values({ story_id: storyId, ...snapshot }).onConflictDoUpdate({ target: story_text_backups.story_id, set: snapshot });
    }
    const plan = parseListenPlan(cur?.listen_plan);
    await tx
      .insert(story_contents)
      .values({ story_id: storyId, body })
      .onConflictDoUpdate({
        target: story_contents.story_id,
        set: { body, main_scene: null, ambient_plan: null, ...(cur?.listen_plan ? { listen_plan: { ...(cur.listen_plan as object), paragraphSeconds: null, estimated: false } } : {}) },
      });
    const assets = await tx.select({ kind: story_assets.kind }).from(story_assets).where(eq(story_assets.story_id, storyId));
    const translations = await tx.select({ language: story_translations.language }).from(story_translations).where(eq(story_translations.story_id, storyId));
    return textRegenWarnings({
      castChanged: Boolean((job.settings as { castChanged?: boolean } | null)?.castChanged),
      hasNarration: Boolean(story?.narration_path),
      hasImages: assets.some((a) => a.kind === "image" || a.kind === "intimate_image" || a.kind === "listen_image") || Boolean(plan?.images.length),
      hasAmbientScenes: Boolean(cur?.ambient_plan) || assets.some((a) => a.kind === "ambient_scene"),
      translationLanguages: translations.map((t) => t.language),
    });
  });
}

async function assembleStoryText(db: DbRunner, storyId: string, parts: Map<number, PartDraft>) {
  const body = joinParts(parts);
  try {
    await db((tx) => tx.insert(story_contents).values({ story_id: storyId, body }).onConflictDoUpdate({ target: story_contents.story_id, set: { body } }));
  } catch {
    throw new Error("Falha ao salvar o texto da história.");
  }
  return body;
}

async function runPartText(db: DbRunner, job: Job, bible: Bible, settings: GenerationSettings, storyId: string, number: number): Promise<Executed> {
  const done = await partResults(db, job.id);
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

  const result: PartDraft & { words: number } = {
    body,
    summary: draft.summary,
    image_prompt: draft.image_prompt,
    ambient_prompt: draft.ambient_prompt,
    // Quem aparece, roupa e lugar/hora da passagem (a imagem de cena os usa); partes antigas não têm.
    image_cast: Array.isArray(draft.image_cast) ? draft.image_cast.filter((n) => typeof n === "string").slice(0, 6) : [],
    image_outfit: cleanLookField(draft.image_outfit),
    image_place: cleanLookField(draft.image_place),
    image_props: cleanLookField(draft.image_props),
    image_mood_light: cleanMoodLight(draft.image_mood_light),
    words,
  };
  done.set(number, result);
  if (settings.regenerateText) {
    // Reescrita: o texto antigo só é trocado quando TODAS as partes estão prontas (falha no meio não muda nada).
    const full = joinParts(done);
    if (number < settings.parts) return { result: { ...result, totalWords: countWords(full) }, costUsd };
    const warnings = await applyRegeneratedText(db, job, storyId, full);
    return { result: { ...result, totalWords: countWords(full), replaced: true, warnings }, costUsd };
  }
  const full = await assembleStoryText(db, storyId, done);
  return { result: { ...result, totalWords: countWords(full) }, costUsd };
}

async function runSceneImage(db: DbRunner, job: Job, bible: Bible, settings: GenerationSettings, storyId: string): Promise<Executed> {
  // Leve/média: ~40% do texto. Intensa: na abertura (~12%), antes da cena de sexo.
  const part = sceneImagePart(settings.parts, settings.intensity);
  const draft = (await partResults(db, job.id)).get(part);
  const scene = draft?.image_prompt || bible.parts.find((p) => p.number === part)?.outline || bible.cover_brief;
  // Seedream mais barato (1K, safe_mode desligado); borrada/bloqueada/erro → Qwen Image 3 Pro (lib/ai/scene-image.ts).
  // Falhou nos dois: falha recuperável, com o custo gasto.
  let generated: Awaited<ReturnType<typeof generateSceneImage>>;
  try {
    // Quem aparece, a roupa e o lugar/hora vêm da passagem (a parte do texto): sem o que a IA disse, os nomes citados no trecho.
    const narrator = await narratorNameOf(db, storyId, settings, bible);
    const look = buildSceneLook({ characters: draft?.image_cast, outfit: draft?.image_outfit, place: draft?.image_place, props: draft?.image_props, mood_light: draft?.image_mood_light }, bible.characters, draft?.body ?? "", narrator);
    // Imagem de cena nº 0 da história: enquadramento sorteado (as do modo ouvir seguem a partir do 1).
    const era = await db((tx) => storyEra(tx, storyId));
    generated = await generateSceneImage(sceneImagePrompt(scene, { ...bible, era }, "wide", { ...look, shot: compositionFor(0, "scene", storySeed(storyId)) }), { aspect: "16:9" });
  } catch (e) {
    throw sceneImageFailure(e);
  }
  const { image } = generated;

  const media = storage(MEDIA_BUCKET);
  const path = `${storyId}/${randomUUID()}.webp`;
  const { error } = await media.upload(path, Buffer.from(image.base64, "base64"), { contentType: image.mime });
  if (error) throw new Error("Falha ao salvar a imagem da cena.");
  // Registro do asset + marcador no texto: atômico (se falhar, o arquivo recém-enviado é removido).
  let assetId: string;
  try {
    assetId = await db(async (tx) => {
      const [asset] = await tx.insert(story_assets).values({ story_id: storyId, kind: "image", path, caption: null }).returning({ id: story_assets.id });
      const [content] = await tx.select({ body: story_contents.body }).from(story_contents).where(eq(story_contents.story_id, storyId)).limit(1);
      await tx
        .update(story_contents)
        .set({ body: insertAssetMarker(content?.body ?? "", asset.id, sceneImageFraction(settings.intensity)) })
        .where(eq(story_contents.story_id, storyId));
      return asset.id;
    });
  } catch (e) {
    await media.remove([path]);
    throw e;
  }
  return {
    result: { asset_id: assetId, model: generated.model, fallback: generated.fallback, ...(generated.fallbackReason ? { fallbackReason: generated.fallbackReason } : {}) },
    costUsd: generated.costUsd,
  };
}

/** Falha da imagem de cena nos dois modelos: vira SpentError (custo gasto) ou, sem custo, o erro original da Venice. */
function sceneImageFailure(e: unknown): unknown {
  if (!(e instanceof SceneImageError)) return e;
  if (e.costUsd > 0 || !(e.lastError instanceof VeniceError) || e.kind !== "error") return new SpentError(e.kind === "error" ? publicErrorMessage(e.lastError ?? e, e.message) : e.message, e.costUsd);
  return e.lastError;
}

/** Cada parágrafo vai cortado na análise da cena íntima (limita o custo em histórias longas). */
const INTIMATE_PARAGRAPH_CLIP = 420;

/**
 * Cena íntima (leve/média/intensa): uma chamada barata à IA de texto lê o texto pronto (parágrafos numerados)
 * e devolve onde a cena de sexo começa/termina, quem participa, os momentos que viram imagem íntima (1 na
 * leve; 1 por ato na média/intensa, no parágrafo de cada ato; sem atos, 1 ou 2) e os pontos de efeito sonoro. Não altera o texto. Sem cena: conclui com
 * found=false (imagens e efeitos ficam de fora).
 */
async function runIntimateScene(db: DbRunner, bible: Bible, settings: GenerationSettings, storyId: string): Promise<Executed> {
  if (!hasIntimateMedia(settings.intensity)) return { result: noScene(settings.intensity) };
  const [content] = await db((tx) => tx.select({ body: story_contents.body }).from(story_contents).where(eq(story_contents.story_id, storyId)).limit(1));
  const paragraphs = storyParagraphs(content?.body ?? "");
  if (!paragraphs.length) throw new Error("A história ainda não tem texto para analisar.");

  const clip = (t: string) => (t.length > INTIMATE_PARAGRAPH_CLIP ? t.slice(0, INTIMATE_PARAGRAPH_CLIP) + "…" : t);
  const narrator = await narratorNameOf(db, storyId, settings, bible);
  const { content: answer, costUsd } = await chat(
    intimateScenePrompt({
      narrator,
      paragraphs: paragraphs.map(clip),
      characters: bible.characters.map((c) => ({ name: c.name, age: c.age, visual: c.visual })),
      setting: bible.setting,
      intensity: settings.intensity,
      maxEffects: maxEffects(settings.intensity),
      imageCount: imageCount(settings.intensity, settings.acts ?? []),
      acts: settings.acts,
      menage: isMenage(settings),
    }),
    { jsonSchema: intimateSceneSchema, maxTokens: 4000, temperature: 0.2, model: settings.textModel, disableThinking: true },
  );
  const scene = normalizeIntimateAnalysis(
    parseJsonLoose(answer),
    paragraphs,
    bible.characters.map((c) => c.name),
    settings.intensity,
    settings.acts ?? [],
    narrator,
    isMenage(settings),
  );
  return { result: scene, costUsd };
}

/** Resultado do passo intimate_scene desta geração (ou null se não rodou/foi pulado). */
async function intimateSceneOfJob(tx: Tx, jobId: string): Promise<IntimateScene | null> {
  const [data] = await tx
    .select({ result: generation_steps.result })
    .from(generation_steps)
    .where(and(eq(generation_steps.job_id, jobId), eq(generation_steps.kind, "intimate_scene"), eq(generation_steps.status, "done")))
    .limit(1);
  return (data?.result as unknown as IntimateScene | null) ?? null;
}

/** Extensão do arquivo pelo tipo devolvido pela Venice (o Qwen devolve PNG; os demais, WEBP). */
const imageExt = (mime: string) => (/png/i.test(mime) ? "png" : /jpe?g/i.test(mime) ? "jpg" : "webp");

/**
 * Avatares (base64) dos participantes da cena, na ordem de `names`, só os 2 primeiros (limite do Qwen): são as
 * imagens base da cena de sexo. null quando falta o avatar de qualquer um (ou não dá para ler): a cena vai direto ao
 * Seedream. O Qwen não faz nada sem a aparência das personagens: ela vem destas fotos (gouache, Seedream).
 */
async function loadIntimateAvatars(db: DbRunner, storyId: string, names: string[]): Promise<string[] | null> {
  const wanted = names.slice(0, INTIMATE_EDIT_MAX_IMAGES);
  if (!wanted.length) return null;
  const rows = await db((tx) =>
    tx
      .select({ name: characters.name, avatar_path: characters.avatar_path })
      .from(story_characters)
      .innerJoin(characters, eq(characters.id, story_characters.character_id))
      .where(and(eq(story_characters.story_id, storyId), eq(characters.kind, "individual"))),
  );
  // Nome completo primeiro; primeiro nome só se for inequívoco. Ambíguo (duas "Helena", dois participantes com o mesmo
  // primeiro nome): sem avatar, a cena vai ao Seedream em vez de usar a foto da personagem errada.
  const paths = matchAvatarPaths(rows, wanted);
  if (!paths) return null;
  const bucket = storage("character-avatars");
  const images: string[] = [];
  for (const path of paths) {
    const { data, error } = await bucket.download(path);
    if (error || !data) return null;
    images.push(Buffer.from(await data.arrayBuffer()).toString("base64"));
  }
  return images;
}

/** Progresso do passo `intimate_image` (generation_steps.result) entre as chamadas. */
type IntimateImageProgress = {
  /** Uma entrada por imagem, na ordem: parágrafo depois do qual entra, descrição, pose e ato. */
  plan: { after: number; prompt: string; pose: string; act?: string; moment: number; /** cor e luz do momento (`mood_light`) */ mood?: string }[];
  /** Índice da imagem → arquivo já salvo no Storage (retoma sem pagar de novo). */
  files: Record<string, { path: string; model: string; fallback: boolean; fallbackReason?: string }>;
  /** Parágrafos do texto quando o plano foi feito. */
  paragraphs: number;
};

const INTIMATE_CONCURRENCY = 3;
const INTIMATE_SOFT_BUDGET_MS = 150_000;

/** Arquivos já gerados de um passo `intimate_image` não concluído (para apagar ao pular o passo: nada fica órfão). */
function intimateProgressFiles(result: unknown): string[] {
  const files = (result as Partial<IntimateImageProgress> | null)?.files;
  return files && typeof files === "object" ? Object.values(files).flatMap((f) => (typeof f?.path === "string" ? [f.path] : [])) : [];
}

/**
 * Imagens íntimas do casal (com imagens): ilustração erótica e artística, sem explícito
 * (lib/venice/intimate-prompt.ts), com safe_mode desligado. Cada imagem sai de generateIntimateImage
 * (lib/ai/intimate-image.ts): primeiro o Seedream mais barato editando a partir dos avatares dos participantes (sem
 * avatar ou com participante de menos de 21 anos, gerando do zero); borrada, bloqueada ou com erro, o Qwen Image 3 Pro.
 * O resultado do passo registra o modelo de cada imagem (`images[].model`, `fallback`, `fallbackReason`) e o custo
 * soma o que foi cobrado nas duas.
 * Quantas: leve 1 (começo da cena); média/intensa 1 POR ATO escolhido (dez/2026), cada uma no parágrafo em que o seu
 * ato acontece e com uma pose do ato (lib/ai/acts.ts), diferente das outras; histórias sem atos: média 1, intensa 2.
 * Cada uma vira um story_asset `intimate_image` (só acesso completo) e um {{asset:id}} no texto, sempre depois da
 * amostra grátis e longe da imagem suave. A posição de cada uma é o próprio marcador no texto.
 * Em lotes (até 6 imagens não cabem numa chamada): 1ª chamada planeja; as seguintes geram até INTIMATE_CONCURRENCY em
 * paralelo e guardam cada arquivo no progresso do passo (uma falha ou nova tentativa não paga de novo); com todas
 * prontas, numa transação só registra os assets, troca os marcadores no texto e apaga as íntimas anteriores (e
 * depois os arquivos delas). Falhou no meio: as antigas ficam. Pular o passo apaga os arquivos já gerados.
 */
async function runIntimateImage(db: DbRunner, job: Job, bible: Bible, storyId: string, step: Step): Promise<Executed> {
  const progress = step.result as unknown as IntimateImageProgress | null;
  const media = storage(MEDIA_BUCKET);
  // Leituras numa transação curta; a geração das imagens (Venice) e os uploads ficam fora dela.
  const prep = await db(async (tx) => {
    const scene = await intimateSceneOfJob(tx, job.id);
    if (!scene?.found) return null;
    const olds = await tx
      .select({ id: story_assets.id, path: story_assets.path })
      .from(story_assets)
      .where(and(eq(story_assets.story_id, storyId), eq(story_assets.kind, "intimate_image")));
    const [content] = await tx.select({ body: story_contents.body }).from(story_contents).where(eq(story_contents.story_id, storyId)).limit(1);
    const [sceneStep] = await tx
      .select({ result: generation_steps.result })
      .from(generation_steps)
      .where(and(eq(generation_steps.job_id, job.id), eq(generation_steps.kind, "scene_image"), eq(generation_steps.status, "done")))
      .limit(1);
    return { scene, olds, body: content?.body ?? "", sceneAssetId: (sceneStep?.result as { asset_id?: string } | null)?.asset_id };
  });
  if (!prep) {
    if (progress?.files) await removeQuietly(media, intimateProgressFiles(progress));
    return { result: { skipped: "A história não tem cena íntima: nenhuma imagem gerada." } };
  }
  const { scene, olds, sceneAssetId } = prep;
  const stripOlds = (text: string) => olds.reduce((b, o) => b.replace(new RegExp(`\\n*\\{\\{asset:${o.id}\\}\\}`, "gi"), ""), text);
  const baseBody = stripOlds(prep.body);
  const paragraphs = storyParagraphs(baseBody);
  const people = bible.characters.filter((c) => !scene.participants.length || scene.participants.includes(c.name));
  const subjects = people.map((c) => ({ name: c.name, age: c.age, visual: c.visual }));

  if (!progress?.plan) {
    // Onde cada imagem entra (no texto atual, sem as íntimas anteriores) e com que pose: decidido antes de gerar.
    const start = locateParagraph(paragraphs, scene.startAnchor, scene.start);
    const end = Math.max(start, locateParagraph(paragraphs, scene.endAnchor, scene.end));
    // Resultado antigo (sem `moments`) = 1 imagem; leve 1; média/intensa 1 por ato (sem atos: média 1, intensa 2).
    const moments = sceneMoments(scene).slice(0, Math.max(1, imageCount(scene.intensity, scene.acts ?? [])));
    const positions = intimateImageParagraphs({
      wanted: moments.map((m) => locateParagraph(paragraphs, m.anchor, m.paragraph)),
      start: start === -1 ? Math.floor(paragraphs.length * 0.6) : start,
      end: end === -1 ? paragraphs.length - 1 : end,
      total: paragraphs.length,
      sampleParagraphs: sampleParagraphCount(baseBody),
      sceneImageAfter: sceneAssetId ? paragraphBeforeAsset(baseBody, sceneAssetId) : -1,
    });
    if (!positions.length) throw new Error("A história é curta demais para posicionar a imagem íntima.");
    // Resultado antigo sem `pose` nos momentos: escolhe posições diferentes aqui (só as íntimas desta história).
    // Com os atos da cena, a pose combina com o ato de cada imagem.
    const poses = choosePoses({
      count: positions.length,
      requested: moments.map((m) => m.pose),
      people: subjects.length || undefined,
      preferred: preferredPosesForImages(scene.acts, positions.length, moments.map((m) => m.act)),
    });
    // Ato de cada imagem: o que a IA indicou (se é um dos atos da cena) ou o da posição da imagem (leve: o principal,
    // o primeiro). Com ele a geração busca as imagens de referência de pose do ato.
    const sceneActs = scene.acts ?? [];
    const plan = positions.map((after, i) => {
      const hinted = moments[i]?.act?.trim();
      const act = hinted && sceneActs.includes(hinted) ? hinted : actForImage(sceneActs, i, positions.length);
      return { after, prompt: moments[i]?.prompt || scene.imagePrompt, pose: poses[i], ...(moments[i]?.mood ? { mood: moments[i].mood } : {}), ...(act ? { act } : moments[i]?.act ? { act: moments[i].act } : {}), moment: i + 1 };
    });
    return { partial: true, result: { plan, files: {}, paragraphs: paragraphs.length } satisfies IntimateImageProgress };
  }

  const plan = progress.plan;
  const files = { ...(progress.files ?? {}) };
  const pending = plan.map((_, i) => i).filter((i) => !files[String(i)]);
  let spentUsd = 0;
  if (pending.length) {
    // Participante com menos de 21 anos (ou idade desconhecida): sem edição (o rosto do avatar seria a base), nem baixa os avatares.
    const avatars = qwenAgeAllowed(subjects) ? await loadIntimateAvatars(db, storyId, subjects.map((s) => s.name)) : null;
    // Referências de pose dos atos desta cena (uma sorteada por imagem; ato sem referência = como antes).
    const refPaths = await loadActReferencePaths(db, plan.map((p) => p.act));
    const era = await db((tx) => storyEra(tx, storyId));
    const queue = [...pending];
    const deadline = Date.now() + INTIMATE_SOFT_BUDGET_MS;
    const failures: { index: number; error: unknown }[] = [];
    const worker = async () => {
      for (let i = queue.shift(); i !== undefined; i = queue.shift()) {
        if (failures.length || Date.now() > deadline) return;
        const item = plan[i];
        try {
          // Seedream a partir dos avatares (sem avatar/idade: do zero); borrada/bloqueada/erro → Qwen Image 3 Pro.
          const poseReference = avatars ? await drawActReferenceImage(refPaths, item.act) : null;
          const generated = await generateIntimateImage({ scene: item.prompt, pose: poseDescription(item.pose), setting: settingWithEra(bible.setting, era), subjects, avatars, format: "wide", poseReference, palette: bible.art_direction, mood: item.mood, shot: compositionFor(i, "intimate", storySeed(storyId)) });
          spentUsd += generated.costUsd;
          const path = `${storyId}/intima-${randomUUID()}.${imageExt(generated.image.mime)}`;
          const { error } = await media.upload(path, Buffer.from(generated.image.base64, "base64"), { contentType: generated.image.mime });
          if (error) throw new Error("upload");
          files[String(i)] = { path, model: generated.model, fallback: generated.fallback, ...(generated.fallbackReason ? { fallbackReason: generated.fallbackReason } : {}) };
        } catch (e) {
          if (e instanceof IntimateImageError) spentUsd += e.costUsd;
          failures.push({ index: i, error: e });
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(INTIMATE_CONCURRENCY, queue.length) }, worker));
    const next: IntimateImageProgress = { ...progress, files };
    if (failures.length) {
      const { index, error } = failures[0];
      const label = plan.length > 1 ? `A imagem íntima ${index + 1} de ${plan.length}` : "A imagem íntima";
      if (!(error instanceof IntimateImageError) && !(error instanceof Error && error.message === "upload")) console.error("[intimate_image]", error);
      const message =
        error instanceof IntimateImageError
          ? error.kind === "blurred"
            ? `${label} veio borrada pela Venice no Seedream e no Qwen. Tente de novo ou pule este passo.`
            : error.kind === "blocked"
              ? `${label} foi bloqueada pela moderação da Venice no Seedream e no Qwen. Tente de novo ou pule este passo.`
              : `${label} não veio da Venice.`
          : error instanceof Error && error.message === "upload"
            ? `Falha ao salvar a imagem íntima${plan.length > 1 ? ` ${index + 1}` : ""}.`
            : publicErrorMessage(error, "Erro inesperado.");
      // As imagens prontas ficam guardadas no passo: "Tentar de novo" só gera as que faltam.
      throw new SpentError(message, spentUsd, next);
    }
    if (plan.some((_, i) => !files[String(i)])) return { partial: true, result: next, costUsd: spentUsd };
  }

  // Todas prontas: registra os assets e troca os marcadores no texto (tira os antigos, põe os novos; a contagem de
  // parágrafos ignora marcadores, então a ordem de inserção não muda a posição). Uma transação só.
  let created: { id: string; path: string; after: number; i: number }[];
  try {
    created = await db(async (tx) => {
      const rows = await tx
        .insert(story_assets)
        .values(plan.map((_, i) => ({ story_id: storyId, kind: "intimate_image" as const, path: files[String(i)].path, caption: null })))
        .returning({ id: story_assets.id, path: story_assets.path });
      const byPath = new Map(rows.map((r) => [r.path, r.id]));
      const list = plan.map((item, i) => ({ id: byPath.get(files[String(i)].path)!, path: files[String(i)].path, after: item.after, i }));
      const [current] = await tx.select({ body: story_contents.body }).from(story_contents).where(eq(story_contents.story_id, storyId)).limit(1);
      const body = list.reduce((b, c) => insertAssetAfterParagraph(b, c.id, c.after), stripOlds(current?.body ?? baseBody));
      await tx.update(story_contents).set({ body }).where(eq(story_contents.story_id, storyId));
      if (olds.length) await tx.delete(story_assets).where(inArray(story_assets.id, olds.map((o) => o.id)));
      return list;
    });
  } catch {
    throw new SpentError("Falha ao posicionar a imagem íntima no texto.", spentUsd, { ...progress, files });
  }
  if (olds.length) await removeQuietly(media, olds.map((o) => o.path));
  const images = created.map((c) => {
    const f = files[String(c.i)];
    const item = plan[c.i];
    return { asset_id: c.id, after_paragraph: c.after, moment: item.moment, model: f.model, fallback: f.fallback, ...(f.fallbackReason ? { fallbackReason: f.fallbackReason } : {}), pose: item.pose, ...(item.act ? { act: item.act } : {}) };
  });
  return {
    result: {
      // Compatibilidade: 1ª imagem nos campos antigos.
      asset_id: images[0].asset_id,
      after_paragraph: images[0].after_paragraph,
      images,
      paragraphs: progress.paragraphs ?? paragraphs.length,
      // Modelo que gerou a 1ª imagem; `models` traz o de cada uma; `fallbacks` quantas não saíram do Seedream editando
      // a partir dos avatares (geradas do zero ou pelo Qwen) e `qwenFallbacks` quantas o Qwen gerou.
      model: images[0].model,
      models: images.map((c) => c.model),
      fallbacks: images.filter((c) => c.fallback).length,
      qwenFallbacks: images.filter((c) => c.fallbackReason === "blurred" || c.fallbackReason === "blocked" || c.fallbackReason === "error").length,
    },
    costUsd: spentUsd,
  };
}

/** Pular um passo `intimate_image` que falhou: apaga os arquivos que ele já tinha gerado (nenhum vira órfão). */
export async function discardIntimateProgress(result: unknown) {
  await removeQuietly(storage(MEDIA_BUCKET), intimateProgressFiles(result));
}

/** Apaga arquivos do Storage sem derrubar o passo (o que falhar fica no log). */
async function removeQuietly(media: StorageBucket, paths: string[]) {
  if (!paths.length) return;
  try {
    const { error } = await media.remove(paths);
    if (error) console.error("[storage] não foi possível apagar arquivos antigos:", error.message);
  } catch (e) {
    console.error("[storage] não foi possível apagar arquivos antigos:", e instanceof Error ? e.message : e);
  }
}

/** Resultado do passo intimate_scene mais recente da história (de qualquer geração), ou null. */
async function latestIntimateScene(tx: Tx, storyId: string): Promise<IntimateScene | null> {
  const [data] = await tx
    .select({ result: generation_steps.result })
    .from(generation_steps)
    .innerJoin(generation_jobs, eq(generation_jobs.id, generation_steps.job_id))
    .where(and(eq(generation_steps.kind, "intimate_scene"), eq(generation_steps.status, "done"), eq(generation_jobs.story_id, storyId)))
    .orderBy(desc(generation_steps.finished_at))
    .limit(1);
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
async function resolveAmbiguousSpeakers(segments: NarrationSegment[], names: string[], model?: string, narrator?: string): Promise<number> {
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
    const { content, costUsd } = await chat(speakerPrompt(items, names, narrator), {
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
  /** Código de idioma enviado ao TTS (languages.tts_language do idioma narrado). */
  ttsLanguage?: string;
};

/** Entrega das falas das personagens no xAI (VENICE_TTS_CHARACTER_STYLE=plain desliga o <soft>). */
function characterStyle(): CharacterStyle {
  return process.env.VENICE_TTS_CHARACTER_STYLE === "plain" ? "plain" : "soft";
}

/** Plano da narração da história inteira: uma voz por personagem (modelos com vozes) ou voz única. */
async function planStoryNarration(db: DbRunner, storyId: string, opts: { intensity?: Intensity; textModel?: string; language?: string | null }) {
  const model = veniceModels.tts();
  // Leituras (e as vozes sugeridas, que são gravadas) numa transação curta; a IA que resolve falantes ambíguos roda depois.
  // `language` (tradução): o plano segue o texto ORIGINAL (cena, efeitos e falantes por índice de parágrafo) e fala o traduzido.
  const { originalBody, body, originalLanguage, ttsLanguage, analysis, cast, narratorName } = await db(async (tx) => {
    const [story] = await tx.select({ original_language: stories.original_language, point_of_view: stories.point_of_view }).from(stories).where(eq(stories.id, storyId)).limit(1);
    // 1ª pessoa: o "eu" do texto é a narradora (a personagem gravada na história).
    const [narratorRow] =
      story?.point_of_view === "first"
        ? await tx.select({ name: characters.name }).from(stories).innerJoin(characters, eq(characters.id, stories.narrator_character_id)).where(eq(stories.id, storyId)).limit(1)
        : [];
    const narratorName = narratorRow?.name;
    const originalLanguage = story?.original_language || "pt-BR";
    const target = opts.language ?? originalLanguage;
    const [lang] = await tx.select({ tts_language: languagesTable.tts_language }).from(languagesTable).where(eq(languagesTable.code, target)).limit(1);
    const [content] = await tx.select({ body: story_contents.body }).from(story_contents).where(eq(story_contents.story_id, storyId)).limit(1);
    const originalBody = content?.body ?? "";
    let body = originalBody;
    if (opts.language) {
      const [translated] = await tx
        .select({ body: story_translation_contents.body })
        .from(story_translation_contents)
        .where(and(eq(story_translation_contents.story_id, storyId), eq(story_translation_contents.language, opts.language)))
        .limit(1);
      body = translated?.body ?? "";
    }
    const ttsLanguage = lang?.tts_language || target;
    if (!plainTextForNarration(body) || !plainTextForNarration(originalBody)) return { originalBody, body, originalLanguage, ttsLanguage, analysis: null, cast: null, narratorName };
    const analysis = await latestIntimateScene(tx, storyId);
    const cast = isMultiVoiceModel(model) ? await ensureStoryVoices(tx, storyId, model) : null;
    return { originalBody, body, originalLanguage, ttsLanguage, analysis, cast, narratorName };
  });
  const text = plainTextForNarration(body);
  if (!text) throw new Error(opts.language ? "O texto traduzido ainda não existe. Traduza o texto antes de narrar." : "A história ainda não tem texto para narrar.");
  if (opts.language) {
    const check = checkTranslationAlignment(originalBody, body);
    if (!check.ok) throw new Error(`A tradução não acompanha o original (${check.message}). Refaça a tradução antes de narrar.`);
  }

  // Cena, efeitos e âncoras: sempre pelo texto original (as âncoras são trechos dele); na tradução valem os mesmos índices.
  const paragraphs = storyParagraphs(originalBody);
  const located = locateScene(analysis, paragraphs);
  const scene = located
    ? { ...located, startAnchor: anchorOf(paragraphs[located.start]), endAnchor: anchorOf(paragraphs[located.end]) }
    : null;
  if (!cast) {
    // Modelo de uma voz só: sem marcadores, a voz vem do .env.
    const requests = splitForTts(text, TTS_MAX_CHARS).map((chunk) => ({ voice: veniceModels.ttsVoice(), text: chunk }));
    return { model, requests, llmCost: 0, voices: [veniceModels.ttsVoice()], ambiguousLeft: 0, effects: 0, format: "mp3" as const, scene: null, ttsLanguage };
  }
  const people = cast.members.map((m) => ({ name: m.name, gender: m.gender }));
  const originalSegments = segmentForNarration(originalBody, people, originalLanguage, { narratorName });
  const llmCost = await resolveAmbiguousSpeakers(originalSegments, people.map((p) => p.name), opts.textModel, narratorName);
  const segments = opts.language ? segmentTranslationByParagraph(body, originalSegments, people, opts.language) : originalSegments;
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
    ttsLanguage,
  };
}

const partPath = (tmp: string, index: number, format: "wav" | "mp3" = "mp3") => `${tmp}/${String(index).padStart(5, "0")}.${format}`;
const LIST_PAGE = 1000;

/** Índices dos trechos já salvos na pasta temporária (o que já foi pago não é pedido de novo). */
async function savedPieces(media: StorageBucket, tmp: string, total: number, format: "wav" | "mp3"): Promise<Set<number>> {
  const saved = new Set<number>();
  const name = new RegExp(`^(\\d{5})\\.${format}$`);
  for (let offset = 0; ; offset += LIST_PAGE) {
    const { data, error } = await media.list(tmp, { limit: LIST_PAGE, offset });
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

async function saveMainScene(db: DbRunner, storyId: string, scene: MainScene) {
  try {
    await db((tx) => tx.update(story_contents).set({ main_scene: scene }).where(eq(story_contents.story_id, storyId)));
  } catch (e) {
    console.error("Não foi possível gravar a marcação da cena", pgErrorMessage(e));
  }
}

/**
 * Narração única da história, em lotes: 1ª chamada monta o plano (falantes + vozes); as seguintes narram
 * os trechos que ainda não estão no Storage (cada um é salvo assim que fica pronto, então uma falha ou
 * nova tentativa não paga de novo o que já foi narrado); a última junta tudo num MP3 só,
 * troca stories.narration_path (o áudio antigo é apagado), grava a duração e a marcação da cena em segundos.
 * xAI (formato "wav"): cada pedaço é aparado nas pontas e as pausas entre pedaços são as do plano (`gapAfter`),
 * com fade curto nas emendas; o MP3 final é codificado aqui (lib/audio/mp3-encode.ts).
 * Nenhuma transação fica aberta durante o TTS, o download ou o upload dos pedaços.
 */
async function runNarrationStep(db: DbRunner, settings: GenerationSettings, storyId: string, step: Step): Promise<Executed> {
  let progress = step.result as unknown as NarrationProgress | null;
  if (!progress?.plan) {
    const planned = await planStoryNarration(db, storyId, { intensity: settings.intensity, textModel: settings.textModel, language: step.language });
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
      ttsLanguage: planned.ttsLanguage,
    };
    return { partial: true, result: progress, costUsd: planned.llmCost };
  }

  const media = storage(MEDIA_BUCKET);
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
        speak: (r, timeoutMs) => speechWithRateLimit(r.text, { voice: r.voice, model, timeoutMs, format, language: progress.ttsLanguage }),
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
  const translated = step.language ?? null;
  const path = `${storyId}/${translated ? `${translated}/` : ""}narracao-${randomUUID().slice(0, 8)}.mp3`;
  const { error } = await media.upload(path, audio, { contentType: "audio/mpeg" });
  if (error) throw new Error("Falha ao salvar a narração.");
  const seconds = Math.round(mp3DurationSeconds(audio));

  let old: { narration_path: string | null } | undefined;
  try {
    old = await db(async (tx) => {
      if (translated) {
        const [found] = await tx
          .select({ narration_path: story_translations.narration_path })
          .from(story_translations)
          .where(and(eq(story_translations.story_id, storyId), eq(story_translations.language, translated)))
          .limit(1);
        if (!found) throw new Error("sem tradução");
        await tx
          .update(story_translations)
          .set({ narration_path: path, narration_seconds: seconds })
          .where(and(eq(story_translations.story_id, storyId), eq(story_translations.language, translated)));
        return found;
      }
      const [found] = await tx.select({ narration_path: stories.narration_path }).from(stories).where(eq(stories.id, storyId)).limit(1);
      await tx.update(stories).set({ narration_path: path, narration_seconds: seconds }).where(eq(stories.id, storyId));
      return found;
    });
  } catch {
    // O arquivo novo não ficou registrado em lugar nenhum: não deixa órfão.
    await media.remove([path]);
    throw new Error("Falha ao registrar a narração.");
  }
  await media.remove([...(old?.narration_path ? [old.narration_path] : []), ...paths]);

  // Marcação da cena em segundos (exata: o plano é quebrado no começo e depois do fim da cena).
  // Tradução: a cena (main_scene) é do original; só os segundos por parágrafo são deste idioma.
  const scene = progress.scene;
  const sceneSeconds = scene ? sceneSecondsFromTimings(progress.plan, timings, scene) : null;
  if (scene && !translated) {
    await saveMainScene(db, storyId, {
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

  if (translated) await saveTranslationParagraphSeconds(db, storyId, translated, { plan: progress.plan, timings, narrationSeconds: seconds });
  else await saveParagraphSeconds(db, storyId, { plan: progress.plan, timings, narrationSeconds: seconds });

  return {
    result: {
      language: translated,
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

// --- Tradução -------------------------------------------------------------------------------------------

/** Perfil de idioma (regras de escrita/diálogo) de um código de `languages`. */
async function profileFor(db: DbRunner, code: string) {
  const [row] = await db((tx) => tx.select({ name: languagesTable.name, native_name: languagesTable.native_name }).from(languagesTable).where(eq(languagesTable.code, code)).limit(1));
  return languageProfile(code, { name: row?.name ?? code, nativeName: row?.native_name ?? code });
}

const TRANSLATE_SOFT_BUDGET_MS = 150_000;

/** Progresso do passo translate_text: parágrafos já traduzidos (em ordem) e quantos trechos faltam. */
type TranslateProgress = { translated: string[]; chunksDone: number; chunksTotal: number; retries: number };

/**
 * Traduz o corpo inteiro para `step.language`, em trechos (cada chamada do passo traduz trechos até ~2,5 min; o progresso
 * fica em generation_steps.result). Cada trecho tem de voltar com o MESMO número de parágrafos (1 nova tentativa; depois
 * falha). No fim remonta sobre a estrutura do original (##, ---, {{asset}} idênticos), valida o alinhamento e grava
 * story_translations (source_hash = md5 do original) e story_translation_contents (rascunho; tempos da narração zerados).
 */
async function runTranslateText(db: DbRunner, settings: GenerationSettings, storyId: string, step: Step): Promise<Executed> {
  const language = step.language;
  if (!language) throw new Error("Passo de tradução sem idioma.");
  const { story, content, names, intensity } = await db(async (tx) => {
    const [story] = await tx.select({ original_language: stories.original_language }).from(stories).where(eq(stories.id, storyId)).limit(1);
    const [content] = await tx.select({ body: story_contents.body }).from(story_contents).where(eq(story_contents.story_id, storyId)).limit(1);
    const people = await tx
      .select({ name: characters.name })
      .from(story_characters)
      .innerJoin(characters, eq(characters.id, story_characters.character_id))
      .where(eq(story_characters.story_id, storyId));
    const { intensity } = await storyIntensity(tx, storyId);
    return { story, content, names: people.map((p) => p.name), intensity };
  });
  if (!story) throw new Error("História não encontrada.");
  if (language === story.original_language) throw new Error("Não dá para traduzir para o idioma original da história.");
  const original = content?.body ?? "";
  const paragraphs = translatableParagraphs(original);
  if (!paragraphs.length) throw new Error("A história ainda não tem texto para traduzir.");

  const [from, to] = await Promise.all([profileFor(db, story.original_language), profileFor(db, language)]);
  const ranges = chunkParagraphRanges(paragraphs, TRANSLATE_CHUNK_CHARS);
  const progress: TranslateProgress = (step.result as unknown as TranslateProgress | null) ?? { translated: [], chunksDone: 0, chunksTotal: ranges.length, retries: 0 };
  if (progress.chunksTotal !== ranges.length) {
    // O original mudou no meio do caminho: recomeça.
    progress.translated = [];
    progress.chunksDone = 0;
    progress.chunksTotal = ranges.length;
  }

  const startedAt = Date.now();
  let cost = 0;
  while (progress.chunksDone < ranges.length) {
    if (progress.chunksDone > 0 && Date.now() - startedAt > TRANSLATE_SOFT_BUDGET_MS) break;
    const [a, b] = ranges[progress.chunksDone];
    try {
      const done = await translateParagraphChunk({
        paragraphs: paragraphs.slice(a, b),
        from,
        to,
        intensity,
        names,
        chunk: [progress.chunksDone + 1, ranges.length],
        previousTail: progress.translated.slice(-2).join("\n\n") || undefined,
        model: settings.textModel,
        firstPerson: isFirstPerson(settings),
      });
      cost += done.costUsd;
      progress.translated.push(...done.paragraphs);
      progress.chunksDone++;
      if (done.retried) progress.retries++;
    } catch (e) {
      const spent = cost + (e instanceof TranslationMismatchError ? e.costUsd : 0);
      throw new SpentError(e instanceof Error ? e.message : "Falha ao traduzir o texto.", spent, progress);
    }
  }
  if (progress.chunksDone < ranges.length) return { partial: true, result: progress, costUsd: cost };

  const body = rebuildTranslatedBody(original, progress.translated);
  const check = body ? checkTranslationAlignment(original, body) : null;
  if (!body || !check?.ok) {
    throw new SpentError("A tradução não ficou alinhada ao original. Tente de novo.", cost, { ...progress, translated: [], chunksDone: 0 });
  }
  const sourceHash = createHash("md5").update(original).digest("hex");
  await db(async (tx) => {
    await tx
      .insert(story_translations)
      .values({ story_id: storyId, language, source_hash: sourceHash })
      .onConflictDoUpdate({ target: [story_translations.story_id, story_translations.language], set: { source_hash: sourceHash } });
    await tx
      .insert(story_translation_contents)
      .values({ story_id: storyId, language, body, paragraph_seconds: null })
      .onConflictDoUpdate({ target: [story_translation_contents.story_id, story_translation_contents.language], set: { body, paragraph_seconds: null } });
  });
  return {
    costUsd: cost,
    result: { language, paragraphs: paragraphs.length, chunks: ranges.length, retries: progress.retries, words: countWords(body), sourceHash },
  };
}

/** Título, chamada, sinopse e alt da capa no idioma de destino (rascunho; o admin pode editar). */
async function runTranslateMeta(db: DbRunner, settings: GenerationSettings, storyId: string, step: Step): Promise<Executed> {
  const language = step.language;
  if (!language) throw new Error("Passo de tradução sem idioma.");
  const [story] = await db((tx) =>
    tx
      .select({ title: stories.title, tagline: stories.tagline, synopsis: stories.synopsis, cover_alt: stories.cover_alt, original_language: stories.original_language })
      .from(stories)
      .where(eq(stories.id, storyId))
      .limit(1),
  );
  if (!story) throw new Error("História não encontrada.");
  if (language === story.original_language) throw new Error("Não dá para traduzir para o idioma original da história.");
  const [from, to] = await Promise.all([profileFor(db, story.original_language), profileFor(db, language)]);
  const { values, costUsd } = await translateFields({
    fields: { title: story.title, tagline: story.tagline ?? "", synopsis: story.synopsis ?? "", cover_alt: story.cover_alt ?? "" },
    from,
    to,
    context: "Título, chamada, sinopse e descrição da capa de uma história erótica para adultos.",
    model: settings.textModel,
    firstPerson: isFirstPerson(settings),
  });
  await db((tx) =>
    tx
      .insert(story_translations)
      .values({ story_id: storyId, language, title: values.title, tagline: values.tagline || null, synopsis: values.synopsis, cover_alt: values.cover_alt || null })
      .onConflictDoUpdate({
        target: [story_translations.story_id, story_translations.language],
        set: { title: values.title, tagline: values.tagline || null, synopsis: values.synopsis, cover_alt: values.cover_alt || null },
      }),
  );
  return { costUsd, result: { language, fields: Object.keys(values).filter((k) => values[k]) } };
}

// --- Modo ouvir: tempo por parágrafo e imagens extras ---------------------------------------------------

/**
 * Grava em story_contents.listen_plan o segundo de início de cada parágrafo, medido na montagem da narração
 * (`estimated: false`); as imagens do modo ouvir que já existem ficam. Sem como medir (plano sem parágrafos):
 * estimativa proporcional ao texto sobre a duração gravada (`estimated: true`).
 */
async function saveParagraphSeconds(
  db: DbRunner,
  storyId: string,
  o: { plan: readonly TtsRequest[]; timings: readonly { start: number; end: number }[]; narrationSeconds: number },
) {
  try {
    await db(async (tx) => {
      const [content] = await tx.select({ body: story_contents.body, listen_plan: story_contents.listen_plan }).from(story_contents).where(eq(story_contents.story_id, storyId)).limit(1);
      if (!content) return;
      const paragraphs = storyParagraphs(content.body);
      const exact = paragraphSecondsFromTimings(o.plan, o.timings, paragraphs.length, paragraphs);
      const paragraphSeconds = exact ?? estimateParagraphSeconds(paragraphs, o.narrationSeconds);
      const previous = parseListenPlan(content.listen_plan);
      const plan: ListenPlan = { images: previous?.images ?? [], paragraphSeconds, estimated: exact === null && paragraphSeconds !== null };
      await tx.update(story_contents).set({ listen_plan: plan }).where(eq(story_contents.story_id, storyId));
    });
  } catch (e) {
    console.error("Não foi possível gravar o tempo dos parágrafos", pgErrorMessage(e));
  }
}

/** Segundos de início de cada parágrafo na narração de uma TRADUÇÃO (story_translation_contents.paragraph_seconds). */
async function saveTranslationParagraphSeconds(
  db: DbRunner,
  storyId: string,
  language: string,
  o: { plan: readonly TtsRequest[]; timings: readonly { start: number; end: number }[]; narrationSeconds: number },
) {
  try {
    await db(async (tx) => {
      const [content] = await tx
        .select({ body: story_translation_contents.body })
        .from(story_translation_contents)
        .where(and(eq(story_translation_contents.story_id, storyId), eq(story_translation_contents.language, language)))
        .limit(1);
      if (!content) return;
      const paragraphs = storyParagraphs(content.body);
      const exact = paragraphSecondsFromTimings(o.plan, o.timings, paragraphs.length, paragraphs);
      const paragraphSeconds = exact ?? estimateParagraphSeconds(paragraphs, o.narrationSeconds);
      await tx
        .update(story_translation_contents)
        .set({ paragraph_seconds: paragraphSeconds })
        .where(and(eq(story_translation_contents.story_id, storyId), eq(story_translation_contents.language, language)));
    });
  } catch (e) {
    console.error("Não foi possível gravar o tempo dos parágrafos da tradução", pgErrorMessage(e));
  }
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
  /**
   * TODAS as imagens que a história já tem no modo ouvir, no parágrafo de cada uma: as do texto (`image` e
   * `intimate_image`) e as `listen_image` do listen_plan (listenInventory).
   */
  existing: number[];
  /** Das existentes, quantas estão no texto (cena e íntimas). */
  inText: number;
  /** Das existentes, quantas são extras do modo ouvir (`listen_image`). */
  listen: number;
  /** Imagens novas a gerar (meta − existentes); "Gerar mais imagens" ACRESCENTA essas (as atuais ficam). */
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
  /**
   * Cena íntima já ilustrada ato por ato (média/intensa com atos e uma `intimate_image` por ato no texto): as imagens
   * novas ficam fora dela e são todas de cena (não repetem os atos). null: as novas podem ser íntimas dentro da cena.
   */
  sceneCovered: { start: number; end: number } | null;
  estimatedCostUsd: number;
  hasListenPlan: boolean;
};

export async function listenImagesInfo(db: DbRunner, storyId: string): Promise<ListenImagesInfo> {
  return db((tx) => listenImagesInfoTx(tx, storyId));
}

async function listenImagesInfoTx(tx: Tx, storyId: string): Promise<ListenImagesInfo> {
  // Uma conexão atende uma consulta por vez: em sequência na mesma transação.
  const [story] = await tx
    .select({ narration_path: stories.narration_path, narration_seconds: stories.narration_seconds })
    .from(stories)
    .where(eq(stories.id, storyId))
    .limit(1);
  const [content] = await tx
    .select({ body: story_contents.body, listen_plan: story_contents.listen_plan, main_scene: story_contents.main_scene })
    .from(story_contents)
    .where(eq(story_contents.story_id, storyId))
    .limit(1);
  const assets = await tx.select({ id: story_assets.id, kind: story_assets.kind }).from(story_assets).where(eq(story_assets.story_id, storyId));
  const { intensity, textModel } = await storyIntensity(tx, storyId);
  const body = content?.body ?? "";
  const paragraphs = storyParagraphs(body);
  const narrationSeconds = story?.narration_path && story.narration_seconds ? story.narration_seconds : null;
  const minutes = narrationMinutes({ narrationSeconds, words: countWords(body) });
  // Tudo que o modo ouvir já mostra: as do texto E as extras (listen_image). Antes as extras ficavam de fora da conta.
  const inventory = listenInventory({ body, assets, listenPlan: content?.listen_plan });
  const existing = inventory.positions;
  const needed = paragraphs.length ? listenImagesNeeded(minutes, existing.length) : 0;
  // Cena principal: a da análise mais recente; história antiga sem análise usa a marcação gravada pela música/narração.
  const marked = resolveMainScene(content?.main_scene, paragraphs, null);
  const analysis = await latestIntimateScene(tx, storyId);
  const scene = locateScene(analysis, paragraphs) ?? (marked ? { start: marked.startParagraph, end: marked.endParagraph } : null);
  const sampleParagraphs = sampleParagraphCount(body);
  // Média/intensa com uma imagem íntima por ato já no texto: as novas não repetem os atos (ficam fora da cena, de cena).
  const acts = analysis?.acts ?? [];
  const sceneCovered = scene && imagesPerAct(intensity, acts) && inventory.intimateInText >= Math.min(MAX_ACTS, acts.length) ? scene : null;
  const slots = listenSlots({ count: needed, existing, total: paragraphs.length, weights: paragraphs.map((p) => p.length + 1), avoid: sceneCovered });
  const intimateAllowed = intensity !== "leve" && scene !== null && !sceneCovered;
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
    inText: inventory.inText.length,
    listen: inventory.listen.length,
    needed,
    slots,
    intensity,
    textModel,
    scene,
    sampleParagraphs,
    expectedIntimate,
    sceneCovered,
    estimatedCostUsd: listenImagesCostUsd(
      { count: needed, intimateCount: expectedIntimate },
      { image: veniceModels.image(), sceneImage: veniceModels.sceneImage(), intimateEdit: veniceModels.intimateEdit(), intimateImage: veniceModels.intimateImage() },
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
export async function createListenImagesJob(input: { storyId: string; userId: string }) {
  const db = viewerDb(input.userId);
  return db(async (tx) => {
    const [story] = await tx.select({ title: stories.title, target_minutes: stories.target_minutes }).from(stories).where(eq(stories.id, input.storyId)).limit(1);
    if (!story) throw new Error("História não encontrada.");
    await lockListenImages(tx, input.storyId);
    const open = await runningListenImagesJob(tx, input.storyId);
    const pending = open ? { id: open.id, settings: open.regenerate ? { regenerateImages: {} } : {} } : undefined;
    const info = await listenImagesInfoTx(tx, input.storyId);
    if (pending && (pending.settings as GenerationSettings | null)?.regenerateImages) {
      // "Refazer todas" em andamento: não é "gerar mais" (misturar os dois pisaria nas imagens).
      throw new Error("Já existe uma geração para refazer as imagens desta história. Espere terminar (ou cancele) antes de gerar mais imagens.");
    }
    if (pending) return { jobId: pending.id, reused: true, info };
    if (!info.hasText) throw new Error("A história ainda não tem texto.");
    if (info.needed <= 0) {
      throw new Error(`Esta história já tem imagens suficientes para o modo ouvir: ${listenTotalsText(info)}, meta ${info.target}.`);
    }

    const [withBible] = await tx
      .select({ bible: generation_jobs.bible })
      .from(generation_jobs)
      .where(and(eq(generation_jobs.story_id, input.storyId), isNotNull(generation_jobs.bible)))
      .orderBy(desc(generation_jobs.created_at))
      .limit(1);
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
      ...(await storyPovSettings(tx, input.storyId)),
    };
    const [job] = await tx
      .insert(generation_jobs)
      .values({
        story_id: input.storyId,
        created_by: input.userId,
        theme: `Imagens do modo ouvir: ${story.title}`,
        bible: withBible?.bible ?? null,
        settings: {
          ...settings,
          models: {
            text: settings.textModel,
            image: veniceModels.image(),
            sceneImage: veniceModels.sceneImage(),
            intimateEdit: veniceModels.intimateEdit(),
            intimateImage: veniceModels.intimateImage(),
          },
        },
      })
      .returning({ id: generation_jobs.id });
    await tx.insert(generation_steps).values({ job_id: job.id, position: 0, kind: "listen_images" });

    // Sem tempo por parágrafo (história antiga): grava a estimativa agora, sem renarrar.
    if (!info.hasListenPlan && info.narrationSeconds) {
      const plan: ListenPlan = { paragraphSeconds: estimateParagraphSeconds(info.paragraphs, info.narrationSeconds), estimated: true, images: [] };
      await tx.update(story_contents).set({ listen_plan: plan }).where(eq(story_contents.story_id, input.storyId));
    }
    return { jobId: job.id, reused: false, info };
  });
}

/** Elenco (nome, idade e aparência) para as imagens: bíblia da geração; senão, as personagens ligadas à história. */
async function listenCast(tx: Tx, bible: Bible | null, storyId: string) {
  if (bible?.characters?.length) {
    return { characters: bible.characters.map((c) => ({ name: c.name, age: c.age, visual: c.visual })), setting: bible.setting ?? "", palette: await storyPalette(tx, storyId, bible.art_direction), era: await storyEra(tx, storyId) };
  }
  const people = await tx
    .select({ name: characters.name, age: characters.age, visual: characters.visual, kind: characters.kind })
    .from(story_characters)
    .innerJoin(characters, eq(characters.id, story_characters.character_id))
    .where(eq(story_characters.story_id, storyId));
  const cast = people.filter((c) => c.kind === "individual").map((c) => ({ name: c.name, age: c.age ?? 30, visual: c.visual }));
  const context = await storySoundContext(tx, storyId);
  return { characters: cast, setting: context.setting || context.synopsis || "", palette: await storyPalette(tx, storyId), era: await storyEra(tx, storyId) };
}

/** Paleta da história: a da bíblia; senão a gravada em `stories.art_direction`; história antiga: vazia (paleta antiga). */
async function storyPalette(tx: Tx, storyId: string, fromBible?: string | null): Promise<string> {
  const own = cleanPalette(fromBible);
  if (own) return own;
  const [row] = await tx.select({ art: stories.art_direction }).from(stories).where(eq(stories.id, storyId)).limit(1);
  return cleanPalette(row?.art);
}

/** Deslocamento do sorteio de enquadramento por história (determinístico: o mesmo id sempre dá o mesmo começo). */
function storySeed(storyId: string): number {
  return [...storyId].reduce((n, ch) => (n * 31 + ch.charCodeAt(0)) % 997, 7);
}

/** Pedaços de um lote de imagens: concorrência e tempo (a ação do passo tem teto de 300 s). */
const LISTEN_BATCH = 6;
const LISTEN_CONCURRENCY = 3;
const LISTEN_SOFT_BUDGET_MS = 150_000;

/** Progresso do passo `listen_images` (generation_steps.result): o front-end lê `moments` e `generated` na falha. */
export type ListenProgress = {
  moments: ListenMoment[];
  minutes: number;
  /** Índice do momento → arquivo já salvo no Storage (retoma sem pagar de novo). */
  generated: Record<string, string>;
  /** Índice do momento → modelo que gerou a imagem (progresso antigo não tem). */
  generatedModels?: Record<string, string>;
  /**
   * Índice do momento → motivo de a imagem não sair da 1ª opção: íntimas "age"/"no_avatar" (geradas do zero) ou
   * "blurred"/"blocked"/"error" (o Qwen gerou); cenas: "blurred"/"blocked"/"error" (o Qwen gerou).
   */
  generatedFallbackReasons?: Record<string, string>;
  /** Modelo das cenas não íntimas na criação do passo (só informativo: a escolha é por imagem, o Seedream mais barato). */
  sceneModel: string;
  /** Modelo das íntimas geradas do zero na criação do passo (informativo). */
  intimateModel: string;
  /** Modelo das íntimas por edição a partir dos avatares na criação do passo (informativo). */
  intimateEditModel?: string;
  /**
   * true (desde dez/2026): as novas são ACRESCENTADAS às `listen_image` que a história já tem (a meta já desconta
   * as atuais). Progresso antigo (sem o campo): com todas prontas, troca as anteriores, como era.
   */
  append?: boolean;
};

/** Falha ao gravar as imagens do modo ouvir no banco (`stage`: assets ou plano). Nada fica gravado (transação). */
export class ListenCommitError extends Error {
  constructor(
    message: string,
    readonly stage: "assets" | "plan",
  ) {
    super(message);
    this.name = "ListenCommitError";
  }
}

/** Índices dos momentos que já têm imagem pronta no Storage, em ordem. */
export function generatedListenIndices(progress: (Pick<ListenProgress, "generated"> & { moments: readonly unknown[] }) | null | undefined): number[] {
  if (!progress?.moments || !progress.generated) return [];
  return progress.moments.map((_, i) => i).filter((i) => Boolean(progress.generated[String(i)]));
}

/**
 * Grava no banco as imagens do modo ouvir dos momentos `indices` (os que têm arquivo em `progress.generated`): linhas
 * `story_assets(kind='listen_image')` e `story_contents.listen_plan`, numa transação só (qualquer falha desfaz tudo).
 *  - Padrão (desde dez/2026, `replace: false`): MANTÉM as `listen_image` atuais (e as entradas delas no plano) e
 *    acrescenta as novas — "Gerar mais imagens" gera só o que falta para a meta, contando as atuais.
 *  - `replace: true` (progresso antigo, sem `append`) e todos os momentos prontos: troca as `listen_image` antigas pelas
 *    novas e apaga os arquivos antigos do Storage.
 *  - Só alguns prontos (modo parcial: "Salvar e continuar" / "Pular" depois de uma falha): sempre acrescenta.
 * Arquivos gerados que ficam de fora de `indices` são apagados do Storage (não aproveitados). Idempotente: um arquivo
 * que já virou asset não é registrado de novo. Não limpa os arquivos novos se a gravação falhar (quem chama decide:
 * o passo de geração apaga; as ações de salvar/pular deixam, porque o passo ainda os referencia). Lança
 * ListenCommitError.
 */
export async function commitListenImages(
  db: DbRunner,
  storyId: string,
  progress: Pick<ListenProgress, "moments" | "generated">,
  indices: number[],
  options: { replace?: boolean } = {},
): Promise<{ plan: ListenPlan; count: number; full: boolean; replaced: number; unused: number; inText: number; listen: number }> {
  const picked = [...new Set(indices)].filter((i) => Boolean(progress.moments[i]) && Boolean(progress.generated[String(i)])).sort((a, b) => a - b);
  if (!picked.length) throw new ListenCommitError("Nenhuma imagem pronta para salvar.", "assets");
  const full = progress.moments.every((_, i) => picked.includes(i));
  const replace = full && options.replace === true;
  const paths = picked.map((i) => progress.generated[String(i)]);
  const unusedPaths = Object.entries(progress.generated)
    .filter(([i]) => !picked.includes(Number(i)))
    .map(([, path]) => path);
  const media = storage(MEDIA_BUCKET);

  let stage: "assets" | "plan" = "assets";
  let registered: { olds: { id: string; path: string }[]; plan: ListenPlan; inText: number };
  try {
    registered = await db(async (tx) => {
      const olds = await tx
        .select({ id: story_assets.id, path: story_assets.path })
        .from(story_assets)
        .where(and(eq(story_assets.story_id, storyId), eq(story_assets.kind, "listen_image")));
      // Já registradas numa tentativa anterior (o passo não chegou a ser atualizado): não duplica.
      const known = new Map(olds.filter((o) => paths.includes(o.path)).map((o) => [o.path, o.id]));
      const fresh = paths.filter((path) => !known.has(path));
      if (fresh.length) {
        const rows = await tx
          .insert(story_assets)
          .values(fresh.map((path) => ({ story_id: storyId, kind: "listen_image" as const, path, caption: null })))
          .returning({ id: story_assets.id, path: story_assets.path });
        for (const r of rows) known.set(r.path, r.id);
      }
      stage = "plan";
      const [content] = await tx.select({ body: story_contents.body, listen_plan: story_contents.listen_plan }).from(story_contents).where(eq(story_contents.story_id, storyId)).limit(1);
      const paragraphs = storyParagraphs(content?.body ?? "");
      const previous = parseListenPlan(content?.listen_plan);
      let paragraphSeconds = previous?.paragraphSeconds ?? null;
      let estimated = previous?.estimated ?? false;
      if (!paragraphSeconds || paragraphSeconds.length !== paragraphs.length) {
        const [story] = await tx
          .select({ narration_path: stories.narration_path, narration_seconds: stories.narration_seconds })
          .from(stories)
          .where(eq(stories.id, storyId))
          .limit(1);
        paragraphSeconds = story?.narration_path && story.narration_seconds ? estimateParagraphSeconds(paragraphs, story.narration_seconds) : null;
        estimated = paragraphSeconds !== null;
      }
      const added = picked.map((i) => {
        const m = progress.moments[i];
        return { assetId: known.get(progress.generated[String(i)])!, paragraph: m.paragraph, intimate: m.kind === "intimate", ...(m.kind === "intimate" && m.pose ? { pose: m.pose } : {}) };
      });
      // Acrescentar: as anteriores continuam (só as que ainda existem como asset); trocar: só as novas.
      const kept = replace ? [] : (previous?.images ?? []).filter((img) => olds.some((o) => o.id === img.assetId) && !added.some((a) => a.assetId === img.assetId));
      const plan: ListenPlan = { paragraphSeconds, estimated, images: [...kept, ...added].sort((a, b) => a.paragraph - b.paragraph) };
      await tx.update(story_contents).set({ listen_plan: plan }).where(eq(story_contents.story_id, storyId));
      const replaced = replace ? olds.filter((o) => !paths.includes(o.path)) : [];
      if (replaced.length) await tx.delete(story_assets).where(inArray(story_assets.id, replaced.map((o) => o.id)));
      // Imagens do texto (cena e íntimas), para o total "no modo ouvir" do resultado do passo.
      const textAssets = await tx.select({ id: story_assets.id, kind: story_assets.kind }).from(story_assets).where(eq(story_assets.story_id, storyId));
      const inText = listenInventory({ body: content?.body ?? "", assets: textAssets, listenPlan: null }).inText.length;
      return { olds: replaced, plan, inText };
    });
  } catch {
    throw new ListenCommitError(stage === "assets" ? "Falha ao registrar as imagens do modo ouvir." : "Falha ao gravar o plano do modo ouvir.", stage);
  }
  const { olds, plan, inText } = registered;
  const stale = [...olds.map((o) => o.path), ...unusedPaths];
  if (stale.length) await media.remove(stale);
  return { plan, count: picked.length, full, replaced: olds.length, unused: unusedPaths.length, inText, listen: plan.images.length };
}

/**
 * "Salvar e continuar" / "Pular" num passo `listen_images` que falhou: grava as imagens que ficaram prontas
 * (commit parcial: mantém as antigas) e devolve o resultado do passo `{ count, failed, … }`. Sem nenhuma pronta, devolve
 * null (nada a salvar). Lança ListenCommitError se o banco falhar (as imagens continuam no passo; nada se perde).
 */
export async function savePartialListenImages(db: DbRunner, storyId: string, progress: ListenProgress | RegenProgress | null): Promise<{ count: number; failed: number; result: Record<string, unknown> } | null> {
  const ready = generatedListenIndices(progress);
  if (!progress || !ready.length) return null;
  // "Refazer todas": cada imagem pronta JÁ trocou o arquivo antigo na hora, então não há nada a gravar: só resume.
  if (isRegenProgress(progress)) {
    const failed = progress.moments.length - ready.length;
    return { count: ready.length, failed, result: { regenerated: true, partial: true, redone: ready.length, failed, total: progress.moments.length, intimate: ready.filter((i) => progress.moments[i].intimate).length } };
  }
  const { plan, count, inText, listen } = await commitListenImages(db, storyId, progress, ready);
  const failed = progress.moments.length - ready.length;
  return {
    count,
    failed,
    result: {
      count,
      failed,
      partial: true,
      // Total no modo ouvir depois de salvar (o painel da história mostra o mesmo número): texto + extras.
      inText,
      listen,
      total: inText + listen,
      images: plan.images,
      intimate: plan.images.filter((i) => i.intimate).length,
      converted: progress.moments.filter((m) => m.converted).length,
      minutes: progress.minutes,
      moments: ready.map((i) => progress.moments[i]),
      ...listenModelSummary(progress),
    },
  };
}

/**
 * Resumo dos modelos usados nas imagens geradas do modo ouvir (resultado do passo): `models` (por imagem),
 * `intimateByEdit` (Seedream a partir dos avatares), `intimateByFallback` (o Qwen gerou), `intimateFallbackByAge`
 * (geradas do zero por idade < 21), `intimateNoAvatar` (do zero por falta de avatar), `sceneByFallback` (cenas pelo Qwen).
 */
function listenModelSummary(progress: ListenProgress) {
  const reasons = progress.generatedFallbackReasons ?? {};
  const done = progress.moments.map((m, i) => ({ kind: m.kind, reason: reasons[String(i)], ok: Boolean(progress.generated[String(i)]) })).filter((m) => m.ok);
  const intimate = done.filter((m) => m.kind === "intimate");
  const qwen = (r?: string) => r === "blurred" || r === "blocked" || r === "error";
  return {
    sceneModel: progress.sceneModel,
    intimateModel: progress.intimateModel,
    intimateEditModel: progress.intimateEditModel ?? veniceModels.intimateEdit(),
    models: Object.values(progress.generatedModels ?? {}),
    intimateByEdit: intimate.filter((m) => !m.reason).length,
    intimateByFallback: intimate.filter((m) => qwen(m.reason)).length,
    intimateFallbackByAge: intimate.filter((m) => m.reason === "age").length,
    intimateNoAvatar: intimate.filter((m) => m.reason === "no_avatar").length,
    sceneByFallback: done.filter((m) => m.kind !== "intimate" && qwen(m.reason)).length,
  };
}

/** Texto curto da falha do passo, sem jargão técnico: o que ficou pronto, o que falhou e (se útil) por quê. */
export function listenImagesFailureMessage(o: { generated: number; total: number; failed: number; reason?: string }): string {
  const failed = o.failed === 1 ? "1 falhou" : `${o.failed} falharam`;
  return `Geradas ${o.generated} de ${o.total} imagens do modo ouvir; ${failed}.${o.reason ? ` ${o.reason}` : ""}`;
}

/** Motivo da falha em palavras simples (nada de status, JSON ou nome de modelo); vazio quando não há o que dizer. */
function listenFailureReason(e: unknown): string {
  if (e instanceof VeniceBlurredError || ((e instanceof IntimateImageError || e instanceof SceneImageError) && e.blurred)) return "A Venice borrou a imagem duas vezes.";
  if ((e instanceof IntimateImageError || e instanceof SceneImageError) && e.kind === "blocked") return "A moderação da Venice bloqueou a imagem duas vezes.";
  if (e instanceof VeniceError && [401, 402, 422, 429, 503].includes(e.status)) return e.message;
  return "";
}

/**
 * Imagens do modo ouvir (1:1), ~1 por minuto da narração (mínimo 3) contando as que já existem. Uma chamada de
 * texto escolhe os momentos (espalhados, crescentes; `intimate` só dentro da cena principal e só na média/
 * intensa — o servidor converte o resto em `scene`; cada íntima ganha uma posição diferente do catálogo); depois cada
 * imagem é gerada em lotes (cena: generateSceneImage — Seedream, com o Qwen Image 3 Pro se falhar; íntima:
 * generateIntimateImage — Seedream a partir dos avatares, Qwen se falhar — e as MESMAS regras da imagem íntima). Os arquivos vão para o Storage conforme
 * ficam prontos (uma nova tentativa não paga de novo), mas os `story_assets` e o `listen_plan` só são gravados DEPOIS
 * de todas geradas (commitListenImages); falhou no meio: as `listen_image` antigas ficam, o progresso (`generated`) fica
 * no passo e o custo gasto entra no job. O admin escolhe tentar de novo, salvar o que ficou pronto e continuar
 * (saveAndContinueListenImages) ou pular (que também salva as prontas). Regerar troca as anteriores.
 */
async function runListenImages(db: DbRunner, job: Job, bible: Bible | null, settings: GenerationSettings, storyId: string, step: Step): Promise<Executed> {
  // "Refazer todas as imagens": outro caminho (troca o arquivo de cada imagem que já existe, não acrescenta).
  if (settings.regenerateImages) return runRegenerateImages(db, bible, settings, storyId, step);
  let progress = step.result as unknown as ListenProgress | null;
  const media = storage(MEDIA_BUCKET);

  if (!progress?.moments) {
    const { info, cast, scene: sceneRow } = await db(async (tx) => {
      const info = await listenImagesInfoTx(tx, storyId);
      if (!info.hasText || info.needed <= 0) return { info, cast: null, scene: null };
      return { info, cast: await listenCast(tx, bible, storyId), scene: await latestIntimateScene(tx, storyId) };
    });
    if (!info.hasText) throw new Error("A história ainda não tem texto.");
    if (info.needed <= 0 || !cast) return { result: { skipped: `Já há imagens suficientes: ${listenTotalsText(info)}, meta ${info.target}.`, inText: info.inText, listen: info.listen } };
    const { characters: people, setting } = cast;
    const narrator = await narratorNameOf(db, storyId, settings, bible);
    const intensity = settings.intensity ?? info.intensity;
    const clip = (t: string) => (t.length > INTIMATE_PARAGRAPH_CLIP ? t.slice(0, INTIMATE_PARAGRAPH_CLIP) + "…" : t);
    // Posições já usadas nas imagens íntimas da cena principal (as do modo ouvir saem diferentes delas).
    const usedPoses = sceneMoments(sceneRow ?? noScene(intensity))
      .map((m) => m.pose)
      .filter((p): p is string => Boolean(p));
    const participants = sceneRow?.participants?.length ?? 0;
    const { content: answer, costUsd } = await chat(
      listenMomentsPrompt({
        narrator,
        paragraphs: info.paragraphs.map(clip),
        characters: people,
        setting,
        intensity,
        targets: info.slots,
        // Cena já ilustrada ato por ato: as novas não entram nela nem são íntimas.
        scene: info.sceneCovered ? null : info.scene,
        sceneCovered: info.sceneCovered,
        existing: info.existing,
        sampleParagraphs: info.sampleParagraphs,
        usedPoses,
        acts: sceneRow?.acts,
        menage: participants >= MENAGE_PEOPLE,
      }),
      { jsonSchema: listenMomentsSchema, maxTokens: 800 + 190 * info.needed, temperature: 0.5, model: settings.textModel, disableThinking: true },
    );
    let moments: ListenMoment[];
    try {
      moments = normalizeListenMoments(parseJsonLoose(answer), {
        count: info.needed,
        total: info.paragraphs.length,
        existing: info.existing,
        intensity,
        scene: info.sceneCovered ? null : info.scene,
        avoid: info.sceneCovered,
        sampleParagraphs: info.sampleParagraphs,
        weights: info.paragraphs.map((p) => p.length + 1),
        usedPoses,
        people: participants || undefined,
        preferredPoses: posesForActs(sceneRow?.acts),
      });
    } catch (e) {
      throw new SpentError(publicErrorMessage(e, "Resposta da IA inválida."), costUsd);
    }
    progress = {
      moments,
      minutes: info.minutes,
      generated: {},
      generatedModels: {},
      sceneModel: veniceModels.sceneImage(),
      intimateModel: veniceModels.intimateImage(),
      intimateEditModel: veniceModels.intimateEdit(),
      append: true,
    };
    return { partial: true, result: progress, costUsd };
  }

  const { cast, sceneRow } = await db(async (tx) => ({ cast: await listenCast(tx, bible, storyId), sceneRow: await latestIntimateScene(tx, storyId) }));
  const { characters: castPeople, setting: placeOnly, palette, era } = cast;
  // Época na frente do cenário: vale para a cena (storySetting) e para as íntimas.
  const setting = settingWithEra(placeOnly, era);
  const narrator = await narratorNameOf(db, storyId, settings, bible);
  const people = castPeople.filter((c) => !sceneRow?.participants?.length || sceneRow.participants.includes(c.name));
  const subjects = (people.length ? people : castPeople).map((c) => ({ name: c.name, age: c.age, visual: c.visual }));
  const generated = { ...progress.generated };
  const generatedModels = { ...(progress.generatedModels ?? {}) };
  const generatedFallbackReasons = { ...(progress.generatedFallbackReasons ?? {}) };
  const pending = progress.moments.map((_, i) => i).filter((i) => !generated[String(i)]);
  const queue = pending.slice(0, LISTEN_BATCH);
  // Avatares dos participantes (imagens base do Qwen), lidos uma vez só se este lote tem imagem íntima.
  const avatars = queue.some((i) => progress!.moments[i].kind === "intimate") && qwenAgeAllowed(subjects) ? await loadIntimateAvatars(db, storyId, subjects.map((s) => s.name)) : null;
  // Trecho do texto ao redor de cada momento: se a IA não disse quem aparece, vale quem o trecho cita.
  const storyBody = queue.some((i) => progress!.moments[i].kind === "scene")
    ? ((await db((tx) => tx.select({ body: story_contents.body }).from(story_contents).where(eq(story_contents.story_id, storyId)).limit(1)))[0]?.body ?? "")
    : "";
  const storyParas = storyParagraphs(storyBody);
  const listenRefPaths = avatars ? await loadActReferencePaths(db, sceneRow?.acts ?? []) : undefined;
  let sceneUsd = 0;
  let intimateUsd = 0;
  const failures: { index: number; error: Error }[] = [];

  if (pending.length) {
    const deadline = Date.now() + LISTEN_SOFT_BUDGET_MS;
    const worker = async () => {
      for (let i = queue.shift(); i !== undefined; i = queue.shift()) {
        if (failures.length || Date.now() > deadline) return;
        const moment = progress!.moments[i];
        const intimate = moment.kind === "intimate";
        try {
          let image: { base64: string; mime: string } | undefined;
          let modelUsed: string;
          let fallbackReason: string | undefined;
          if (intimate) {
            // Seedream a partir dos avatares (sem avatar/idade: do zero); borrada/bloqueada/erro: Qwen. Falhou nos dois: falha.
            // Referência de pose: o ato da imagem vem da pose (primeiro ato da cena que a usa).
            const poseReference = avatars ? await drawActReferenceImage(listenRefPaths, actForPose(sceneRow?.acts, moment.pose)) : null;
            const r = await generateIntimateImage({
              scene: moment.prompt,
              pose: poseDescription(moment.pose),
              setting,
              subjects,
              avatars,
              poseReference,
              format: "square",
              palette,
              mood: moment.mood,
              shot: compositionFor(i + 1, "intimate", storySeed(storyId)),
            });
            intimateUsd += r.costUsd;
            image = r.image;
            modelUsed = r.model;
            fallbackReason = r.fallbackReason;
          } else {
            // Quem aparece, a roupa e o lugar/hora vêm da passagem do texto (momento da IA + trecho ao redor).
            const passage = storyParas.slice(Math.max(0, moment.paragraph - 1), moment.paragraph + 2).join("\n");
            const look = buildSceneLook({ characters: moment.characters, outfit: moment.outfit, place: moment.place, props: moment.props, mood_light: moment.mood }, castPeople, passage, narrator);
            const prompt = sceneImagePrompt(
              `${sanitizeIntimateScene(moment.prompt)}${moment.converted ? ", both fully clothed in outfits that fit the place and time, tender and romantic, no nudity" : ""}`,
              { characters: castPeople, setting, art_direction: palette, era },
              "square",
              { ...look, shot: compositionFor(i + 1, "scene", storySeed(storyId)) },
            );
            // Seedream mais barato; borrada/bloqueada/erro: Qwen Image 3 Pro. Falhou nos dois: falha (custo somado).
            const result = await generateSceneImage(prompt, { aspect: "1:1" });
            sceneUsd += result.costUsd;
            image = result.image;
            modelUsed = result.model;
            fallbackReason = result.fallbackReason;
          }
          if (!image) throw new Error(`A imagem ${i + 1} do modo ouvir não veio da Venice.`);
          const path = `${storyId}/ouvir-${randomUUID()}.${imageExt(image.mime)}`;
          const { error } = await media.upload(path, Buffer.from(image.base64, "base64"), { contentType: image.mime });
          if (error) throw new Error(`Falha ao salvar a imagem ${i + 1} do modo ouvir.`);
          generated[String(i)] = path;
          generatedModels[String(i)] = modelUsed;
          if (fallbackReason) generatedFallbackReasons[String(i)] = fallbackReason;
        } catch (e) {
          if (e instanceof IntimateImageError) intimateUsd += e.costUsd;
          if (e instanceof SceneImageError) sceneUsd += e.costUsd;
          failures.push({ index: i, error: e instanceof Error ? e : new Error("Erro inesperado.") });
        }
      }
    };
    await Promise.all(Array.from({ length: Math.min(LISTEN_CONCURRENCY, queue.length) }, worker));
  }

  const costUsd = sceneUsd + intimateUsd;
  const next: ListenProgress = { ...progress, generated, generatedModels, generatedFallbackReasons };
  if (failures.length) {
    const first = failures[0].error;
    console.error("[listen_images] falha ao gerar imagem:", first);
    const message = listenImagesFailureMessage({
      generated: generatedListenIndices(next).length,
      total: progress.moments.length,
      failed: failures.length,
      reason: listenFailureReason(first),
    });
    throw new SpentError(message, costUsd, next);
  }
  if (progress.moments.some((_, i) => !generated[String(i)])) return { partial: true, result: next, costUsd };

  // Todas geradas: só agora registra os assets e o plano, e troca as imagens anteriores do modo ouvir (transação).
  // Se qualquer parte falhar, nenhuma linha fica registrada e os arquivos novos são removidos.
  let committed: Awaited<ReturnType<typeof commitListenImages>>;
  try {
    committed = await commitListenImages(db, storyId, next, generatedListenIndices(next), { replace: progress.append !== true });
  } catch (e) {
    await media.remove(progress.moments.map((_, i) => generated[String(i)]));
    throw new SpentError(e instanceof ListenCommitError ? e.message : "Falha ao registrar as imagens do modo ouvir.", costUsd, { ...next, generated: {}, generatedModels: {} });
  }
  const { plan } = committed;
  return {
    result: {
      images: plan.images,
      // `count` = imagens NOVAS salvas nesta geração; `total` = tudo que o modo ouvir mostra agora (o mesmo número do
      // painel "Imagens do modo ouvir" da história): `inText` (cena e íntimas, no texto) + `listen` (extras).
      count: committed.count,
      inText: committed.inText,
      listen: committed.listen,
      total: committed.inText + committed.listen,
      intimate: plan.images.filter((i) => i.intimate).length,
      converted: progress.moments.filter((m) => m.converted).length,
      minutes: progress.minutes,
      // Os momentos (descrição, roupa, lugar, cor/luz, pose) ficam no resultado: "Editar imagem" e "Refazer imagem" os leem depois.
      moments: progress.moments,
      ...listenModelSummary(next),
    },
    costUsd,
  };
}

// --- Refazer imagens do modo ouvir ("Refazer imagem" e "Refazer todas") -----------------------------------------------
//
// Refazer = gerar DE NOVO a imagem pelo mesmo caminho da geração original (mesma descrição do momento, personagens
// presentes, roupa, lugar, paleta e `mood_light`, atos e pose nas íntimas, modelos e fallbacks: Seedream e, se borrar,
// bloquear ou der erro, Qwen Image 3 Pro) e TROCAR só o arquivo do mesmo `story_assets` (o `assetId` e a posição no
// texto/modo ouvir não mudam). O enquadramento muda a cada vez (`salt`). O arquivo antigo só é apagado depois de o novo
// estar gravado: uma falha deixa a imagem como estava. Regras puras em lib/ai/image-regen.ts.

/** Trava transacional por história para criar/gravar imagens do modo ouvir sem corrida (some no commit/rollback). */
export async function lockListenImages(tx: Tx, storyId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"listen-images:" + storyId}))`);
}

/**
 * Há geração de imagens do modo ouvir EM ABERTO nesta história (gerar mais ou refazer todas)? Conta o job `running` e
 * também o `failed` que ainda tem passo pendente/falho (dá para "Tentar de novo": refaria as pendentes). Quem encerra o
 * job (Pular, Salvar as prontas e continuar, Cancelar) libera; job `failed` sem passo aberto não bloqueia.
 */
export async function runningListenImagesJob(tx: Tx, storyId: string): Promise<{ id: string; regenerate: boolean } | null> {
  const jobs = await tx
    .select({ id: generation_jobs.id, status: generation_jobs.status, settings: generation_jobs.settings })
    .from(generation_jobs)
    .where(and(eq(generation_jobs.story_id, storyId), inArray(generation_jobs.status, ["running", "failed"])))
    .orderBy(desc(generation_jobs.created_at));
  const candidates = jobs.filter((j) => (j.settings as { listenImagesOnly?: boolean } | null)?.listenImagesOnly);
  const failedIds = candidates.filter((j) => j.status === "failed").map((j) => j.id);
  const withOpenStep = new Set<string>();
  if (failedIds.length) {
    const open = await tx
      .select({ job_id: generation_steps.job_id })
      .from(generation_steps)
      .where(and(inArray(generation_steps.job_id, failedIds), inArray(generation_steps.status, ["pending", "waiting", "running", "failed"])));
    for (const o of open) withOpenStep.add(o.job_id);
  }
  const found = candidates.find((j) => j.status === "running" || withOpenStep.has(j.id));
  return found ? { id: found.id, regenerate: Boolean((found.settings as GenerationSettings | null)?.regenerateImages) } : null;
}

type RegenBase = { paragraphs: string[]; layout: ReturnType<typeof layoutListenImages>; recipes: ImageRecipe[] };

/** Imagens da história em ordem de aparição e a receita de cada uma, lidas dos passos da geração (só leitura, como o admin). */
async function loadRegenBase(tx: Tx, storyId: string): Promise<RegenBase> {
  const [content] = await tx.select({ body: story_contents.body, listen_plan: story_contents.listen_plan }).from(story_contents).where(eq(story_contents.story_id, storyId)).limit(1);
  const body = content?.body ?? "";
  const assets = await tx
    .select({ id: story_assets.id, kind: story_assets.kind, path: story_assets.path })
    .from(story_assets)
    .where(and(eq(story_assets.story_id, storyId), inArray(story_assets.kind, ["image", "intimate_image", "listen_image"])));
  const plan = parseListenPlan(content?.listen_plan);
  const layout = layoutListenImages(body, assets, plan?.images ?? []);
  const paragraphs = storyParagraphs(body);
  if (!layout.length) return { paragraphs, layout, recipes: [] };
  const jobs = await tx.select({ id: generation_jobs.id, bible: generation_jobs.bible, settings: generation_jobs.settings }).from(generation_jobs).where(eq(generation_jobs.story_id, storyId)).orderBy(asc(generation_jobs.created_at));
  const steps = jobs.length
    ? await tx
        .select({ job_id: generation_steps.job_id, kind: generation_steps.kind, part_number: generation_steps.part_number, result: generation_steps.result })
        .from(generation_steps)
        .where(and(inArray(generation_steps.job_id, jobs.map((j) => j.id)), inArray(generation_steps.kind, ["part_text", "scene_image", "intimate_scene", "intimate_image", "listen_images"]), eq(generation_steps.status, "done")))
    : [];
  return { paragraphs, layout, recipes: buildImageRecipes(layout, jobs, steps, plan) };
}

export type RegenerateImagesInfo = {
  /** Imagens que a história tem hoje (cena, íntimas e extras do modo ouvir). */
  count: number;
  sceneCount: number;
  intimateCount: number;
  /** Quantas não têm rastro da geração (precisam de uma chamada à IA de texto para descrever o momento). */
  withoutTrace: number;
  /** US$ por imagem de cena / íntima (referência; o Qwen, 2ª opção, só aparece no custo real). */
  sceneUsd: number;
  intimateUsd: number;
  /** US$ da chamada de texto das imagens sem rastro (0 se todas têm). */
  describeUsd: number;
  /** US$ de refazer todas: o valor que a confirmação compara. */
  totalUsd: number;
  /** Cada imagem em ordem de aparição, com o custo de refazer só ela (inclui a descrição se faltar rastro). */
  images: { assetId: string; kind: ImageRecipe["kind"]; intimate: boolean; paragraph: number; needsDescription: boolean; unitUsd: number }[];
  /** Geração de imagens do modo ouvir em andamento nesta história (gerar mais ou refazer todas), se houver. */
  running: { id: string; regenerate: boolean } | null;
};

const round4 = (n: number) => Math.round(n * 10000) / 10000;

/** Quanto custa refazer as imagens da história (estimativa; não cria nada). */
export async function regenerateImagesInfo(db: DbRunner, storyId: string): Promise<RegenerateImagesInfo> {
  const { recipes, running } = await db(async (tx) => ({ recipes: (await loadRegenBase(tx, storyId)).recipes, running: await runningListenImagesJob(tx, storyId) }));
  const models = { sceneImage: veniceModels.sceneImage(), intimateEdit: veniceModels.intimateEdit(), intimateImage: veniceModels.intimateImage() };
  const intimateCount = recipes.filter((r) => r.intimate).length;
  const sceneCount = recipes.length - intimateCount;
  const withoutTrace = recipes.filter((r) => !r.description).length;
  const sceneUsd = round4(regenerateImageUnitCostUsd(false, models));
  const intimateUsd = round4(regenerateImageUnitCostUsd(true, models));
  return {
    count: recipes.length,
    sceneCount,
    intimateCount,
    withoutTrace,
    sceneUsd,
    intimateUsd,
    describeUsd: withoutTrace ? REGENERATE_DESCRIBE_USD : 0,
    totalUsd: round4(regenerateImagesCostUsd({ scene: sceneCount, intimate: intimateCount, describe: withoutTrace > 0 }, models)),
    images: recipes.map((r) => ({
      assetId: r.assetId,
      kind: r.kind,
      intimate: r.intimate,
      paragraph: r.paragraph,
      needsDescription: !r.description,
      unitUsd: round4(regenerateImageUnitCostUsd(r.intimate, models) + (r.description ? 0 : REGENERATE_DESCRIBE_USD)),
    })),
    running,
  };
}

/** Já existe uma geração de imagens do modo ouvir em andamento e o pedido não pode seguir (gerar mais ou outra refeita). */
export class ListenImagesBusyError extends Error {
  constructor(readonly jobId: string) {
    super("Já existe uma geração de imagens em andamento nesta história. Espere terminar (ou cancele) antes de refazer as imagens.");
    this.name = "ListenImagesBusyError";
  }
}

/**
 * "Refazer todas as imagens": cria o job com UM passo `listen_images` em modo `regenerateImages` e devolve o `jobId`
 * (a tela leva a /admin/gerar/<jobId>, que roda o passo em lotes). Já existe um job de refazer em andamento: devolve o
 * mesmo (`reused`). Já existe um "gerar mais imagens" em andamento: lança ListenImagesBusyError (dois jobs de imagens na
 * mesma história se pisariam). Sem imagens: lança Error. O custo é conferido por quem chama (confirmedCostUsd).
 */
export async function createRegenerateImagesJob(input: { storyId: string; userId: string; instruction: string }) {
  const db = viewerDb(input.userId);
  return db(async (tx) => {
    const [story] = await tx.select({ title: stories.title, target_minutes: stories.target_minutes }).from(stories).where(eq(stories.id, input.storyId)).limit(1);
    if (!story) throw new Error("História não encontrada.");
    await lockListenImages(tx, input.storyId);
    const running = await runningListenImagesJob(tx, input.storyId);
    if (running?.regenerate) return { jobId: running.id, reused: true };
    if (running) throw new ListenImagesBusyError(running.id);
    const base = await loadRegenBase(tx, input.storyId);
    if (!base.recipes.length) throw new Error("Esta história ainda não tem imagens para refazer.");

    const { intensity, textModel } = await storyIntensity(tx, input.storyId);
    const [withBible] = await tx
      .select({ bible: generation_jobs.bible })
      .from(generation_jobs)
      .where(and(eq(generation_jobs.story_id, input.storyId), isNotNull(generation_jobs.bible)))
      .orderBy(desc(generation_jobs.created_at))
      .limit(1);
    const settings: GenerationSettings = {
      targetMinutes: story.target_minutes ?? 0,
      parts: 0,
      wordsPerPart: 0,
      intensity,
      images: true,
      narration: false,
      ambient: false,
      listenImagesOnly: true,
      regenerateImages: { instruction: input.instruction },
      textModel: textModel || veniceModels.text(),
      ...(await storyPovSettings(tx, input.storyId)),
    };
    const [job] = await tx
      .insert(generation_jobs)
      .values({
        story_id: input.storyId,
        created_by: input.userId,
        theme: `Refazer imagens: ${story.title}`,
        bible: withBible?.bible ?? null,
        settings: {
          ...settings,
          models: { text: settings.textModel, image: veniceModels.image(), sceneImage: veniceModels.sceneImage(), intimateEdit: veniceModels.intimateEdit(), intimateImage: veniceModels.intimateImage() },
        },
      })
      .returning({ id: generation_jobs.id });
    await tx.insert(generation_steps).values({ job_id: job.id, position: 0, kind: "listen_images" });
    return { jobId: job.id, reused: false };
  });
}

// --- Gerar novo texto com IA (admin) -----------------------------------------------------------------------------
//
// Reescreve o texto do ORIGINAL (bíblia + partes) com o ELENCO ATUAL da história e SUBSTITUI `story_contents.body` só
// quando todas as partes estão prontas (applyRegeneratedText). Título, sinopse, slug, tags, vínculos de personagens, capa,
// imagens, narração e traduções não são tocados (a tela recebe avisos do que ficou desatualizado). Regras puras: lib/ai/regen-text.ts.

export type RegenerateTextInfo = {
  storyId: string;
  title: string;
  /** Elenco que o job vai usar: o ligado à história agora (casais e personagens). */
  cast: { id: string; name: string; kind: string }[];
  /** O elenco difere do da geração anterior: título/sinopse podem citar personagens antigas. */
  castChanged: boolean;
  parts: number;
  wordsPerPart: number;
  minutes: number;
  intensity: Intensity;
  language: string;
  /** Job de texto em andamento (running, ou failed com passo aberto); bloqueia um novo. */
  runningJobId: string | null;
  /** Já existe texto anterior guardado (restoreStoryText disponível). */
  hasBackup: boolean;
  /** Settings prontas do job (sem o modelo de texto: quem cria o aplica). */
  settings: GenerationSettings;
  theme: string;
  context: string;
  /** A história não tem job com bíblia: tema = título, contexto = sinopse. */
  fromFallback: boolean;
};

export class RegenerateTextError extends Error {
  constructor(message: string, readonly runningJobId?: string) {
    super(message);
    this.name = "RegenerateTextError";
  }
}

/**
 * Job que escreve/reescreve o texto (não é de imagens do modo ouvir, ambiente, música, tradução nem renarrar). Esses jobs
 * auxiliares copiam a bíblia, mas não carregam o briefing original nem o elenco da geração.
 */
export function isMainTextJob(settings: unknown): boolean {
  const s = (settings ?? {}) as Partial<GenerationSettings>;
  return !(s.translationOnly || s.narrationOnly || s.ambientOnly || s.musicOnly || s.listenImagesOnly);
}

/** Um job de texto (reescrita) está em aberto: `running`, ou `failed` com passo ainda por fazer (dá para retentar). */
export function openRegenerateTextJobId(jobs: readonly { id: string; status: string; settings: unknown }[], idsWithOpenSteps: ReadonlySet<string>): string | null {
  const textJobs = jobs.filter((j) => (j.settings as GenerationSettings | null)?.regenerateText);
  return textJobs.find((j) => j.status === "running" || (j.status === "failed" && idsWithOpenSteps.has(j.id)))?.id ?? null;
}

async function jobIdsWithOpenSteps(tx: Tx, jobIds: string[]): Promise<Set<string>> {
  const out = new Set<string>();
  if (!jobIds.length) return out;
  const open = await tx
    .select({ job_id: generation_steps.job_id })
    .from(generation_steps)
    .where(and(inArray(generation_steps.job_id, jobIds), inArray(generation_steps.status, ["pending", "waiting", "running", "failed"])));
  for (const r of open) out.add(r.job_id);
  return out;
}

/** Id do job de texto em aberto da história (mesmo critério da criação), ou null. */
async function openRegenerateTextJob(tx: Tx, storyId: string): Promise<string | null> {
  const jobs = await tx.select({ id: generation_jobs.id, status: generation_jobs.status, settings: generation_jobs.settings }).from(generation_jobs).where(eq(generation_jobs.story_id, storyId));
  return openRegenerateTextJobId(jobs, await jobIdsWithOpenSteps(tx, jobs.filter((j) => j.status === "failed").map((j) => j.id)));
}

export async function lockRegenerateText(tx: Tx, storyId: string): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"regen-text:" + storyId}))`);
}

/** Lê tudo que a estimativa e o job precisam (só leitura, como o admin). Lança RegenerateTextError se não dá para reescrever. */
export async function regenerateTextInfo(tx: Tx, storyId: string, o: { instruction: string }): Promise<RegenerateTextInfo> {
  const [story] = await tx
    .select({
      title: stories.title,
      synopsis: stories.synopsis,
      target_minutes: stories.target_minutes,
      original_language: stories.original_language,
      point_of_view: stories.point_of_view,
      format: stories.format,
      narrator_character_id: stories.narrator_character_id,
    })
    .from(stories)
    .where(eq(stories.id, storyId))
    .limit(1);
  if (!story) throw new RegenerateTextError("História não encontrada.");

  const jobs = await tx
    .select({ id: generation_jobs.id, status: generation_jobs.status, theme: generation_jobs.theme, context_prompt: generation_jobs.context_prompt, settings: generation_jobs.settings, bible: generation_jobs.bible })
    .from(generation_jobs)
    .where(eq(generation_jobs.story_id, storyId))
    .orderBy(asc(generation_jobs.created_at));
  const runningId = openRegenerateTextJobId(
    jobs.map((j) => ({ id: j.id, status: j.status, settings: j.settings })),
    await jobIdsWithOpenSteps(tx, jobs.filter((j) => j.status === "failed").map((j) => j.id)),
  );
  const running = runningId ? { id: runningId } : null;

  // Briefing original: o job da geração (o primeiro com bíblia que não é uma reescrita); sem ele, título e sinopse.
  const original = jobs.find((j) => j.bible && isMainTextJob(j.settings) && !(j.settings as GenerationSettings | null)?.regenerateText && (j.settings as GenerationSettings | null)?.parts);
  const baseline = [...jobs].reverse().find((j) => j.bible && isMainTextJob(j.settings));
  const prev = (original?.settings ?? {}) as Partial<GenerationSettings>;

  const links = await tx
    .select({ id: characters.id, name: characters.name, kind: characters.kind })
    .from(story_characters)
    .innerJoin(characters, eq(characters.id, story_characters.character_id))
    .where(eq(story_characters.story_id, storyId))
    .orderBy(asc(characters.name));
  if (!links.length) throw new RegenerateTextError("A história não tem personagens ligadas. Escolha o elenco antes de gerar o texto.");

  // O que o job anterior usou: o elenco escolhido + as personagens que a bíblia dele criou.
  let baselineIds: string[] | null = null;
  if (baseline) {
    const [bibleStep] = await tx
      .select({ result: generation_steps.result })
      .from(generation_steps)
      .where(and(eq(generation_steps.job_id, baseline.id), eq(generation_steps.kind, "bible"), eq(generation_steps.status, "done")))
      .limit(1);
    const made = (bibleStep?.result as { newCharacterIds?: string[] } | null)?.newCharacterIds ?? [];
    baselineIds = [...((baseline.settings as GenerationSettings | null)?.castIds ?? []), ...made];
  }
  const linkedIds = links.map((l) => l.id);
  const { castIds } = resolveRegenCast(linkedIds, baselineIds);
  const baseSet = new Set(baselineIds ?? []);
  // Mudou = saiu alguém do elenco escolhido antes OU entrou alguém que não era dele (nem criado por ele).
  const castChanged = baselineIds !== null && baseSet.size > 0 && (baselineIds.some((id) => !castIds.includes(id)) || castIds.some((id) => !baseSet.has(id)));

  const tagRows = await tx.select({ slug: tags.slug, kind: tags.kind }).from(story_tags).innerJoin(tags, eq(tags.id, story_tags.tag_id)).where(eq(story_tags.story_id, storyId));
  const tagIntensity = tagRows.find((t) => t.kind === "intensity")?.slug;
  const intensity: Intensity = prev.intensity ?? (["leve", "media", "intensa"].includes(tagIntensity ?? "") ? (tagIntensity as Intensity) : "media");

  const language = story.original_language || "pt-BR";
  const plan = planParts(prev.targetMinutes || story.target_minutes || 10, intensity, language);
  const parts = prev.parts && prev.wordsPerPart && prev.language === language ? prev.parts : plan.parts;
  const wordsPerPart = prev.parts && prev.wordsPerPart && prev.language === language ? prev.wordsPerPart : plan.wordsPerPart;

  // Ponto de vista: o gravado na história agora. Em 1ª pessoa, quem narra precisa continuar no elenco.
  const pov = await storyPovSettings(tx, storyId);
  const first = pov.pointOfView === "first";
  if (first) {
    const narratorOk = story.narrator_character_id && links.some((l) => l.id === story.narrator_character_id);
    const inCouple = story.narrator_character_id ? await narratorInCouples(tx, story.narrator_character_id, links.filter((l) => l.kind === "couple").map((l) => l.id)) : false;
    if (!narratorOk && !inCouple) throw new RegenerateTextError("Quem narra a história não está mais no elenco. Troque o narrador (ou o ponto de vista) em Dados antes de gerar o texto.");
  }
  const restPrev: Partial<GenerationSettings> = { ...prev };
  delete restPrev.narratorId;
  delete restPrev.pointOfView;
  delete restPrev.format;
  delete restPrev.era;
  delete restPrev.audienceMinAge;
  const settings: GenerationSettings = {
    ...restPrev,
    targetMinutes: prev.targetMinutes || plan.minutes,
    parts,
    wordsPerPart,
    intensity,
    images: false,
    narration: false,
    ambient: false,
    translateTo: undefined,
    translateNarration: undefined,
    language,
    castIds,
    pointOfView: first ? "first" : "third",
    format: story.format === "anonymous" ? "anonymous" : "story",
    ...(first && story.narrator_character_id ? { narratorId: story.narrator_character_id } : {}),
    // Época e público-alvo atuais da história (o admin pode ter mudado depois da geração).
    ...(pov.era ? { era: pov.era } : {}),
    ...(pov.audienceMinAge ? { audienceMinAge: pov.audienceMinAge } : {}),
    regenerateText: { instruction: o.instruction },
    castChanged,
  } as GenerationSettings;
  if (!settings.acts?.length && hasIntimateMedia(intensity)) settings.acts = defaultActs(undefined, { menage: isMenage(settings) });

  const [backup] = await tx.select({ story_id: story_text_backups.story_id }).from(story_text_backups).where(eq(story_text_backups.story_id, storyId)).limit(1);
  return {
    storyId,
    title: story.title,
    cast: links,
    castChanged,
    parts,
    wordsPerPart,
    minutes: settings.targetMinutes,
    intensity,
    language,
    runningJobId: running?.id ?? null,
    hasBackup: Boolean(backup),
    settings,
    theme: original?.theme || story.title,
    context: original ? original.context_prompt : fallbackBriefing(story.title, story.synopsis).context,
    fromFallback: !original,
  };
}

/** O narrador é membro de algum casal do elenco (a personagem narra e o casal está ligado)? */
async function narratorInCouples(tx: Tx, narratorId: string, coupleIds: string[]): Promise<boolean> {
  if (!coupleIds.length) return false;
  const rows = await tx.select({ id: character_members.member_id }).from(character_members).where(and(inArray(character_members.couple_id, coupleIds), eq(character_members.member_id, narratorId)));
  return rows.length > 0;
}

/**
 * Cria o job de reescrita do texto: passos `bible` + `part_text` 1..N (nada de imagem, áudio ou tradução). Recusa se já há
 * um job de texto em aberto nesta história (RegenerateTextError com `runningJobId`). O custo é conferido por quem chama.
 */
export async function createRegenerateTextJob(input: { storyId: string; userId: string; instruction: string; textModel?: string }) {
  const db = viewerDb(input.userId);
  return db(async (tx) => {
    await lockRegenerateText(tx, input.storyId);
    const info = await regenerateTextInfo(tx, input.storyId, { instruction: input.instruction });
    if (info.runningJobId) throw new RegenerateTextError("Já existe uma geração de texto em andamento nesta história. Espere terminar (ou cancele) antes de gerar de novo.", info.runningJobId);
    const textModel = input.textModel || (await storyIntensity(tx, input.storyId)).textModel || veniceModels.text();
    const settings: GenerationSettings = { ...info.settings, textModel };
    const [job] = await tx
      .insert(generation_jobs)
      .values({
        story_id: input.storyId,
        created_by: input.userId,
        theme: info.theme,
        context_prompt: info.context,
        settings: { ...settings, models: { text: textModel } },
      })
      .returning({ id: generation_jobs.id });
    const kinds: { kind: Step["kind"]; part_number: number | null }[] = [{ kind: "bible", part_number: null }];
    for (let n = 1; n <= info.parts; n++) kinds.push({ kind: "part_text", part_number: n });
    await tx.insert(generation_steps).values(kinds.map((k, position) => ({ ...k, job_id: job.id, position })));
    return { jobId: job.id, info };
  });
}

/**
 * Desfazer: troca o texto atual pelo guardado em `story_text_backups` (e devolve a marcação que ele tinha); o texto
 * que sai vira o novo backup (dá para ir e voltar). Lança RegenerateTextError sem backup ou com job de texto em aberto (running ou failed com passo por fazer, como na criação).
 */
export async function restoreStoryTextBackup(input: { storyId: string; userId: string }) {
  const db = viewerDb(input.userId);
  return db(async (tx) => {
    await lockRegenerateText(tx, input.storyId);
    const [backup] = await tx.select().from(story_text_backups).where(eq(story_text_backups.story_id, input.storyId)).limit(1);
    if (!backup) throw new RegenerateTextError("Não há texto anterior guardado para esta história.");
    const busy = await openRegenerateTextJob(tx, input.storyId);
    if (busy) throw new RegenerateTextError("Há uma geração de texto em andamento nesta história. Espere terminar antes de desfazer.", busy);
    const [cur] = await tx
      .select({ body: story_contents.body, main_scene: story_contents.main_scene, listen_plan: story_contents.listen_plan, ambient_plan: story_contents.ambient_plan })
      .from(story_contents)
      .where(eq(story_contents.story_id, input.storyId))
      .limit(1);
    await tx
      .update(story_contents)
      .set({ body: backup.body, main_scene: backup.main_scene, listen_plan: backup.listen_plan, ambient_plan: backup.ambient_plan })
      .where(eq(story_contents.story_id, input.storyId));
    if (cur?.body) {
      await tx
        .update(story_text_backups)
        .set({ body: cur.body, main_scene: cur.main_scene, listen_plan: cur.listen_plan, ambient_plan: cur.ambient_plan, job_id: null, replaced_by: input.userId, replaced_at: new Date().toISOString() })
        .where(eq(story_text_backups.story_id, input.storyId));
    } else {
      await tx.delete(story_text_backups).where(eq(story_text_backups.story_id, input.storyId));
    }
    return { words: countWords(backup.body) };
  });
}

/** O que a troca do arquivo e a geração precisam, lido uma vez por chamada (elenco, cenário, paleta, cena íntima, avatares). */
export type RegenContext = {
  storyId: string;
  paragraphs: string[];
  cast: { name: string; age: number; visual: string }[];
  setting: string;
  palette: string;
  /** Época da história (lib/eras.ts); já entra em `setting`. Ausente = contemporânea. */
  era?: Era;
  narrator?: string;
  sceneRow: IntimateScene | null;
  seed: number;
  intensity: Intensity;
  textModel?: string;
  /** Referências de pose dos atos (uma sorteada por imagem). */
  refPaths: Map<string, string[]>;
  /** Avatares dos participantes (lidos uma vez por conjunto de nomes). */
  avatars: (names: string[]) => Promise<string[] | null>;
};

async function loadRegenContext(db: DbRunner, storyId: string, bible: Bible | null, pov: Pick<GenerationSettings, "pointOfView" | "format">, textModel: string | undefined, base: Pick<RegenBase, "paragraphs" | "recipes">): Promise<RegenContext> {
  const { cast, sceneRow, info } = await db(async (tx) => ({ cast: await listenCast(tx, bible, storyId), sceneRow: await latestIntimateScene(tx, storyId), info: await storyIntensity(tx, storyId) }));
  const narrator = await narratorNameOf(db, storyId, pov, bible);
  const refPaths = await loadActReferencePaths(db, [...(sceneRow?.acts ?? []), ...base.recipes.map((r) => r.act)]);
  const cache = new Map<string, Promise<string[] | null>>();
  return {
    storyId,
    paragraphs: base.paragraphs,
    cast: cast.characters.map((c) => ({ name: c.name, age: c.age, visual: c.visual })),
    setting: settingWithEra(cast.setting, cast.era),
    palette: cast.palette,
    era: cast.era,
    narrator,
    sceneRow,
    seed: storySeed(storyId),
    intensity: info.intensity,
    textModel: textModel || info.textModel,
    refPaths,
    avatars: (names) => {
      const key = names.join("|").toLowerCase();
      if (!cache.has(key)) cache.set(key, loadIntimateAvatars(db, storyId, names));
      return cache.get(key)!;
    },
  };
}

/**
 * Descreve com a IA de texto o momento das imagens sem rastro da geração (as do modo ouvir de antes de dez/2026, enviadas
 * à mão…): o mesmo prompt dos momentos do modo ouvir, com um parágrafo-alvo por imagem sem descrição. Sem nenhuma sem
 * rastro: não chama nada (custo 0). Erro depois de a IA responder: SpentError com o custo.
 */
export async function describeRegenRecipes(ctx: RegenContext, recipes: ImageRecipe[]): Promise<{ recipes: ImageRecipe[]; costUsd: number }> {
  const missing = recipes.filter((r) => !r.description);
  if (!missing.length) return { recipes, costUsd: 0 };
  const clip = (t: string) => (t.length > INTIMATE_PARAGRAPH_CLIP ? t.slice(0, INTIMATE_PARAGRAPH_CLIP) + "…" : t);
  const targets = [...new Set(missing.map((r) => r.paragraph))].sort((a, b) => a - b);
  const intimateAt = missing.filter((r) => r.intimate).map((r) => r.paragraph);
  const usedPoses = [...(ctx.sceneRow ? sceneMoments(ctx.sceneRow).flatMap((m) => (m.pose ? [m.pose] : [])) : []), ...recipes.flatMap((r) => (r.pose ? [r.pose] : []))];
  const { content, costUsd } = await chat(
    listenMomentsPrompt({
      narrator: ctx.narrator,
      paragraphs: ctx.paragraphs.map(clip),
      characters: ctx.cast,
      setting: ctx.setting,
      intensity: ctx.intensity === "leve" && intimateAt.length ? "media" : ctx.intensity,
      targets,
      scene: intimateAt.length ? { start: Math.min(...intimateAt), end: Math.max(...intimateAt) } : null,
      existing: [],
      sampleParagraphs: 0,
      usedPoses,
      acts: ctx.sceneRow?.acts,
      menage: (ctx.sceneRow?.participants?.length ?? 0) >= MENAGE_PEOPLE,
    }),
    { jsonSchema: listenMomentsSchema, maxTokens: 800 + 190 * targets.length, temperature: 0.5, model: ctx.textModel, disableThinking: true },
  );
  try {
    return {
      recipes: applyDescribedMoments(recipes, parseJsonLoose(content), { usedPoses, people: ctx.sceneRow?.participants?.length || undefined, preferredPoses: posesForActs(ctx.sceneRow?.acts) }),
      costUsd,
    };
  } catch (e) {
    throw new SpentError(publicErrorMessage(e, "Resposta da IA inválida."), costUsd);
  }
}

export type Rendered = { image: { base64: string; mime: string }; model: string; fallbackReason?: string; costUsd: number };

/**
 * Gera a imagem da receita pelo mesmo caminho da geração original (cena: generateSceneImage; íntima:
 * generateIntimateImage, com avatares só se TODOS os participantes têm 21+ e a referência de pose do ato). Enquadramento
 * novo (`salt`); a instrução do admin entra sanitizada no fim do prompt, abaixo das regras de segurança. Lança
 * SceneImageError/IntimateImageError (com o custo gasto) se os dois modelos falharem.
 */
export async function renderRecipe(ctx: RegenContext, recipe: ImageRecipe, o: { instruction: string; salt: number }): Promise<Rendered> {
  const shotNo = regenShotIndex(recipe.order, o.salt);
  if (recipe.intimate) {
    const participants = ctx.sceneRow?.participants ?? [];
    const people = ctx.cast.filter((c) => !participants.length || participants.includes(c.name));
    const subjects = (people.length ? people : ctx.cast).map((c) => ({ name: c.name, age: c.age, visual: c.visual }));
    // Avatar só como base se todos têm idade conhecida >= 21; senão a imagem sai do zero (regra da geração).
    const avatars = qwenAgeAllowed(subjects) ? await ctx.avatars(subjects.map((s) => s.name)) : null;
    const act = recipe.act ?? actForPose(ctx.sceneRow?.acts, recipe.pose) ?? (recipe.kind === "intimate_image" ? ctx.sceneRow?.acts?.[0] : undefined);
    const poseReference = avatars ? await drawActReferenceImage(ctx.refPaths, act) : null;
    const r = await generateIntimateImage({
      scene: recipe.description,
      pose: poseDescription(recipe.pose),
      setting: ctx.setting,
      subjects,
      avatars,
      poseReference,
      format: recipe.format,
      palette: ctx.palette,
      mood: recipe.mood,
      shot: compositionFor(shotNo, "intimate", ctx.seed),
      ...(o.instruction ? { request: o.instruction } : {}),
    });
    return { image: r.image, model: r.model, ...(r.fallbackReason ? { fallbackReason: r.fallbackReason } : {}), costUsd: r.costUsd };
  }
  // Quem aparece, a roupa e o lugar/hora vêm da passagem (a receita + o trecho ao redor).
  const passage = ctx.paragraphs.slice(Math.max(0, recipe.paragraph - 1), recipe.paragraph + 2).join("\n");
  const look = buildSceneLook({ characters: recipe.characters, outfit: recipe.outfit, place: recipe.place, props: recipe.props, mood_light: recipe.mood }, ctx.cast, passage, ctx.narrator);
  const prompt = sceneImagePrompt(
    `${sanitizeIntimateScene(recipe.description)}${recipe.converted ? CONVERTED_SCENE_SUFFIX : ""}`,
    { characters: ctx.cast, setting: ctx.setting, art_direction: ctx.palette, era: ctx.era },
    recipe.format,
    { ...look, shot: compositionFor(shotNo, "scene", ctx.seed), ...(o.instruction ? { request: o.instruction } : {}) },
  );
  const r = await generateSceneImage(prompt, { aspect: recipe.format === "wide" ? "16:9" : "1:1" });
  return { image: r.image, model: r.model, ...(r.fallbackReason ? { fallbackReason: r.fallbackReason } : {}), costUsd: r.costUsd };
}

/** Falha ao guardar a imagem nova (a antiga continua). */
export class RegenFileError extends Error {}

/**
 * Sobe o arquivo novo, aponta o MESMO `story_assets` para ele e só então apaga o antigo: o `assetId` e a posição ficam,
 * e qualquer falha deixa a imagem como estava (o arquivo novo recém-enviado é removido). Devolve o caminho novo.
 */
export async function swapAssetFile(db: DbRunner, storyId: string, recipe: ImageRecipe, image: { base64: string; mime: string }, opts: { exclusive?: boolean } = {}): Promise<string> {
  const media = storage(MEDIA_BUCKET);
  const prefix = recipe.kind === "listen_image" ? "ouvir-" : recipe.kind === "intimate_image" ? "intima-" : "";
  const path = `${storyId}/${prefix}${randomUUID()}.${imageExt(image.mime)}`;
  const { error } = await media.upload(path, Buffer.from(image.base64, "base64"), { contentType: image.mime });
  if (error) throw new RegenFileError("Falha ao salvar a nova imagem.");
  let previous: string | undefined;
  let busy: string | null = null;
  try {
    previous = await db(async (tx) => {
      if (opts.exclusive) {
        // Imagem avulsa: serializa com a criação de jobs de imagens desta história (mesma trava) e confere de novo, já com
        // a trava, que nenhum job de imagens abriu durante a geração. Se abriu, a nova imagem não entra.
        await lockListenImages(tx, storyId);
        const open = await runningListenImagesJob(tx, storyId);
        if (open) {
          busy = open.id;
          return undefined;
        }
      }
      const [row] = await tx.select({ path: story_assets.path }).from(story_assets).where(and(eq(story_assets.id, recipe.assetId), eq(story_assets.story_id, storyId))).limit(1);
      if (!row) return undefined;
      const updated = await tx.update(story_assets).set({ path }).where(and(eq(story_assets.id, recipe.assetId), eq(story_assets.story_id, storyId))).returning({ id: story_assets.id });
      return updated.length ? row.path : undefined;
    });
  } catch (e) {
    console.error("[regenerate-image] falha ao registrar a nova imagem:", pgErrorMessage(e));
  }
  if (previous === undefined) {
    await removeQuietly(media, [path]);
    if (busy) throw new ListenImagesBusyError(busy);
    throw new RegenFileError("Falha ao registrar a nova imagem.");
  }
  if (previous !== path) await removeQuietly(media, [previous]);
  return path;
}

/** Motivo da falha de uma imagem refeita em palavras simples (sem status, JSON nem nome de modelo). */
function regenFailureReason(e: unknown): string {
  return listenFailureReason(e) || (e instanceof RegenFileError ? e.message : "");
}

/** Cada imagem tem a própria linha de erro para o admin (pt-BR, segura). */
export function regenerateErrorMessage(e: unknown): string {
  if (e instanceof VeniceBlurredError || ((e instanceof IntimateImageError || e instanceof SceneImageError) && e.blurred)) return "A Venice devolveu a imagem borrada. Tente de novo ou reescreva a instrução.";
  if ((e instanceof IntimateImageError || e instanceof SceneImageError) && e.kind === "blocked") return "A moderação da Venice bloqueou a imagem. Tente de novo ou reescreva a instrução.";
  return publicErrorMessage(e instanceof SceneImageError || e instanceof IntimateImageError ? new Error(e.message) : e, "Não foi possível refazer a imagem.");
}

export type RegenerateOneResult = { ok: true; path: string; model: string; costUsd: number; described: boolean; fallbackReason?: string } | { ok: false; error: string; busyJobId?: string };

/**
 * Refaz UMA imagem (admin): o mesmo caminho da geração, enquadramento novo, instrução opcional (já validada). Troca o
 * arquivo do mesmo `story_assets`. Sem rastro da geração, descreve o momento antes com uma chamada barata à IA de texto.
 * Recusa se há uma geração de imagens do modo ouvir em andamento na história. Nenhuma transação fica aberta durante a
 * Venice nem o S3. Erros em pt-BR.
 */
export async function regenerateOneImage(input: { storyId: string; assetId: string; userId: string; instruction: string }): Promise<RegenerateOneResult> {
  const db = viewerDb(input.userId);
  const found = await db(async (tx) => ({ base: await loadRegenBase(tx, input.storyId), running: await runningListenImagesJob(tx, input.storyId) }));
  if (found.running) return { ok: false, error: new ListenImagesBusyError(found.running.id).message, busyJobId: found.running.id };
  const recipe = found.base.recipes.find((r) => r.assetId.toLowerCase() === input.assetId.toLowerCase());
  if (!recipe) return { ok: false, error: "Imagem não encontrada nesta história." };

  try {
    const [withBible] = await db((tx) =>
      tx.select({ bible: generation_jobs.bible }).from(generation_jobs).where(and(eq(generation_jobs.story_id, input.storyId), isNotNull(generation_jobs.bible))).orderBy(desc(generation_jobs.created_at)).limit(1),
    );
    const pov = await db((tx) => storyPovSettings(tx, input.storyId));
    const ctx = await loadRegenContext(db, input.storyId, (withBible?.bible as Bible | null) ?? null, pov, undefined, { paragraphs: found.base.paragraphs, recipes: [recipe] });
    let spent = 0;
    let ready = recipe;
    if (!recipe.description) {
      const described = await describeRegenRecipes(ctx, [recipe]);
      spent += described.costUsd;
      ready = described.recipes[0];
    }
    const salt = 1 + Math.floor(Math.random() * 997);
    const rendered = await renderRecipe(ctx, ready, { instruction: input.instruction, salt });
    const path = await swapAssetFile(db, input.storyId, ready, rendered.image, { exclusive: true });
    return { ok: true, path, model: rendered.model, costUsd: spent + rendered.costUsd, described: !recipe.description, ...(rendered.fallbackReason ? { fallbackReason: rendered.fallbackReason } : {}) };
  } catch (e) {
    if (e instanceof ListenImagesBusyError) return { ok: false, error: e.message, busyJobId: e.jobId };
    return { ok: false, error: regenerateErrorMessage(e) };
  }
}

/**
 * Passo `listen_images` de um job "refazer todas" (settings.regenerateImages). 1ª chamada: lê as imagens e as receitas e,
 * se alguma não tem rastro da geração, descreve os momentos com a IA (uma chamada); grava o plano no passo. Chamadas
 * seguintes: refaz as pendentes em lotes (LISTEN_BATCH, concorrência LISTEN_CONCURRENCY), trocando o arquivo de cada
 * imagem assim que fica pronta (`generated[i]` = caminho novo). Falhou uma: o lote para, o progresso fica (as prontas já
 * trocadas, as outras como estavam) e o custo gasto entra no job; "Tentar de novo" refaz só as pendentes, "Salvar as
 * prontas e continuar"/"Pular" encerram o passo sem refazer o resto. Resultado final: `{ regenerated: true, redone, total,
 * failed: 0, … }` (sem `count`: não são imagens novas).
 */
async function runRegenerateImages(db: DbRunner, bible: Bible | null, settings: GenerationSettings, storyId: string, step: Step): Promise<Executed> {
  const instruction = settings.regenerateImages?.instruction ?? "";
  const stored = isRegenProgress(step.result) ? step.result : null;

  if (!stored) {
    const base = await db((tx) => loadRegenBase(tx, storyId));
    if (!base.recipes.length) throw new Error("Esta história ainda não tem imagens para refazer.");
    const ctx = await loadRegenContext(db, storyId, bible, settings, settings.textModel, base);
    const { recipes, costUsd } = await describeRegenRecipes(ctx, base.recipes);
    const progress: RegenProgress = { regenerate: true, moments: recipes, generated: {}, generatedModels: {}, generatedFallbackReasons: {}, instruction, salt: 1 + Math.floor(Math.random() * 997) };
    return { partial: true, result: progress, costUsd };
  }

  const progress = stored;
  const base = await db((tx) => loadRegenBase(tx, storyId));
  const ctx = await loadRegenContext(db, storyId, bible, settings, settings.textModel, { paragraphs: base.paragraphs, recipes: progress.moments });
  const generated = { ...progress.generated };
  const generatedModels = { ...progress.generatedModels };
  const generatedFallbackReasons = { ...progress.generatedFallbackReasons };
  const pending = progress.moments.map((_, i) => i).filter((i) => !generated[String(i)]);
  const queue = pending.slice(0, LISTEN_BATCH);
  let spentUsd = 0;
  const failures: { index: number; error: unknown }[] = [];
  const deadline = Date.now() + LISTEN_SOFT_BUDGET_MS;
  const worker = async () => {
    for (let i = queue.shift(); i !== undefined; i = queue.shift()) {
      if (failures.length || Date.now() > deadline) return;
      const recipe = progress.moments[i];
      try {
        const rendered = await renderRecipe(ctx, recipe, { instruction: progress.instruction, salt: progress.salt });
        spentUsd += rendered.costUsd;
        generated[String(i)] = await swapAssetFile(db, storyId, recipe, rendered.image);
        generatedModels[String(i)] = rendered.model;
        if (rendered.fallbackReason) generatedFallbackReasons[String(i)] = rendered.fallbackReason;
      } catch (e) {
        if (e instanceof IntimateImageError || e instanceof SceneImageError) spentUsd += e.costUsd;
        failures.push({ index: i, error: e });
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(LISTEN_CONCURRENCY, queue.length) }, worker));

  const next: RegenProgress = { ...progress, generated, generatedModels, generatedFallbackReasons };
  if (failures.length) {
    const first = failures[0].error;
    console.error("[regenerate_images] falha ao refazer imagem:", first);
    throw new SpentError(regenFailureMessage({ done: generatedListenIndices(next).length, total: progress.moments.length, failed: failures.length, reason: regenFailureReason(first) }), spentUsd, next);
  }
  if (progress.moments.some((_, i) => !generated[String(i)])) return { partial: true, result: next, costUsd: spentUsd };

  const models = Object.values(generatedModels);
  return {
    result: {
      regenerated: true,
      redone: progress.moments.length,
      total: progress.moments.length,
      failed: 0,
      intimate: progress.moments.filter((m) => m.intimate).length,
      ...(progress.instruction ? { instruction: true } : {}),
      models,
      qwenFallbacks: Object.values(generatedFallbackReasons).filter((r) => r === "blurred" || r === "blocked" || r === "error").length,
    },
    costUsd: spentUsd,
  };
}

/**
 * Análise do ambiente (todas as intensidades): uma chamada barata à IA de texto lê o texto pronto (parágrafos
 * numerados, cortados) e o cenário da bíblia e divide a história em até AMBIENT_MAX_SEGMENTS trechos por lugar,
 * cada um com o nome (pt-BR) e a descrição do som de fundo (inglês). normalizeAmbientPlan liga os trechos, funde os
 * pequenos e limpa os prompts (nunca texto sexual nem voz). Se a IA falhar ou vier inválida, NADA quebra: um trecho
 * só, com o prompt de antes (`ambient_prompt` da parte 1, cenário ou sinopse). Não altera o texto nem grava mídia:
 * o resultado vai para o passo `ambient`.
 */
async function runAmbientPlan(db: DbRunner, settings: GenerationSettings, storyId: string): Promise<Executed> {
  const prep = await db(async (tx) => {
    const [content] = await tx.select({ body: story_contents.body }).from(story_contents).where(eq(story_contents.story_id, storyId)).limit(1);
    return { body: content?.body ?? "", context: await storySoundContext(tx, storyId) };
  });
  const paragraphs = storyParagraphs(prep.body);
  if (!paragraphs.length) throw new Error("A história ainda não tem texto para analisar.");

  const clip = (t: string) => (t.length > AMBIENT_PARAGRAPH_CLIP ? t.slice(0, AMBIENT_PARAGRAPH_CLIP) + "…" : t);
  let raw: unknown = null;
  let costUsd = 0;
  let aiError: string | undefined;
  try {
    const answer = await chat(ambientPlanPrompt({ paragraphs: paragraphs.map(clip), setting: prep.context.setting ?? "", maxSegments: AMBIENT_MAX_SEGMENTS }), {
      jsonSchema: ambientPlanSchema,
      maxTokens: 2000,
      temperature: 0.2,
      model: settings.textModel,
      disableThinking: true,
    });
    costUsd = answer.costUsd;
    raw = parseJsonLoose(answer.content);
  } catch (e) {
    aiError = publicErrorMessage(e, "A análise do ambiente falhou.");
  }
  const draft = normalizeAmbientPlan(raw, paragraphs, settings.ambientPrompt || buildAmbientPrompt(prep.context));
  return {
    result: { segments: draft.segments, fallback: draft.fallback, paragraphs: paragraphs.length, ...(aiError ? { aiError } : {}) },
    costUsd,
  };
}

/** Plano de trechos do passo `ambient_plan` desta geração (null se não rodou, foi pulado ou o resultado é inválido). */
async function ambientPlanOfJob(db: DbRunner, jobId: string): Promise<AmbientSegment[] | null> {
  const [row] = await db((tx) =>
    tx
      .select({ result: generation_steps.result })
      .from(generation_steps)
      .where(and(eq(generation_steps.job_id, jobId), eq(generation_steps.kind, "ambient_plan"), eq(generation_steps.status, "done")))
      .limit(1),
  );
  const list = (row?.result as { segments?: unknown } | null)?.segments;
  if (!Array.isArray(list) || !list.length) return null;
  const ok = (x: unknown): x is AmbientSegment =>
    !!x && typeof x === "object" && typeof (x as AmbientSegment).prompt === "string" && typeof (x as AmbientSegment).startParagraph === "number" && typeof (x as AmbientSegment).endParagraph === "number";
  return list.every(ok) ? (list as AmbientSegment[]) : null;
}

/** Progresso do passo `ambient` por trecho (generation_steps.result) entre as chamadas. */
type AmbientTrackProgress = {
  segment: AmbientSegment;
  /** Id do pedido na fila da Venice (uma fila por trecho, todas de uma vez). Vazio: o pedido nem chegou a ser enfileirado. */
  queueId: string;
  /** Arquivo já salvo no Storage (retoma sem baixar nem subir de novo). */
  path?: string;
  /** A fila da Venice falhou ou nem aceitou o pedido: só esta faixa é refeita na próxima tentativa. */
  dead?: boolean;
};
type AmbientProgress = {
  tracks: AmbientTrackProgress[];
  seconds: number;
  /** Pedidos já feitos à Venice neste passo, somando as tentativas (um pedido refeito conta de novo). */
  queued?: number;
  /** Quantos desses pedidos já entraram no custo da geração (numa falha, o gasto até ali é somado na hora). */
  charged?: number;
};

const ambientProgressOf = (result: unknown): AmbientProgress | null => {
  const r = result as Partial<AmbientProgress> | null;
  return r && Array.isArray(r.tracks) && r.tracks.length ? (r as AmbientProgress) : null;
};

const ambientExt = (mime: string) => (mime.includes("wav") ? "wav" : mime.includes("ogg") ? "ogg" : "mp3");

/** Arquivos do ambiente por trecho que o passo já salvou no Storage (nenhum fica órfão se o passo for abandonado). */
const ambientProgressFiles = (result: unknown): string[] => (ambientProgressOf(result)?.tracks ?? []).flatMap((t) => (t.path ? [t.path] : []));

/** Pular/cancelar um passo `ambient` com faixas já salvas: apaga os arquivos (o ambiente antigo continua como estava). */
export async function discardAmbientProgress(result: unknown) {
  await removeQuietly(storage(MEDIA_BUCKET), ambientProgressFiles(result));
}

/**
 * Som ambiente por trecho. Lê o plano do passo `ambient_plan` e enfileira UMA faixa por trecho na Venice, todas de
 * uma vez (cada `queue_id` fica no `result` do passo; `external_id` guarda o da primeira). Cada chamada seguinte
 * consulta as filas e salva no Storage (`ambiente-<n>-<id>.<ext>`) as faixas que ficaram prontas, e responde "waiting"
 * até todas voltarem. Só então, numa transação só, registra as faixas (`story_assets.kind = 'ambient_scene'`), grava o
 * plano em `story_contents.ambient_plan` (com o `assetId` de cada uma) e apaga o ambiente anterior (`ambient` e
 * `ambient_scene` velhos) — se algo falhar antes disso, o ambiente antigo continua tocando. Custo = soma das faixas.
 *
 * Falha no meio (uma fila da Venice que morre, upload, registro): o que já está pago e pronto NÃO se perde. As faixas
 * salvas e os `queueId` ficam no `result` do passo e o custo gasto até ali vai para o job (SpentError). "Tentar de
 * novo" só enfileira de novo as faixas que realmente falharam (`dead`) e reaproveita o resto; se o plano mudou, ou o
 * passo é pulado/cancelado, os arquivos salvos são apagados (`discardAmbientProgress`).
 * Sem plano (geração antiga em andamento): faixa única como antes (`runAmbientSingle`).
 */
async function runAmbient(db: DbRunner, job: Job, storyId: string, step: Step): Promise<Executed> {
  const media = storage(MEDIA_BUCKET);
  const progress = ambientProgressOf(step.result);
  if (step.external_id && !progress) return runAmbientSingle(db, job, storyId, step); // fila antiga, de uma faixa só

  const snapshot = (tracks: AmbientTrackProgress[], seconds: number, queued: number, charged: number): AmbientProgress => ({ tracks, seconds, queued, charged });
  const unitUsd = (seconds: number) => ambientCostUsd(seconds);

  if (!step.external_id) {
    const plan = await ambientPlanOfJob(db, job.id);
    if (!plan) return runAmbientSingle(db, job, storyId, step);
    // Nova tentativa depois de uma falha: aproveita o que já está pronto, se for do mesmo plano.
    const reusable = progress && progress.tracks.length === plan.length && progress.tracks.every((t, i) => t.segment.prompt === plan[i].prompt);
    if (progress && !reusable) await removeQuietly(media, ambientProgressFiles(progress));
    const seconds = reusable ? progress.seconds : veniceModels.sfxSeconds();
    let queued = reusable ? (progress.queued ?? progress.tracks.length) : 0;
    const charged = reusable ? (progress.charged ?? 0) : 0;
    const tracks: AmbientTrackProgress[] = plan.map((segment, i) => (reusable && !progress.tracks[i].dead ? { ...progress.tracks[i], segment } : { segment, queueId: "", dead: true }));
    const todo = tracks.flatMap((t, i) => (t.dead ? [i] : []));
    const results = await Promise.allSettled(todo.map((i) => queueAudio(plan[i].prompt, seconds)));
    let firstError: unknown;
    results.forEach((r, k) => {
      if (r.status === "fulfilled") {
        tracks[todo[k]] = { segment: plan[todo[k]], queueId: r.value };
        queued += 1;
      } else firstError ??= r.reason;
    });
    if (firstError !== undefined) {
      // Alguns pedidos entraram na fila (e foram cobrados): ficam guardados; só os que falharam serão refeitos.
      const unbilled = (queued - charged) * unitUsd(seconds);
      throw new SpentError(publicErrorMessage(firstError, "Falha ao enfileirar o som ambiente."), unbilled, snapshot(tracks, seconds, queued, queued));
    }
    await db((tx) =>
      tx
        .update(generation_steps)
        .set({ status: "waiting", external_id: tracks[0].queueId, result: snapshot(tracks, seconds, queued, charged) })
        .where(eq(generation_steps.id, step.id)),
    );
    return "waiting";
  }

  const { seconds } = progress!;
  const tracks = progress!.tracks.map((t) => ({ ...t }));
  const queued = progress!.queued ?? tracks.length;
  const charged = progress!.charged ?? 0;
  const spent = () => (queued - charged) * unitUsd(seconds);
  const save = () => db((tx) => tx.update(generation_steps).set({ result: snapshot(tracks, seconds, queued, charged) }).where(eq(generation_steps.id, step.id)));
  let firstError: unknown;
  for (let i = 0; i < tracks.length; i++) {
    if (tracks[i].path || tracks[i].dead) continue;
    try {
      const audio = await retrieveAudio(tracks[i].queueId);
      if (!audio) continue;
      const path = `${storyId}/ambiente-${i + 1}-${randomUUID().slice(0, 8)}.${ambientExt(audio.mime)}`;
      const { error } = await media.upload(path, audio.data, { contentType: audio.mime });
      if (error) throw new Error("Falha ao salvar o som ambiente.");
      tracks[i] = { ...tracks[i], path };
      await save();
    } catch (e) {
      // Fila morta: só esta faixa será refeita. Falha de rede/upload: o mesmo queueId volta a ser consultado.
      if (e instanceof VeniceAudioFailedError) tracks[i] = { ...tracks[i], dead: true };
      firstError ??= e;
    }
  }
  if (firstError !== undefined) {
    // As faixas já salvas e os pedidos pagos ficam no passo; o custo gasto até aqui entra no job.
    throw new SpentError(publicErrorMessage(firstError, "Falha ao gerar o som ambiente."), spent(), snapshot(tracks, seconds, queued, queued));
  }
  if (tracks.some((t) => !t.path)) return "waiting";

  // Todas prontas: registra as novas, grava o plano e só então apaga o ambiente anterior.
  let olds: { id: string; path: string }[];
  try {
    olds = await db(async (tx) => {
      const previous = await tx
        .select({ id: story_assets.id, path: story_assets.path })
        .from(story_assets)
        .where(and(eq(story_assets.story_id, storyId), inArray(story_assets.kind, ["ambient", "ambient_scene"])));
      const inserted = await tx
        .insert(story_assets)
        .values(tracks.map((t) => ({ story_id: storyId, kind: "ambient_scene" as const, path: t.path!, caption: `Som ambiente: ${t.segment.label}` })))
        .returning({ id: story_assets.id, path: story_assets.path });
      const idOf = new Map(inserted.map((a) => [a.path, a.id]));
      const plan: AmbientPlan = { segments: tracks.map((t) => ({ ...t.segment, assetId: idOf.get(t.path!) })) };
      const updated = await tx.update(story_contents).set({ ambient_plan: plan }).where(eq(story_contents.story_id, storyId)).returning({ story_id: story_contents.story_id });
      if (!updated.length) throw new Error("A história não tem texto.");
      if (previous.length) await tx.delete(story_assets).where(inArray(story_assets.id, previous.map((o) => o.id)));
      return previous;
    });
  } catch {
    // Faixas pagas e salvas ficam guardadas: "Tentar de novo" só refaz o registro (o ambiente antigo segue tocando).
    throw new SpentError("Falha ao registrar o som ambiente.", spent(), snapshot(tracks, seconds, queued, queued));
  }
  await removeQuietly(media, olds.map((o) => o.path));
  await Promise.all(tracks.map((t) => completeAudio(t.queueId)));
  return {
    result: { tracks: tracks.map((t) => ({ path: t.path, label: t.segment.label, prompt: t.segment.prompt, startParagraph: t.segment.startParagraph, endParagraph: t.segment.endParagraph })), seconds, count: tracks.length, queued },
    costUsd: spent(),
  };
}

/**
 * Faixa única de ambiente (modelo anterior): usado por gerações antigas que ainda estavam em andamento e sem o passo
 * `ambient_plan`. Prompt montado na criação do job (generateAmbient de antes) ou da parte 1. Grava `ambient` e apaga o
 * anterior (e qualquer plano por trecho: não pode misturar os dois).
 */
async function runAmbientSingle(db: DbRunner, job: Job, storyId: string, step: Step): Promise<Executed> {
  const settings = job.settings as unknown as GenerationSettings;
  if (!step.external_id) {
    const prompt = settings.ambientPrompt || buildAmbientPrompt({ partPrompt: (await partResults(db, job.id)).get(1)?.ambient_prompt });
    const queueId = await queueAudio(prompt, veniceModels.sfxSeconds());
    await db((tx) =>
      tx
        .update(generation_steps)
        .set({ status: "waiting", external_id: queueId, result: { prompt, seconds: veniceModels.sfxSeconds() } })
        .where(eq(generation_steps.id, step.id)),
    );
    return "waiting";
  }

  const audio = await retrieveAudio(step.external_id);
  if (!audio) return "waiting";

  const path = `${storyId}/ambiente-${randomUUID().slice(0, 8)}.${ambientExt(audio.mime)}`;
  const media = storage(MEDIA_BUCKET);
  const { error } = await media.upload(path, audio.data, { contentType: audio.mime });
  if (error) throw new Error("Falha ao salvar o som ambiente.");
  // Um som ambiente por história: registra o novo e só então apaga o anterior (se o registro falhar, o
  // antigo continua tocando).
  let olds: { id: string; path: string }[];
  try {
    olds = await db(async (tx) => {
      const previous = await tx
        .select({ id: story_assets.id, path: story_assets.path })
        .from(story_assets)
        .where(and(eq(story_assets.story_id, storyId), inArray(story_assets.kind, ["ambient", "ambient_scene"])));
      await tx.insert(story_assets).values({ story_id: storyId, kind: "ambient", path, caption: "Som ambiente" });
      await tx.update(story_contents).set({ ambient_plan: null }).where(eq(story_contents.story_id, storyId));
      if (previous.length) await tx.delete(story_assets).where(inArray(story_assets.id, previous.map((o) => o.id)));
      return previous;
    });
  } catch {
    await media.remove([path]);
    throw new Error("Falha ao registrar o som ambiente.");
  }
  if (olds.length) await media.remove(olds.map((o) => o.path));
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
async function mainSceneForMusic(tx: Tx, storyId: string, paragraphs: string[], scene: { start: number; end: number }, current: MainScene | null): Promise<MainScene> {
  const [story] = await tx.select({ narration_path: stories.narration_path, narration_seconds: stories.narration_seconds }).from(stories).where(eq(stories.id, storyId)).limit(1);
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
async function runMusic(db: DbRunner, job: Job, storyId: string, step: Step): Promise<Executed> {
  const settings = job.settings as unknown as GenerationSettings;
  if (!step.external_id) {
    const prep = await db(async (tx) => {
      const [content] = await tx.select({ body: story_contents.body, main_scene: story_contents.main_scene }).from(story_contents).where(eq(story_contents.story_id, storyId)).limit(1);
      const paragraphs = storyParagraphs(content?.body ?? "");
      const scene = locateScene(await latestIntimateScene(tx, storyId), paragraphs);
      if (!scene) return null;
      const cue = await mainSceneForMusic(tx, storyId, paragraphs, scene, (content?.main_scene ?? null) as unknown as MainScene | null);
      return { cue, context: await storySoundContext(tx, storyId) };
    });
    if (!prep) return { result: { skipped: "A história não tem cena íntima: nenhuma música gerada." } };
    const { cue, context } = prep;
    await saveMainScene(db, storyId, cue);

    const model = veniceModels.music();
    const spec = musicSpec(model);
    const prompt = buildMusicPrompt({ intensity: settings.intensity, place: context.partPrompt || context.setting, limit: spec.promptLimit });
    const sceneLength = cue.startSeconds !== null && cue.endSeconds !== null ? cue.endSeconds - cue.startSeconds : null;
    const seconds = musicSeconds(model, veniceModels.musicSeconds(), sceneLength);
    const queueId = await queueMusic(prompt, { model, seconds });
    await db((tx) =>
      tx
        .update(generation_steps)
        .set({ status: "waiting", external_id: queueId, result: { prompt, seconds, model, scene: cue } })
        .where(eq(generation_steps.id, step.id)),
    );
    return "waiting";
  }

  const queued = (step.result ?? {}) as { prompt?: string; seconds?: number; model?: string; scene?: MainScene };
  const model = queued.model ?? veniceModels.music();
  const audio = await retrieveAudio(step.external_id, model);
  if (!audio) return "waiting";

  const file = audioFile(audio.mime, musicSpec(model).file);
  const path = `${storyId}/musica-${randomUUID().slice(0, 8)}.${file.ext}`;
  const media = storage(MEDIA_BUCKET);
  const { error } = await media.upload(path, audio.data, { contentType: file.contentType });
  if (error) throw new Error("Falha ao salvar a música da cena.");
  let olds: { id: string; path: string }[];
  try {
    olds = await db(async (tx) => {
      const previous = await tx
        .select({ id: story_assets.id, path: story_assets.path })
        .from(story_assets)
        .where(and(eq(story_assets.story_id, storyId), eq(story_assets.kind, "music")));
      await tx.insert(story_assets).values({ story_id: storyId, kind: "music", path, caption: "Música da cena" });
      if (previous.length) await tx.delete(story_assets).where(inArray(story_assets.id, previous.map((o) => o.id)));
      return previous;
    });
  } catch {
    await media.remove([path]);
    throw new Error("Falha ao registrar a música da cena.");
  }
  if (olds.length) await media.remove(olds.map((o) => o.path));
  await completeAudio(step.external_id, model);
  const seconds = queued.seconds ?? veniceModels.musicSeconds();
  return { result: { path, prompt: queued.prompt ?? null, seconds, model, scene: queued.scene ?? null }, costUsd: musicCostUsd(seconds, model) };
}
