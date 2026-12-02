// Estimativa de custo em US$ com os preços publicados pela Venice (dez/2026).
// É só uma referência para o admin; o valor real depende do modelo e do tamanho do texto.
const PRICES = {
  textPerChapter: 0.02, // ~3k tokens in + ~2k out em modelos na faixa de US$ 0,6/3,75 por 1M
  bible: 0.02,
  image: 0.03, // qwen-image
  ttsPerMillionChars: 62.5, // tts-elevenlabs-turbo-v2-5
  sfxPerSecond: 0.0023, // elevenlabs-sound-effects-v2
};

export function estimateCostUsd(o: { chapters: number; words: number; images: boolean; narration: boolean; ambient: boolean; ambientSeconds?: number }) {
  const chars = o.words * 6.2; // média de caracteres por palavra em PT-BR, com espaços
  const perChapter =
    PRICES.textPerChapter +
    (o.images ? PRICES.image : 0) +
    (o.narration ? (chars / 1_000_000) * PRICES.ttsPerMillionChars : 0) +
    (o.ambient ? (o.ambientSeconds ?? 20) * PRICES.sfxPerSecond : 0);
  return PRICES.bible + PRICES.image + perChapter * o.chapters;
}
