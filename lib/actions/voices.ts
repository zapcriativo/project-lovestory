"use server";

import { publicErrorMessage } from "@/lib/safe-error";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { requireAdmin } from "@/lib/data";
import { withViewer } from "@/lib/db/client";
import { stories } from "@/lib/db/schema";
import { ensureStoryVoices, storyNarrationVoice, type StoryVoices } from "@/lib/ai/voice-cast";
import { createNarrationJob } from "@/lib/ai/pipeline";
import { isMultiVoiceModel, speech, veniceEnabled, veniceModels } from "@/lib/venice/client";
import { charsPerWordFor, ttsCostUsd, ttsPricePerMillionUsd } from "@/lib/ai/estimate";
import { ttsInputFor } from "@/lib/ai/narration";
import { ttsRefusalMessage } from "@/lib/ai/tts-batch";
import { plainTextForNarration } from "@/lib/story-text";
import { voiceModelGroups, type VoiceModelGroup } from "@/lib/ai/voice-catalog";
import {
  defaultNarratorVoice,
  isSelectableTtsModel,
  isVoiceFor,
  modelRefusesExplicit,
  ttsModelLabel,
  VOICE_SAMPLE_MAX_CHARS,
  VOICE_SAMPLE_TEXT,
  voiceSampleText,
  voicesFor,
  type VoiceOption,
} from "@/lib/ai/voices";

// Vozes da narração. Escritas como a admin logada (RLS: só admin altera personagens e histórias).

export type VoiceActionResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const SAMPLE_COOLDOWN_MS = 1_000;

/** Modelo escolhido na história (ou o do ambiente) e se foi escolhido de propósito. */
async function storyModel(viewerId: string, storyId: string) {
  return withViewer(viewerId, (tx) => storyNarrationVoice(tx, storyId));
}

export type StoryVoiceCatalog = {
  /** Um grupo por modelo (xAI, ElevenLabs, Gemini, MiniMax), com preço, custo estimado da narração inteira desta história e as vozes. */
  models: VoiceModelGroup[];
  /** Modelo e voz que narram hoje a história (`narratorTtsModel ?? modelo do ambiente`). */
  current: { model: string; voice: string; explicit: boolean };
  /** Modelo do ambiente (VENICE_TTS_MODEL), usado quando a história não escolheu um. */
  defaultModel: string;
  /** Palavras do texto e caracteres estimados (palavras × caracteres por palavra do idioma): base do custo. */
  words: number;
  estimatedCharacters: number;
  /** Tamanho máximo (caracteres) do trecho que `previewVoice` aceita. */
  sampleMaxChars: number;
};

/**
 * Lista unificada para o painel de vozes da história: vozes de xAI, ElevenLabs, Gemini e MiniMax agrupadas por modelo, cada
 * grupo com o preço por 1M de caracteres e o custo ESTIMADO de narrar esta história inteira naquele modelo (palavras × caracteres
 * por palavra do idioma; só uma voz narra, então é o mesmo valor para todas as vozes do modelo). Não chama a Venice.
 */
export async function getVoiceCatalogForStory(storyId: string): Promise<VoiceActionResult<StoryVoiceCatalog>> {
  const viewer = await requireAdmin();
  const parsed = z.uuid().safeParse(storyId);
  if (!parsed.success) return { ok: false, error: "História inválida." };
  try {
    const data = await withViewer(viewer.id, async (tx) => {
      const [story] = await tx.select({ word_count: stories.word_count, original_language: stories.original_language }).from(stories).where(eq(stories.id, parsed.data)).limit(1);
      if (!story) return null;
      const chosen = await storyNarrationVoice(tx, parsed.data);
      // Sem modelo escolhido, a voz é a de sempre (inclui a narradora em 1ª pessoa): ensureStoryVoices.
      const voice = !chosen.explicit && isMultiVoiceModel(chosen.model) ? (await ensureStoryVoices(tx, parsed.data, chosen.model)).narrator : chosen.explicit ? chosen.voice : "";
      return { story, chosen, voice };
    });
    if (!data) return { ok: false, error: "História não encontrada." };
    const estimatedCharacters = Math.round(data.story.word_count * charsPerWordFor(data.story.original_language));
    return {
      ok: true,
      models: voiceModelGroups(() => estimatedCharacters),
      current: { model: data.chosen.model, voice: data.voice, explicit: data.chosen.explicit },
      defaultModel: veniceModels.tts(),
      words: data.story.word_count,
      estimatedCharacters,
      sampleMaxChars: VOICE_SAMPLE_MAX_CHARS,
    };
  } catch {
    return { ok: false, error: "Não foi possível carregar as vozes." };
  }
}

