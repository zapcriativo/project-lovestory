// Plano da narração com várias vozes: junta trechos consecutivos da mesma voz em pedidos de TTS
// (até o limite de caracteres) e põe marcadores de pausa do modelo entre eles.
// Puro e testável; não altera o texto da história.
//
// Marcadores por modelo (testados com chamadas reais na Venice, dez/2026):
//   MiniMax: `<#0.4#>` com a duração em segundos.
//   xAI:     `[pause]` (≈ +0,9 s) e `[long-pause]` (≈ +1,2 s), inclusive no fim do pedido. SSML `<break>`
//            e `<#x#>` são ignorados (não são lidos em voz alta, mas não pausam). Pausa curta (< 0,7 s)
//            não leva marcador: o xAI já respira entre frases (~0,5 s).
//   Outros (Kokoro etc.): sem marcador.

import { splitForTts, type NarrationSegment } from "@/lib/story-text";
import { ttsFamily } from "@/lib/ai/voices";
import type { Intensity } from "@/lib/ai/prompts";

export const PAUSE = {
  speakerChange: 0.4,
  paragraph: 0.5,
  scene: 1.2,
} as const;

/** Cenas mais intensas pedem um ritmo mais lento, com pausas maiores. */
export const PAUSE_SCALE: Record<Intensity, number> = { leve: 1, media: 1.25, intensa: 1.5 };

export type PauseStyle = "minimax" | "xai" | "none";

export function pauseStyleFor(model: string): PauseStyle {
  return ttsFamily(model) ?? "none";
}

/** Limiares do xAI (segundos pedidos → marcador). */
export const XAI_PAUSE = { pause: 0.7, longPause: 1.1 } as const;

/** Marcador de pausa no estilo do modelo ("" quando não há). */
export function pauseMarker(seconds: number, style: PauseStyle = "minimax"): string {
  if (style === "minimax") return seconds > 0 ? `<#${Math.min(seconds, 5).toFixed(1)}#>` : "";
  if (style === "xai") return seconds >= XAI_PAUSE.longPause ? "[long-pause]" : seconds >= XAI_PAUSE.pause ? "[pause]" : "";
  return "";
}

const MARKER_RESERVE = 14; // `[long-pause]` / `<#1.8#>` + espaço

export type TtsRequest = { voice: string; text: string };

export type NarrationPlanOptions = {
  maxChars: number;
  /** Voz do narrador. */
  narratorVoice: string;
  /** Nome da personagem → voz. Quem não estiver aqui é lido pelo narrador. */
  voices: ReadonlyMap<string, string>;
  /** Sintaxe de pausa do modelo (padrão: minimax). "none" = nenhum marcador no texto. */
  pauses?: PauseStyle;
  pauseScale?: number;
};

export function voiceFor(segment: Pick<NarrationSegment, "speaker">, opts: Pick<NarrationPlanOptions, "narratorVoice" | "voices">) {
  return (segment.speaker && opts.voices.get(segment.speaker)) || opts.narratorVoice;
}

export function buildNarrationPlan(segments: NarrationSegment[], opts: NarrationPlanOptions): TtsRequest[] {
  const scale = opts.pauseScale ?? 1;
  const style = opts.pauses ?? "minimax";
  const limit = style === "none" ? opts.maxChars : opts.maxChars - MARKER_RESERVE;
  const gap = (seconds: number) => {
    const marker = pauseMarker(seconds * scale, style);
    return marker ? ` ${marker}` : "";
  };
  const breakGap = (b: NarrationSegment["breakAfter"], change: boolean) =>
    b === "scene" ? PAUSE.scene : b === "paragraph" ? (change ? Math.max(PAUSE.paragraph, PAUSE.speakerChange) : PAUSE.paragraph) : change ? PAUSE.speakerChange : 0;

  const plan: TtsRequest[] = [];
  let current: { voice: string; text: string; lastBreak: NarrationSegment["breakAfter"] } | null = null;
  const close = (nextVoice: string | null, nextBreak: NarrationSegment["breakAfter"]) => {
    if (!current) return;
    // A pausa entre dois pedidos vai no fim do primeiro (o MP3 sai com o silêncio embutido).
    const seconds = breakGap(nextBreak, nextVoice !== null && nextVoice !== current.voice);
    plan.push({ voice: current.voice, text: current.text + (nextVoice !== null && seconds ? gap(seconds) : "") });
    current = null;
  };

  for (const segment of segments) {
    const voice = voiceFor(segment, opts);
    const pieces = splitForTts(segment.text, limit);
    pieces.forEach((piece, i) => {
      const lastPiece = i === pieces.length - 1;
      const joinBreak = current?.lastBreak ?? "none";
      if (current && current.voice === voice) {
        const joiner = joinBreak === "none" ? " " : gap(breakGap(joinBreak, false)) + " ";
        if ((current.text + joiner + piece).length <= limit) {
          current.text += joiner + piece;
          current.lastBreak = lastPiece ? segment.breakAfter : "none";
          return;
        }
      }
      close(voice, joinBreak);
      current = { voice, text: piece, lastBreak: lastPiece ? segment.breakAfter : "none" };
    });
  }
  close(null, "none");
  return plan.filter((r) => r.text.trim());
}

/** Total de caracteres enviados ao TTS (é o que a Venice cobra). */
export function planCharacters(plan: TtsRequest[]) {
  return plan.reduce((sum, r) => sum + r.text.length, 0);
}
