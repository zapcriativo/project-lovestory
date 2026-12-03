// Estimativa de custo em US$ com os preços publicados pela Venice (dez/2026).
// É só uma referência para o admin; o valor real depende do modelo e do tamanho do texto.
import { wordsForMinutes } from "@/lib/story-text";
import { planParts } from "@/lib/ai/length";

const PRICES = {
  textPerPart: 0.02, // ~3k tokens in + ~2,5k out em modelos na faixa de US$ 0,6/3,75 por 1M
  bible: 0.02,
  sfxPerSecond: 0.0023, // elevenlabs-sound-effects-v2
};

/** US$ por imagem (resolução padrão). */
const IMAGE_PRICES: Record<string, number> = {
  "qwen-image": 0.03,
  "flux-2-pro": 0.03,
  "venice-sd35": 0.01,
  "z-image-turbo": 0.01,
  "seedream-v4": 0.05,
  "flux-2-max": 0.09,
  "nano-banana-2": 0.1,
};

/** US$ por 1M caracteres narrados. */
export const TTS_PRICES: Record<string, number> = {
  "tts-xai-v1": 18.75,
  "tts-minimax-speech-02-hd": 125,
  "tts-kokoro": 3.5,
  "tts-inworld-1-5-max": 12.5,
  "tts-gradium-v1": 47.5,
  "tts-elevenlabs-turbo-v2-5": 62.5,
};

/** Média de caracteres por palavra em pt-BR, com espaços. */
export const CHARS_PER_WORD = 6.2;

/** Custo em US$ de narrar `characters` caracteres (a Venice não devolve o custo do TTS na resposta). */
export function ttsCostUsd(characters: number, model: string) {
  return (characters / 1_000_000) * (TTS_PRICES[model] ?? 62.5);
}

/** Custo em US$ de uma lista de pedidos de TTS: caracteres enviados (texto de cada pedido) × preço do modelo. */
export function ttsRequestsCostUsd(requests: readonly { text: string }[], model: string) {
  return ttsCostUsd(
    requests.reduce((sum, r) => sum + r.text.length, 0),
    model,
  );
}

export type EstimateModels = { image?: string; tts?: string };

/** Custo de gerar uma história de `minutes` minutos: bíblia + partes do texto + capa/imagem + narração + ambiente. */
export function estimateCostUsd(
  o: { minutes: number; images: boolean; narration: boolean; ambient: boolean; ambientSeconds?: number },
  models: EstimateModels = {},
) {
  const image = IMAGE_PRICES[models.image ?? ""] ?? 0.05; // desconhecido: chuta para cima
  const words = wordsForMinutes(o.minutes);
  const { parts } = planParts(o.minutes);
  return (
    PRICES.bible +
    image + // capa
    PRICES.textPerPart * parts +
    (o.images ? image : 0) +
    (o.narration ? ttsCostUsd(words * CHARS_PER_WORD, models.tts ?? "") : 0) +
    (o.ambient ? (o.ambientSeconds ?? 20) * PRICES.sfxPerSecond : 0)
  );
}
