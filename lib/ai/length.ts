// Tamanho da história gerada: duração alvo (minutos de narração) → palavras → partes internas.
// A leitora vê um texto único; as partes só existem para a IA escrever textos longos em etapas
// (cada chamada fica num tamanho que o modelo escreve bem e cabe no limite de tokens).
// Módulo puro: o formulário do admin (cliente) e a server action usam os mesmos limites.
import { WORDS_PER_MINUTE, wordsForMinutes } from "@/lib/story-text";
import type { Intensity } from "@/lib/ai/prompts";

export { WORDS_PER_MINUTE };

/** Teto de palavras por chamada de escrita. */
export const MAX_WORDS_PER_PART = 1500;
export const MIN_MINUTES = 3;
/** Teto geral (leve e média). A intensa tem teto próprio: maxMinutesFor("intensa"). */
export const MAX_MINUTES = 60;

/** Duração máxima por intensidade (decisão de produto, dez/2026): a intensa vai até 10 min. */
export const MAX_MINUTES_BY_INTENSITY: Record<Intensity, number> = { leve: MAX_MINUTES, media: MAX_MINUTES, intensa: 10 };

/** Duração máxima (minutos de narração) da intensidade; desconhecida = teto geral. */
export function maxMinutesFor(intensity: Intensity | string | undefined): number {
  return MAX_MINUTES_BY_INTENSITY[intensity as Intensity] ?? MAX_MINUTES;
}

export type PartsPlan = { minutes: number; totalWords: number; parts: number; wordsPerPart: number };

/** Plano de escrita. Com `intensity`, a duração é limitada ao teto dela (intensa: 10 min). */
export function planParts(minutes: number, intensity?: Intensity, language?: string): PartsPlan {
  const m = Math.min(maxMinutesFor(intensity), Math.max(MIN_MINUTES, Math.round(minutes)));
  const totalWords = wordsForMinutes(m, language);
  const parts = Math.max(1, Math.ceil(totalWords / MAX_WORDS_PER_PART));
  return { minutes: m, totalWords, parts, wordsPerPart: Math.round(totalWords / parts) };
}

/** A imagem de cena entra depois do parágrafo em 40% do texto: fora da amostra grátis (25%). Leve e média. */
export const SCENE_IMAGE_FRACTION = 0.4;

/**
 * Intensa: a imagem de cena fica na ABERTURA (primeiros ~20%), antes da cena de sexo — "uma imagem para o
 * início e 2 dentro da cena do meio". Fica dentro do trecho da amostra, mas a amostra nunca traz mídia
 * (story_sample e sampleCut tiram os marcadores) e o arquivo só abre com acesso completo.
 */
export const INTENSA_SCENE_IMAGE_FRACTION = 0.12;

/** Onde (fração do texto) entra a imagem de cena: 40% na leve/média; 12% (abertura) na intensa. */
export function sceneImageFraction(intensity?: Intensity | string): number {
  return intensity === "intensa" ? INTENSA_SCENE_IMAGE_FRACTION : SCENE_IMAGE_FRACTION;
}

/** Parte de onde sai a cena ilustrada: a que cobre a fração da imagem de cena (~40%; intensa: abertura). */
export function sceneImagePart(parts: number, intensity?: Intensity | string) {
  return Math.max(1, Math.min(parts, Math.floor(sceneImageFraction(intensity) * parts) + 1));
}

// --- Estrutura da intensa ------------------------------------------------------------------
// Abertura curta, cena de sexo longa no meio e desfecho curto (decisão de produto, dez/2026).

/** Proporção do texto da intensa: abertura, cena íntima e desfecho (somam 1). */
export const INTENSA_ARC = { opening: 0.2, scene: 0.65, ending: 0.15 } as const;

export type ArcWords = { opening: number; scene: number; ending: number };

/** Palavras de cada movimento da intensa num texto de `totalWords` palavras. */
export function intensaArcWords(totalWords: number): ArcWords {
  const opening = Math.round(totalWords * INTENSA_ARC.opening);
  const ending = Math.round(totalWords * INTENSA_ARC.ending);
  return { opening, scene: Math.max(0, totalWords - opening - ending), ending };
}

/**
 * Quanto de cada movimento da intensa cai na parte `number` de `total` (as partes dividem o texto em
 * trechos iguais, em ordem). Ex.: 1 parte → tudo; 3 partes → a do meio é só cena.
 */
export function intensaPartWords(number: number, total: number, totalWords: number): ArcWords {
  const from = (number - 1) / total;
  const to = number / total;
  const overlap = (a: number, b: number) => Math.max(0, Math.min(to, b) - Math.max(from, a));
  const openingEnd = INTENSA_ARC.opening;
  const sceneEnd = INTENSA_ARC.opening + INTENSA_ARC.scene;
  return {
    opening: Math.round(overlap(0, openingEnd) * totalWords),
    scene: Math.round(overlap(openingEnd, sceneEnd) * totalWords),
    ending: Math.round(overlap(sceneEnd, 1) * totalWords),
  };
}
