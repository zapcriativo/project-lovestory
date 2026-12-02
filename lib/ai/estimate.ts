// Estimativa de custo em US$ com os preços publicados pela Venice (dez/2026).
// É só uma referência para o admin; o valor real depende do modelo e do tamanho do texto.
const PRICES = {
  textPerChapter: 0.02, // ~3k tokens in + ~2k out em modelos na faixa de US$ 0,6/3,75 por 1M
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
const TTS_PRICES: Record<string, number> = {
  "tts-kokoro": 3.5,
  "tts-xai-v1": 18.75,
  "tts-inworld-1-5-max": 12.5,
  "tts-gradium-v1": 47.5,
  "tts-elevenlabs-turbo-v2-5": 62.5,
};

export type EstimateModels = { image?: string; tts?: string };

export function estimateCostUsd(
  o: { chapters: number; words: number; images: boolean; narration: boolean; ambient: boolean; ambientSeconds?: number },
  models: EstimateModels = {},
) {
  const image = IMAGE_PRICES[models.image ?? ""] ?? 0.05; // desconhecido: chuta para cima
  const tts = TTS_PRICES[models.tts ?? ""] ?? 62.5;
  const chars = o.words * 6.2; // média de caracteres por palavra em PT-BR, com espaços
  const perChapter =
    PRICES.textPerChapter +
    (o.images ? image : 0) +
    (o.narration ? (chars / 1_000_000) * tts : 0) +
    (o.ambient ? (o.ambientSeconds ?? 20) * PRICES.sfxPerSecond : 0);
  return PRICES.bible + image + perChapter * o.chapters;
}
