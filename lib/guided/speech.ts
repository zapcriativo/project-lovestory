import "server-only";
import { randomUUID } from "node:crypto";
import { parseWav, trimPiece } from "@/lib/audio/pcm";
import { encodeMp3 } from "@/lib/audio/mp3-encode";
import { mp3DurationSeconds } from "@/lib/mp3";
import { ttsCostUsd } from "@/lib/ai/estimate";
import { ttsFamily } from "@/lib/ai/voices";
import { ttsRefusalMessage } from "@/lib/ai/tts-batch";
import { speechWithRateLimit } from "@/lib/venice/client";
import { storage } from "@/lib/storage";
import type { GuidedDelivery, GuidedLineKind } from "@/lib/guided/options";
import { guidedTtsText } from "@/lib/guided/speech-text";
import { splitGuidedMusicTags } from "@/lib/guided/tags";

// Narração de UMA fala do Prazer Guiado: TTS na voz/modelo da narradora, aparado nas pontas (xAI em WAV) e gravado em
// guided-media/linhas/<id>-<hex>.mp3. A fala é dividida nas marcas [playmusic]/[pausemusic] e [pauseXs] e CADA PARTE vira um
// arquivo (lib/guided/tags.ts); sem marcas é um arquivo só, como antes. O silêncio [pauseXs] NÃO gera áudio nem custo: só
// parte a fala; os segundos são lidos do texto atual na hora de montar o plano (lib/guided/session.ts). As marcas de som e o embrulho (<soft>/<whisper>/<loud>)
// vêm de guidedTtsText. Nenhuma transação fica aberta aqui: quem chama grava os caminhos depois.

export const GUIDED_MEDIA_BUCKET = "guided-media";

export type GuidedVoice = { voice: string; model: string; speed: number };

/** Variação aleatória de velocidade por fala (±4% em torno da velocidade da narradora), contra o ritmo de máquina. */
export const GUIDED_SPEED_JITTER = 0.04;

/** Velocidade desta fala: a da narradora com uma pequena variação, dentro do intervalo do xAI (0,7–1,5). */
export function jitterGuidedSpeed(base: number, rand: () => number = Math.random): number {
  const v = base * (1 + (rand() * 2 - 1) * GUIDED_SPEED_JITTER);
  return Math.round(Math.min(1.5, Math.max(0.7, v)) * 100) / 100;
}

/** Uma parte narrada. `path` null = parte só com a ação de música (marca no fim da fala). */
export type NarratedPart = { path: string | null; seconds: number; music: "play" | "pause" | null; text: string };

export type NarratedLine = {
  /** Áudio que o admin escuta: o da primeira parte falada. */
  path: string;
  /** Soma das partes faladas. */
  seconds: number;
  costUsd: number;
  characters: number;
  /** Só quando a fala tem marca de música ou foi partida por um silêncio [pauseXs] (2+ partes faladas); senão, null (um arquivo só). */
  parts: NarratedPart[] | null;
};

/**
 * Custo já cobrado pela Venice quando a narração falhou no meio (partes anteriores pagas). Fica na própria exceção
 * (`costUsd`, sem `cause`, para publicErrorMessage continuar tratando o erro original) e quem chama soma no total.
 */
export function spentCostOf(e: unknown): number {
  const v = typeof e === "object" && e !== null ? Number((e as { costUsd?: unknown }).costUsd ?? 0) : 0;
  return Number.isFinite(v) && v > 0 ? v : 0;
}

/** Anexa o custo gasto à exceção (cria um Error se vier outra coisa). */
export function withSpentCost(e: unknown, costUsd: number): Error {
  const err = e instanceof Error ? e : new Error(typeof e === "string" ? e : "Falha ao narrar a fala.");
  if (costUsd > 0) (err as Error & { costUsd?: number }).costUsd = Math.round((spentCostOf(err) + costUsd) * 1e6) / 1e6;
  return err;
}

export async function narrateGuidedLineAudio(
  line: { id: string; text: string; kind?: GuidedLineKind; delivery?: GuidedDelivery },
  voice: GuidedVoice,
): Promise<NarratedLine> {
  const textParts = splitGuidedMusicTags(line.text);
  if (!textParts.some((p) => p.text && guidedTtsText(p.text, voice.model))) throw new Error("Fala vazia.");
  const xai = ttsFamily(voice.model) === "xai";
  const speed = jitterGuidedSpeed(voice.speed);
  const hasMusic = textParts.some((p) => p.music);
  const uploaded: string[] = [];
  const narrated: NarratedPart[] = [];
  let costUsd = 0;
  let characters = 0;
  try {
    for (const part of textParts) {
      const input = part.text ? guidedTtsText(part.text, voice.model, { kind: line.kind, delivery: line.delivery }) : "";
      if (!input) {
        // Só a ação de música (marca no fim da fala): sem áudio.
        if (part.music) narrated.push({ path: null, seconds: 0, music: part.music, text: "" });
        continue;
      }
      const { audio } = await speechWithRateLimit(input, {
        voice: voice.voice,
        model: voice.model,
        format: xai ? "wav" : "mp3",
        speed,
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
      uploaded.push(path);
      costUsd += ttsCostUsd(input.length, voice.model);
      characters += input.length;
      narrated.push({ path, seconds: Math.max(0.1, Math.round(seconds * 100) / 100), music: part.music, text: part.text });
    }
  } catch (e) {
    // Não deixa parte órfã no bucket se uma delas falhar no meio.
    if (uploaded.length) await storage(GUIDED_MEDIA_BUCKET).remove(uploaded).catch(() => undefined);
    // As partes que já passaram pelo TTS foram cobradas mesmo com os arquivos descartados: o custo vai junto.
    // ElevenLabs/Gemini recusam texto sexual (500/400): a mensagem explica em vez de mostrar o erro cru da Venice.
    const refusal = ttsRefusalMessage(e, voice.model);
    throw withSpentCost(refusal ? new Error(refusal) : e, costUsd);
  }
  const spoken = narrated.filter((p) => p.path);
  return {
    path: spoken[0].path!,
    seconds: Math.round(spoken.reduce((s, p) => s + p.seconds, 0) * 100) / 100,
    costUsd,
    characters,
    parts: hasMusic || spoken.length > 1 ? narrated : null,
  };
}
