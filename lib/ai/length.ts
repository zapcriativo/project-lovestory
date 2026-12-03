// Tamanho da história gerada: duração alvo (minutos de narração) → palavras → partes internas.
// A leitora vê um texto único; as partes só existem para a IA escrever textos longos em etapas
// (cada chamada fica num tamanho que o modelo escreve bem e cabe no limite de tokens).
import { WORDS_PER_MINUTE, wordsForMinutes } from "@/lib/story-text";

export { WORDS_PER_MINUTE };

/** Teto de palavras por chamada de escrita. */
export const MAX_WORDS_PER_PART = 1500;
export const MIN_MINUTES = 3;
export const MAX_MINUTES = 60;

export type PartsPlan = { minutes: number; totalWords: number; parts: number; wordsPerPart: number };

export function planParts(minutes: number): PartsPlan {
  const m = Math.min(MAX_MINUTES, Math.max(MIN_MINUTES, Math.round(minutes)));
  const totalWords = wordsForMinutes(m);
  const parts = Math.max(1, Math.ceil(totalWords / MAX_WORDS_PER_PART));
  return { minutes: m, totalWords, parts, wordsPerPart: Math.round(totalWords / parts) };
}

/** A imagem de cena entra depois do parágrafo em 40% do texto: fora da amostra grátis (25%). */
export const SCENE_IMAGE_FRACTION = 0.4;

/** Parte de onde sai a cena ilustrada: a que cobre ~40% do texto. */
export function sceneImagePart(parts: number) {
  return Math.max(1, Math.min(parts, Math.floor(SCENE_IMAGE_FRACTION * parts) + 1));
}
