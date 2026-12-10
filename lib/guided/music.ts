// Prazer Guiado: músicas de fundo (instrumentais, em loop no player, abaixando durante as falas). Puro.
// Mesmo modelo/preço da música da cena dos contos (lib/ai/music.ts: sonilo-v1-1-music, 90 s, licenciada para uso
// comercial); MUSIC_PREFIX sempre primeiro (sem voz, sem letra, sem gemido).

import { DEFAULT_MUSIC_MODEL, DEFAULT_MUSIC_SECONDS, MUSIC_PREFIX, musicCostUsd, musicSpec } from "@/lib/ai/music";

export type GuidedMusicPreset = { title: string; prompt: string };

const COMMON =
  "Slow tempo (60-80 BPM), low and even dynamics, no sudden changes, no drops, no build-ups. Mixed to sit quietly under a spoken voice. Smooth start and an ending that loops back seamlessly.";

/** As 5 músicas iniciais (o admin pode criar outras com prompt próprio). */
export const GUIDED_MUSIC_PRESETS: readonly GuidedMusicPreset[] = [
  { title: "Soul lento", prompt: "Slow sensual soul instrumental: warm Rhodes electric piano, soft bass, gentle brushed drums, a mellow guitar." },
  { title: "R&B instrumental", prompt: "Smooth late-night R&B instrumental: deep soft bass, warm pads, light finger snaps, silky synth chords." },
  { title: "Lounge", prompt: "Elegant lounge instrumental: soft downtempo groove, warm upright bass, muted guitar, velvet pads, candlelit hotel bar mood." },
  { title: "Jazz suave", prompt: "Soft late-night jazz instrumental: brushed drums, upright bass, gentle piano trio, a breathy tenor saxophone far in the background." },
  { title: "Ambient relax", prompt: "Calm ambient instrumental: slow evolving warm pads, soft piano notes with long reverb, deep and intimate, no beat." },
];

/** Prompt final: prefixo obrigatório + estilo + regras de mixagem, cortado no limite do modelo. */
export function buildGuidedMusicPrompt(style: string, model: string = DEFAULT_MUSIC_MODEL): string {
  const clean = style.replace(/\s+/g, " ").trim();
  return [MUSIC_PREFIX, `Background music for an adult couple's intimate night: ${clean}`, COMMON].join(" ").slice(0, musicSpec(model).promptLimit).trim();
}

export const GUIDED_MUSIC_SECONDS = DEFAULT_MUSIC_SECONDS;

export function guidedMusicCostUsd(seconds: number = GUIDED_MUSIC_SECONDS, model: string = DEFAULT_MUSIC_MODEL): number {
  return musicCostUsd(seconds, model);
}