/**
 * Narrador e vozes das personagens falantes da história, no modelo de TTS da história (o escolhido ou o do ambiente; sugere as que faltam).
 * `options` = vozes do modelo para os seletores (vazio quando o modelo tem uma voz só). Para comparar vários modelos use getVoiceCatalogForStory.
 */
export async function getStoryVoices(
  storyId: string,
): Promise<VoiceActionResult<{ voices: StoryVoices | null; multiVoice: boolean; model: string; options: VoiceOption[] }>> {
  const viewer = await requireAdmin();
  const parsed = z.uuid().safeParse(storyId);
  if (!parsed.success) return { ok: false, error: "História inválida." };
  try {
    const chosen = await storyModel(viewer.id, parsed.data);
    const model = chosen.model;
    const multiVoice = isMultiVoiceModel(model);
    if (!multiVoice) return { ok: true, voices: null, multiVoice, model, options: [] };
    const voices = await withViewer(viewer.id, async (tx) => {
      const cast = await ensureStoryVoices(tx, parsed.data, model);
      // Modelo escolhido pela admin: o narrador é a voz gravada nele (a cast do ensureStoryVoices sugere e não grava nesse caso).
      return chosen.explicit ? { ...cast, narrator: chosen.voice, narratorSuggested: false } : cast;
    });
    return { ok: true, voices, multiVoice, model, options: [...voicesFor(model)] };
  } catch {
    return { ok: false, error: "Não foi possível carregar as vozes." };
  }
}

/**
 * Salva o modelo e a voz do narrador da história. `narratorTtsModel`: um dos modelos selecionáveis (xAI, ElevenLabs, Gemini,
 * MiniMax), ou `null` para voltar ao modelo do ambiente; ausente = não muda o modelo. A voz é validada CONTRA o modelo
 * efetivo (o escolhido; senão o da história; senão o do ambiente), nunca contra o modelo global. Trocar só o modelo, sem
 * `narrator`, mantém a voz se ela existir no modelo novo e senão usa a padrão dele. `characters` (voz por personagem) é aceito
 * por compatibilidade e ignorado: a narração é sempre da narradora.
 */
