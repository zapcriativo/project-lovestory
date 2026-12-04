// Música de fundo da cena íntima principal: faixa instrumental suave (sem voz, sem letra), sensual e romântica,
// que o player toca baixinho por cima do som ambiente só durante a cena (fade-in no começo, fade-out no fim).
// Regras puras, testáveis (modelos, prompt, duração e custo).
//
// Modelos de música da Venice (GET /models?type=music, dez/2026). Nenhum faz loop, então o player repete a
// faixa se a cena for mais longa (com crossfade). Escolha padrão: Sonilo V1.1 Music — "licensed,
// commercial-use-safe" (importa para um produto pago), sem letra, US$ 0,002875/s (90 s ≈ US$ 0,26), M4A.
// Troca por VENICE_MUSIC_MODEL (ex.: elevenlabs-music, US$ 0,69 até 60 s, MP3, instrumental forçado; ou
// elevenlabs-sound-effects-v2, US$ 0,0023/s, até 22 s, com loop sem emenda — o fallback do som ambiente).

import type { Intensity } from "@/lib/ai/prompts";

export type MusicModelSpec = {
  /** Preço: por segundo, por bloco de 60 s (arredonda para cima) ou fixo por geração. */
  price: { perSecond: number } | { per60s: number } | { flat: number };
  minSeconds: number;
  maxSeconds: number;
  promptLimit: number;
  /** Aceita force_instrumental (manda true). */
  forceInstrumental: boolean;
  /** Aceita loop (emenda sem costura). */
  loop: boolean;
  /** O arquivo devolvido: extensão e content-type aceitos pelo bucket story-media. */
  file: { ext: string; contentType: string };
};

export const MUSIC_MODELS: Record<string, MusicModelSpec> = {
  "sonilo-v1-1-music": {
    price: { perSecond: 0.002875 },
    minSeconds: 1,
    maxSeconds: 600,
    promptLimit: 4096,
    forceInstrumental: false,
    loop: false,
    file: { ext: "m4a", contentType: "audio/mp4" },
  },
  "elevenlabs-music": {
    price: { per60s: 0.69 },
    minSeconds: 3,
    maxSeconds: 600,
    promptLimit: 4096,
    forceInstrumental: true,
    loop: false,
    file: { ext: "mp3", contentType: "audio/mpeg" },
  },
  "stable-audio-25": {
    price: { flat: 0.19 },
    minSeconds: 5,
    maxSeconds: 190,
    promptLimit: 500,
    forceInstrumental: false,
    loop: false,
    file: { ext: "wav", contentType: "audio/wav" },
  },
  "elevenlabs-sound-effects-v2": {
    price: { perSecond: 0.0023 },
    minSeconds: 1,
    maxSeconds: 22,
    promptLimit: 450,
    forceInstrumental: false,
    loop: true,
    file: { ext: "mp3", contentType: "audio/mpeg" },
  },
};

export const DEFAULT_MUSIC_MODEL = "sonilo-v1-1-music";
/** Duração padrão pedida (s): o player repete a faixa se a cena for mais longa. */
export const DEFAULT_MUSIC_SECONDS = 90;

/** Especificação do modelo (desconhecido: trata como o padrão, por segundo). */
export function musicSpec(model: string): MusicModelSpec {
  return MUSIC_MODELS[model] ?? MUSIC_MODELS[DEFAULT_MUSIC_MODEL];
}

/** Segundos a pedir: a duração da cena + 10 s (se conhecida), no máximo `wanted` e dentro dos limites do modelo. */
export function musicSeconds(model: string, wanted: number = DEFAULT_MUSIC_SECONDS, sceneSeconds?: number | null): number {
  const spec = musicSpec(model);
  const target = sceneSeconds && sceneSeconds > 0 ? Math.min(wanted, Math.ceil(sceneSeconds) + 10) : wanted;
  return Math.max(spec.minSeconds, Math.min(spec.maxSeconds, Math.max(30, Math.round(target))));
}

/** US$ de uma faixa de `seconds` segundos no modelo. */
export function musicCostUsd(seconds: number = DEFAULT_MUSIC_SECONDS, model: string = DEFAULT_MUSIC_MODEL): number {
  const s = Math.max(0, seconds);
  const price = musicSpec(model).price;
  if ("perSecond" in price) return s * price.perSecond;
  if ("per60s" in price) return Math.max(1, Math.ceil(s / 60)) * price.per60s;
  return price.flat;
}

/** Obrigatório e primeiro (o prompt pode ser cortado no limite do modelo). */
export const MUSIC_PREFIX =
  "Instrumental only: no vocals, no singing, no lyrics, no humming, no spoken words, no moaning or human sounds.";

const MOOD: Record<Intensity, string> = {
  leve: "tender, delicate and romantic, gentle warmth",
  media: "warm, sensual and romantic, intimate and slow",
  intensa: "sensual, slow-burning and passionate but never aggressive, deep and intimate",
};

/**
 * Prompt da música da cena (em inglês, que os modelos entendem melhor). `place`: o som ambiente da parte 1
 * (inglês) ou o cenário da bíblia (pt-BR); dá a cor local (ex.: violão em Paraty, piano num bar de jazz).
 */
export function buildMusicPrompt(o: { intensity: Intensity; place?: string | null; limit?: number }): string {
  const place = (o.place ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  const text = [
    MUSIC_PREFIX,
    `Soft background music for an intimate love scene between two adults: ${MOOD[o.intensity] ?? MOOD.media}.`,
    "Slow tempo (60-75 BPM), low and even dynamics, no drums or only very soft brushes, no sudden changes, no drops.",
    "Soft piano, warm pads, gentle strings or nylon guitar, a soft saxophone or cello at most.",
    "Mixed to sit quietly under a spoken narration; smooth fade-in start and an ending that loops back naturally.",
    place ? `Subtle local color that matches this setting (no ambience sounds, music only): ${place}.` : "",
  ]
    .filter(Boolean)
    .join(" ");
  return text.slice(0, o.limit ?? 4096).trim();
}
