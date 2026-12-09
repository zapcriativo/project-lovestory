"use server";

import { publicErrorMessage } from "@/lib/safe-error";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { requireAdmin } from "@/lib/data";
import { withViewer } from "@/lib/db/client";
import { characters, stories } from "@/lib/db/schema";
import { ensureStoryVoices, type StoryVoices } from "@/lib/ai/voice-cast";
import { createNarrationJob } from "@/lib/ai/pipeline";
import { isMultiVoiceModel, speech, veniceEnabled, veniceModels } from "@/lib/venice/client";
import { charsPerWordFor, ttsCostUsd } from "@/lib/ai/estimate";
import { VOICE_SAMPLE_MAX_CHARS, VOICE_SAMPLE_TEXT, voiceIdSchemaFor, voiceSampleText, voicesFor, type VoiceOption } from "@/lib/ai/voices";

// Vozes da narração. Escritas como a admin logada (RLS: só admin altera personagens e histórias).

export type VoiceActionResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const SAMPLE_COOLDOWN_MS = 1_000;

/**
 * Narrador e vozes das personagens falantes da história, no modelo de TTS em uso (sugere as que faltam).
 * `options` = vozes do modelo para os seletores (vazio quando o modelo tem uma voz só).
 */
export async function getStoryVoices(
  storyId: string,
): Promise<VoiceActionResult<{ voices: StoryVoices | null; multiVoice: boolean; model: string; options: VoiceOption[] }>> {
  const viewer = await requireAdmin();
  const parsed = z.uuid().safeParse(storyId);
  if (!parsed.success) return { ok: false, error: "História inválida." };
  const model = veniceModels.tts();
  const multiVoice = isMultiVoiceModel(model);
  if (!multiVoice) return { ok: true, voices: null, multiVoice, model, options: [] };
  try {
    const voices = await withViewer(viewer.id, (tx) => ensureStoryVoices(tx, parsed.data, model));
    return { ok: true, voices, multiVoice, model, options: [...voicesFor(model)] };
  } catch {
    return { ok: false, error: "Não foi possível carregar as vozes." };
  }
}

/** Salva as vozes escolhidas na revisão: narrador (por história) e personagens (valem para todas as histórias). */
export async function saveStoryVoices(input: { storyId: string; narrator?: string; characters?: Record<string, string> }): Promise<VoiceActionResult> {
  const viewer = await requireAdmin();
  const model = veniceModels.tts();
  if (!isMultiVoiceModel(model)) return { ok: false, error: `O modelo de voz atual (${model}) não tem vozes por personagem.` };
  const voiceId = voiceIdSchemaFor(model);
  const parsed = z
    .object({ storyId: z.uuid(), narrator: voiceId.optional(), characters: z.record(z.uuid(), voiceId).default({}) })
    .safeParse(input);
  if (!parsed.success) return { ok: false, error: "Voz inválida para o modelo de narração atual." };
  const { storyId, narrator, characters: voices } = parsed.data;

  if (narrator) {
    try {
      await withViewer(viewer.id, (tx) => tx.update(stories).set({ narrator_voice: narrator }).where(eq(stories.id, storyId)));
    } catch {
      return { ok: false, error: "Não foi possível salvar a voz do narrador." };
    }
  }
  for (const [id, voice] of Object.entries(voices)) {
    try {
      await withViewer(viewer.id, (tx) => tx.update(characters).set({ voice }).where(eq(characters.id, id)));
    } catch {
      return { ok: false, error: "Não foi possível salvar a voz de uma personagem." };
    }
  }
  revalidatePath(`/admin/historias/${storyId}`);
  return { ok: true };
}

/**
 * Narra de novo a história INTEIRA com as vozes atuais. Cria uma geração só de narração e devolve o
 * `jobId`: a tela leva o admin para /admin/gerar/<jobId>, que roda os lotes. O áudio antigo só é trocado
 * (e apagado) quando o novo fica pronto. `estimatedCostUsd` = referência pelo tamanho do texto.
 */