export async function saveStoryVoices(input: {
  storyId: string;
  narratorTtsModel?: string | null;
  narrator?: string;
  characters?: Record<string, string>;
}): Promise<VoiceActionResult<{ model: string; voice: string; estimatedCostUsd: number }>> {
  const viewer = await requireAdmin();
  const parsed = z
    .object({
      storyId: z.uuid(),
      narratorTtsModel: z.string().nullable().optional(),
      narrator: z.string().optional(),
      characters: z.record(z.string(), z.string()).default({}),
    })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "Voz inválida para o modelo de narração." };
  const { storyId, narratorTtsModel, narrator } = parsed.data;
  if (narratorTtsModel != null && !isSelectableTtsModel(narratorTtsModel)) return { ok: false, error: "Modelo de voz inválido." };

  let current;
  try {
    current = await storyModel(viewer.id, storyId);
  } catch {
    return { ok: false, error: "Não foi possível salvar a voz do narrador." };
  }
  const model = narratorTtsModel === undefined ? current.model : (narratorTtsModel ?? veniceModels.tts());
  if (!isMultiVoiceModel(model)) return { ok: false, error: `O modelo de voz (${model}) não tem vozes por personagem.` };
  if (narrator !== undefined && !isVoiceFor(model, narrator)) return { ok: false, error: `Voz inválida para o modelo ${ttsModelLabel(model)}.` };
  const modelChanged = narratorTtsModel !== undefined && model !== current.model;
  const voice = narrator ?? (modelChanged ? defaultNarratorVoice(model) : current.voice);

  try {
    await withViewer(viewer.id, async (tx) => {
      const saved = await tx
        .update(stories)
        .set({ narrator_voice: voice, ...(narratorTtsModel !== undefined ? { narrator_tts_model: narratorTtsModel } : {}) })
        .where(eq(stories.id, storyId))
        .returning({ words: stories.word_count, language: stories.original_language });
      if (!saved.length) throw new Error("not_found");
    });
  } catch (e) {
    if (e instanceof Error && e.message === "not_found") return { ok: false, error: "História não encontrada." };
    return { ok: false, error: "Não foi possível salvar a voz do narrador." };
  }
  revalidatePath(`/admin/historias/${storyId}`);
  const estimate = await renarrationEstimate(viewer.id, storyId, model);
  return { ok: true, model, voice, estimatedCostUsd: estimate?.estimatedCostUsd ?? 0 };
}

/**
 * Narra de novo a história INTEIRA com o modelo e a voz salvos na história. Cria uma geração só de narração e devolve o
 * `jobId`: a tela leva o admin para /admin/gerar/<jobId>, que roda os lotes. O áudio antigo só é trocado
 * (e apagado) quando o novo fica pronto. `estimatedCostUsd` = referência pelo tamanho do texto, no modelo da história.
 */
export async function renarrateStory(storyId: string): Promise<VoiceActionResult<{ jobId: string; estimatedCostUsd: number; model: string }>> {
  const viewer = await requireAdmin();
  if (!veniceEnabled()) return { ok: false, error: "Configure VENICE_API_KEY no .env.local para narrar." };
  const parsed = z.uuid().safeParse(storyId);
  if (!parsed.success) return { ok: false, error: "História inválida." };
  const estimate = await renarrationEstimate(viewer.id, parsed.data);
  if (!estimate) return { ok: false, error: "História não encontrada." };
  try {
    const { jobId } = await createNarrationJob({ storyId: parsed.data, userId: viewer.id });
    revalidatePath(`/admin/historias/${parsed.data}`);
    return { ok: true, jobId, estimatedCostUsd: estimate.estimatedCostUsd, model: estimate.model };
  } catch (e) {
    return { ok: false, error: publicErrorMessage(e, "Não foi possível iniciar a narração.") };
  }
}

/** Custo de referência de narrar a história inteira no modelo da história (ou em `modelOverride`); mesma conta de renarrateStory. */
async function renarrationEstimate(viewerId: string, storyId: string, modelOverride?: string) {
  const data = await withViewer(viewerId, async (tx) => {
    const [story] = await tx.select({ word_count: stories.word_count, original_language: stories.original_language }).from(stories).where(eq(stories.id, storyId)).limit(1);
    if (!story) return null;
    return { story, chosen: await storyNarrationVoice(tx, storyId) };
  });
  if (!data) return null;
  const model = modelOverride ?? data.chosen.model;
  return {
    estimatedCostUsd: ttsCostUsd(data.story.word_count * charsPerWordFor(data.story.original_language), model),
    words: data.story.word_count,
    model,
  };
}

/**
 * Valor oficial para a tela mostrar antes de confirmar "Renarrar história", no modelo SALVO na história. Não chama a Venice.
 * `refusesExplicit`: o modelo (ElevenLabs/Gemini) recusa cena de sexo, então a narração falha em histórias médias/intensas.
 */
