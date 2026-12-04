// Estimativa de custo em US$ com os preços publicados pela Venice (dez/2026).
// É só uma referência para o admin; o valor real depende do modelo e do tamanho do texto.
import { wordsForMinutes } from "@/lib/story-text";
import { planParts } from "@/lib/ai/length";
import { DEFAULT_INTIMATE_IMAGE_MODEL } from "@/lib/ai/models";
import type { Intensity } from "@/lib/ai/prompts";

const PRICES = {
  textPerPart: 0.02, // ~3k tokens in + ~2,5k out em modelos na faixa de US$ 0,6/3,75 por 1M
  bible: 0.02,
  sfxPerSecond: 0.0023, // elevenlabs-sound-effects-v2
  // Análise da cena íntima (todas as intensidades): ~10–20k tokens de entrada (texto numerado) + ~1k de saída.
  intimateAnalysis: 0.008,
};

/**
 * Efeitos na narração dos trechos íntimos: tags do xAI ([sigh], [moan]…) nas falas das personagens. São
 * poucos caracteres (≈ 8 por efeito, até 16 efeitos) → custo desprezível (< US$ 0,003); não entra na conta.
 * Leve: poucos e suaves (respiração/suspiro); média sem gemido; intensa com gemido.
 */
export const INTIMATE_EFFECTS_MAX = { leve: 5, media: 8, intensa: 16 } as const;

/** Imagens íntimas por intensidade (decisão de produto, dez/2026): leve e média 1; intensa 2, dentro da cena. */
export const INTIMATE_IMAGE_COUNT = { leve: 1, media: 1, intensa: 2 } as const;

/** Quantas imagens íntimas a geração cria para a intensidade (desconhecida: 0). */
export function intimateImageCount(intensity: string | undefined): number {
  return INTIMATE_IMAGE_COUNT[intensity as keyof typeof INTIMATE_IMAGE_COUNT] ?? 0;
}

/** US$ por imagem (resolução padrão). */
const IMAGE_PRICES: Record<string, number> = {
  "qwen-image": 0.03,
  "flux-2-pro": 0.03,
  "z-image-turbo": 0.01,
  "seedream-v4": 0.05,
  "flux-2-max": 0.09,
  "nano-banana-2": 0.1,
  chroma: 0.01,
  "lustify-v8": 0.01,
  "venice-sd35": 0.01,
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

/** US$ de um som ambiente de `seconds` segundos (elevenlabs-sound-effects-v2). */
export function ambientCostUsd(seconds: number) {
  return Math.max(0, seconds) * PRICES.sfxPerSecond;
}

/** US$ de `count` imagens no modelo (desconhecido: chuta para cima). */
export function imageCostUsd(model: string | undefined, count = 1) {
  return (IMAGE_PRICES[model ?? ""] ?? 0.05) * Math.max(0, count);
}

/** Personagens novas que a estimativa assume quando não se sabe quantas a IA vai criar (avatares). */
export const DEFAULT_NEW_CHARACTERS = 2;

export type EstimateModels = { image?: string; tts?: string; /** Imagem íntima (padrão: seedream-v4). */ intimateImage?: string };

/**
 * Todas as intensidades (leve, média, intensa) ganham imagem íntima do casal e efeitos na narração dos
 * trechos íntimos (desde dez/2026 a leve também). Intensidade desconhecida: não.
 */
export function hasIntimateMedia(intensity: string | undefined) {
  return intimateImageCount(intensity) > 0;
}

/**
 * Custo extra da cena íntima: análise da cena (se houver imagens ou narração) + imagens íntimas (se houver
 * imagens): 1 na leve/média, 2 na intensa.
 */
export function intimateCostUsd(o: { intensity?: string; images: boolean; narration: boolean }, models: EstimateModels = {}) {
  if (!hasIntimateMedia(o.intensity) || !(o.images || o.narration)) return 0;
  return (
    PRICES.intimateAnalysis +
    (o.images ? imageCostUsd(models.intimateImage ?? DEFAULT_INTIMATE_IMAGE_MODEL, intimateImageCount(o.intensity)) : 0)
  );
}

/**
 * Custo de gerar uma história de `minutes` minutos: bíblia + capa + partes do texto + (com imagens: avatares
 * das personagens novas + imagem de cena) + narração + ambiente + análise da cena íntima e imagens íntimas
 * do casal (1 na leve/média, 2 na intensa). `newCharacters`: quantas personagens novas
 * a IA deve criar (cada uma ganha 1 avatar); padrão DEFAULT_NEW_CHARACTERS.
 */
export function estimateCostUsd(
  o: {
    minutes: number;
    images: boolean;
    narration: boolean;
    ambient: boolean;
    ambientSeconds?: number;
    newCharacters?: number;
    /** leve | media | intensa (somam a análise da cena e as imagens íntimas: 1 na leve/média, 2 na intensa). */
    intensity?: string;
  },
  models: EstimateModels = {},
) {
  const image = imageCostUsd(models.image);
  // Duração limitada ao teto da intensidade (intensa: 10 min), como na server action.
  const { parts, minutes } = planParts(o.minutes, o.intensity as Intensity | undefined);
  const words = wordsForMinutes(minutes);
  return (
    PRICES.bible +
    image + // capa
    PRICES.textPerPart * parts +
    (o.images ? image + imageCostUsd(models.image, o.newCharacters ?? DEFAULT_NEW_CHARACTERS) : 0) +
    (o.narration ? ttsCostUsd(words * CHARS_PER_WORD, models.tts ?? "") : 0) +
    (o.ambient ? ambientCostUsd(o.ambientSeconds ?? 20) : 0) +
    intimateCostUsd(o, models)
  );
}
