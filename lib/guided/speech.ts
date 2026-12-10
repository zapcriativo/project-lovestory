import "server-only";
import { randomUUID } from "node:crypto";
import { parseWav, trimPiece } from "@/lib/audio/pcm";
import { encodeMp3 } from "@/lib/audio/mp3-encode";
import { mp3DurationSeconds } from "@/lib/mp3";
import { ttsCostUsd } from "@/lib/ai/estimate";
import { ttsFamily } from "@/lib/ai/voices";
import { speechWithRateLimit } from "@/lib/venice/client";
import { storage } from "@/lib/storage";
import { guidedTtsText } from "@/lib/guided/speech-text";

// Narração de UMA fala do Prazer Guiado: TTS na voz/modelo/velocidade da narradora, aparado nas pontas (xAI em WAV) e
// gravado em guided-media/linhas/<id>-<hex>.mp3. As marcas ([breath]/[sigh]/[moan]/[pause]) vão no texto e, no xAI, a
// fala inteira vai em <soft> (guidedTtsText). Nenhuma transação fica aberta aqui: quem chama grava o caminho depois.

export const GUIDED_MEDIA_BUCKET = "guided-media";

export type GuidedVoice = { voice: string; model: string; speed: number };

export type NarratedLine = { path: string; seconds: number; costUsd: number; characters: number };

export async function narrateGuidedLineAudio(line: { id: string; text: string }, voice: GuidedVoice): Promise<NarratedLine> {
  const input = guidedTtsText(line.text, voice.model);
  if (!input) throw new Error("Fala vazia.");
  const xai = ttsFamily(voice.model) === "xai";
  const { audio } = await speechWithRateLimit(input, {
    voice: voice.voice,
    model: voice.model,
    format: xai ? "wav" : "mp3",
    speed: voice.speed,
    language: "pt-BR",
    timeoutMs: 60_000,
  });
  let mp3: Buffer;
  let seconds: number;
  if (xai) {
    const pcm = trimPiece(parseWav(new Uint8Array(audio)));
    if (!pcm.samples.length) throw new Error("A narração voltou sem som. Tente de novo.");
    mp3 = encodeMp3(pcm);
    seconds = pcm.samples.length / pcm.sampleRate;
  } else {
    mp3 = audio;
    seconds = mp3DurationSeconds(new Uint8Array(audio));
  }
  const path = `linhas/${line.id}-${randomUUID().slice(0, 8)}.mp3`;
  const { error } = await storage(GUIDED_MEDIA_BUCKET).upload(path, mp3, { contentType: "audio/mpeg" });
  if (error) throw new Error("Falha ao salvar o áudio da fala.");
  return { path, seconds: Math.max(0.1, Math.round(seconds * 100) / 100), costUsd: ttsCostUsd(input.length, voice.model), characters: input.length };
}