export async function estimateRenarration(
  storyId: string,
): Promise<VoiceActionResult<{ estimatedCostUsd: number; words: number; model: string; modelLabel: string; pricePerMillionUsd: number; refusesExplicit: boolean }>> {
  const viewer = await requireAdmin();
  const parsed = z.uuid().safeParse(storyId);
  if (!parsed.success) return { ok: false, error: "História inválida." };
  const estimate = await renarrationEstimate(viewer.id, parsed.data);
  if (!estimate) return { ok: false, error: "História não encontrada." };
  return {
    ok: true,
    ...estimate,
    modelLabel: ttsModelLabel(estimate.model),
    pricePerMillionUsd: ttsPricePerMillionUsd(estimate.model),
    refusesExplicit: modelRefusesExplicit(estimate.model),
  };
}

/** Anti-abuso da prévia: uma por segundo POR MODELO (cada modelo tem o próprio limite de requisições na Venice). */
const lastSampleAt = new Map<string, number>();

/**
 * Prévia de uma voz (data URL MP3 pronto para <audio src>). `text` = trecho real da história (até VOICE_SAMPLE_MAX_CHARS = 400
 * caracteres; marcação de história e marcadores de outros modelos saem; vazio = a frase de teste do idioma). `model` = um dos
 * modelos selecionáveis (xAI, ElevenLabs, Gemini, MiniMax); ausente = o do ambiente. A voz é validada contra ESSE modelo.
 * `costUsd` = caracteres realmente enviados × preço do modelo. ElevenLabs e Gemini recusam texto sexual: o erro diz isso.
 */
export async function previewVoice(voice: string, text?: string, language?: string, model?: string): Promise<VoiceActionResult<{ audio: string; costUsd: number; model: string; characters: number }>> {
  await requireAdmin();
  if (!veniceEnabled()) return { ok: false, error: "Configure VENICE_API_KEY no .env.local para ouvir as vozes." };
  const ttsModel = model ?? veniceModels.tts();
  if (model !== undefined && !isSelectableTtsModel(model)) return { ok: false, error: "Modelo de voz inválido." };
  if (!isMultiVoiceModel(ttsModel)) return { ok: false, error: `O modelo de voz atual (${ttsModel}) não tem vozes por personagem (use tts-xai-v1).` };
  if (!isVoiceFor(ttsModel, voice)) return { ok: false, error: `Voz inválida para o modelo ${ttsModelLabel(ttsModel)}.` };
  const last = lastSampleAt.get(ttsModel) ?? 0;
  if (Date.now() - last < SAMPLE_COOLDOWN_MS) return { ok: false, error: "Aguarde um instante entre as amostras." };
  lastSampleAt.set(ttsModel, Date.now());

  // Sem texto, a amostra é a frase do idioma (pt-BR, en, es, fr; outro: inglês) e o TTS recebe o código dele.
  const lang = language && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/.test(language) ? language : undefined;
  const excerpt = text ? plainTextForNarration(text.slice(0, VOICE_SAMPLE_MAX_CHARS * 2)).replace(/\s+/g, " ").trim() : "";
  const raw = (excerpt || (lang ? voiceSampleText(lang) : VOICE_SAMPLE_TEXT)).slice(0, VOICE_SAMPLE_MAX_CHARS);
  const sample = ttsInputFor(raw, ttsModel);
  if (!sample.trim()) return { ok: false, error: "O trecho ficou vazio. Escolha um trecho com texto." };
  try {
    const audio = await speech(sample, { voice, model: ttsModel, language: lang });
    return { ok: true, audio: `data:audio/mpeg;base64,${audio.toString("base64")}`, costUsd: ttsCostUsd(sample.length, ttsModel), model: ttsModel, characters: sample.length };
  } catch (e) {
    return { ok: false, error: ttsRefusalMessage(e, ttsModel) ?? publicErrorMessage(e, "Não foi possível gerar a amostra.") };
  }
}