export async function renarrateStory(storyId: string): Promise<VoiceActionResult<{ jobId: string; estimatedCostUsd: number }>> {
  const viewer = await requireAdmin();
  if (!veniceEnabled()) return { ok: false, error: "Configure VENICE_API_KEY no .env.local para narrar." };
  const parsed = z.uuid().safeParse(storyId);
  if (!parsed.success) return { ok: false, error: "História inválida." };
  const estimate = await renarrationEstimate(viewer.id, parsed.data);
  if (!estimate) return { ok: false, error: "História não encontrada." };
  try {
    const { jobId } = await createNarrationJob({ storyId: parsed.data, userId: viewer.id });
    revalidatePath(`/admin/historias/${parsed.data}`);
    return { ok: true, jobId, estimatedCostUsd: estimate.estimatedCostUsd };
  } catch (e) {
    return { ok: false, error: publicErrorMessage(e, "Não foi possível iniciar a narração.") };
  }
}

/** Custo de referência de narrar a história inteira no modelo de TTS em uso (mesma conta de renarrateStory). */
async function renarrationEstimate(viewerId: string, storyId: string): Promise<{ estimatedCostUsd: number; words: number } | null> {
  const [story] = await withViewer(viewerId, (tx) => tx.select({ word_count: stories.word_count, original_language: stories.original_language }).from(stories).where(eq(stories.id, storyId)).limit(1));
  if (!story) return null;
  return { estimatedCostUsd: ttsCostUsd(story.word_count * charsPerWordFor(story.original_language), veniceModels.tts()), words: story.word_count };
}

/** Valor oficial para a tela mostrar antes de confirmar "Renarrar história". Não chama a Venice. */
export async function estimateRenarration(storyId: string): Promise<VoiceActionResult<{ estimatedCostUsd: number; words: number }>> {
  const viewer = await requireAdmin();
  const parsed = z.uuid().safeParse(storyId);
  if (!parsed.success) return { ok: false, error: "História inválida." };
  const estimate = await renarrationEstimate(viewer.id, parsed.data);
  if (!estimate) return { ok: false, error: "História não encontrada." };
  return { ok: true, ...estimate };
}

let lastSampleAt = 0;

/**
 * Amostra curta (≈150 caracteres, custo ínfimo) para pré-ouvir uma voz do modelo em uso. Devolve um data URL
 * MP3 pronto para <audio src>. Só funciona com modelo de vozes por personagem (xAI ou MiniMax).
 */
export async function previewVoice(voice: string, text?: string, language?: string): Promise<VoiceActionResult<{ audio: string; costUsd: number }>> {
  await requireAdmin();
  if (!veniceEnabled()) return { ok: false, error: "Configure VENICE_API_KEY no .env.local para ouvir as vozes." };
  const model = veniceModels.tts();
  if (!isMultiVoiceModel(model)) return { ok: false, error: `O modelo de voz atual (${model}) não tem vozes por personagem (use tts-xai-v1).` };
  const parsedVoice = voiceIdSchemaFor(model).safeParse(voice);
  if (!parsedVoice.success) return { ok: false, error: "Voz inválida para o modelo de narração atual." };
  if (Date.now() - lastSampleAt < SAMPLE_COOLDOWN_MS) return { ok: false, error: "Aguarde um instante entre as amostras." };
  lastSampleAt = Date.now();

  // Sem texto, a amostra é a frase do idioma (pt-BR, en, es, fr; outro: inglês) e o TTS recebe o código dele.
  const lang = language && /^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/.test(language) ? language : undefined;
  const sample = (text?.trim() || (lang ? voiceSampleText(lang) : VOICE_SAMPLE_TEXT)).slice(0, VOICE_SAMPLE_MAX_CHARS);
  try {
    const audio = await speech(sample, { voice: parsedVoice.data, model, language: lang });
    return { ok: true, audio: `data:audio/mpeg;base64,${audio.toString("base64")}`, costUsd: ttsCostUsd(sample.length, model) };
  } catch (e) {
    return { ok: false, error: publicErrorMessage(e, "Não foi possível gerar a amostra.") };
  }
}
