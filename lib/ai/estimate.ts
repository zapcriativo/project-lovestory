// Estimativa de custo em US$ com os preços publicados pela Venice (dez/2026).
// É só uma referência para o admin; o valor real depende do modelo e do tamanho do texto.
import { wordsForMinutes } from "@/lib/story-text";
import { planParts } from "@/lib/ai/length";
import { DEFAULT_COVER_IMAGE_MODEL, DEFAULT_SCENE_IMAGE_MODEL, SEEDREAM_EDIT_MODELS, SEEDREAM_GENERATE_MODELS } from "@/lib/ai/models";
import { DEFAULT_MUSIC_MODEL, DEFAULT_MUSIC_SECONDS, musicCostUsd } from "@/lib/ai/music";
import { listenImagesNeeded } from "@/lib/ai/listen";
import { DEFAULT_ACTS_COUNT, MAX_ACTS } from "@/lib/ai/acts";
import type { Intensity } from "@/lib/ai/prompts";
import { charsPerWordFor } from "@/lib/ai/languages";

const PRICES = {
  textPerPart: 0.02, // ~3k tokens in + ~2,5k out em modelos na faixa de US$ 0,6/3,75 por 1M
  bible: 0.02,
  sfxPerSecond: 0.0023, // elevenlabs-sound-effects-v2
  // Análise da cena íntima (todas as intensidades): ~10–20k tokens de entrada (texto numerado) + ~1k de saída.
  intimateAnalysis: 0.008,
  // Momentos das imagens do modo ouvir: texto numerado (~10–20k tokens de entrada) + ~1–2k de saída.
  listenMoments: 0.01,
  // Análise do ambiente por trecho: texto numerado (~10–15k tokens de entrada, parágrafos cortados) + ~0,5k de saída.
  ambientPlan: 0.008,
  // Tradução do texto: ~1,5k tokens de entrada + ~1,7k de saída por 1.000 palavras, mais o prompt e a chance de refazer um trecho.
  translatePer1kWords: 0.013,
  // Título, chamada, sinopse e alt da capa (e campos de categoria/série/personagem/tag): chamada curta.
  translateMeta: 0.002,
};

/** No máximo quantos trechos (faixas de som ambiente) uma história ganha. Decisão de produto, dez/2026. */
export const AMBIENT_MAX_SEGMENTS = 5;

/**
 * Sons de prazer na narração dos trechos íntimos: tags do xAI ([breath], [sigh], [moan]) nas falas das
 * personagens ou micro-vocalizações ("Hum… [moan]"). Poucos caracteres (≈ 15 por efeito, até 16 efeitos) e o
 * embrulho <soft> das falas (13 caracteres por pedido de personagem, ~1–2 mil por história) → menos de
 * US$ 0,03 por história; não entra na conta. Leve e média: suaves (gemido suave); intensa: com gemido.
 */
export const INTIMATE_EFFECTS_MAX = { leve: 5, media: 8, intensa: 16 } as const;

/**
 * Quantas imagens íntimas uma geração NOVA cria (decisão de produto, dez/2026): leve 1 (sugestiva); média e intensa 1
 * POR ATO escolhido no formulário (`acts` = quantos atos; sem escolha, os DEFAULT_ACTS_COUNT sorteados; no máximo
 * MAX_ACTS). Intensidade desconhecida: 0. Histórias antigas (sem atos) seguem o que já têm: ver imageCount em
 * lib/ai/intimate.ts.
 */
export function intimateImageCount(intensity: string | undefined, acts?: number): number {
  if (intensity === "leve") return 1;
  if (intensity !== "media" && intensity !== "intensa") return 0;
  const n = Number.isFinite(acts) && (acts as number) > 0 ? Math.round(acts as number) : DEFAULT_ACTS_COUNT;
  return Math.max(1, Math.min(MAX_ACTS, n));
}

/** US$ por imagem (1K / resolução padrão), GET /models?type=image e ?type=inpaint (conferido em 11/12/2026). */
const IMAGE_PRICES: Record<string, number> = {
  "qwen-image": 0.03,
  "flux-2-pro": 0.03,
  "z-image-turbo": 0.01,
  "seedream-v4": 0.05,
  "seedream-v5-5": 0.03,
  "seedream-v5-lite": 0.05,
  "seedream-v5-pro": 0.06,
  "qwen-image-3": 0.04,
  "qwen-image-3-pro": 0.05,
  "qwen-image-2-1-turbo": 0.02,
  "qwen-image-2-1-pro": 0.05,
  "flux-2-max": 0.09,
  "nano-banana-2": 0.1,
  chroma: 0.01,
  "lustify-v8": 0.01,
  "venice-sd35": 0.01,
  // Edição (pricing.inpaint.usd): preço base; as imagens base extras estão em EDIT_INPUT_IMAGE_PRICES.
  "qwen-edit-uncensored": 0.04,
  "seedream-v4-edit": 0.05,
  "seedream-v5-5-edit": 0.03,
  "seedream-v5-lite-edit": 0.05,
  "seedream-v5-pro-edit": 0.06,
  "qwen-image-3-edit": 0.04,
  "qwen-image-3-pro-edit": 0.05,
  "qwen-image-2-1-turbo-edit": 0.02,
  "qwen-image-2-1-pro-edit": 0.05,
};

/**
 * Edição cobrada também por imagem base (pricing.inputImages da Venice): `included` imagens vêm no preço base e cada
 * uma a mais custa `usd`. Modelos fora da lista: preço fixo.
 */
const EDIT_INPUT_IMAGE_PRICES: Record<string, { included: number; usd: number }> = {
  "seedream-v5-5-edit": { included: 0, usd: 0.0119991 },
  "seedream-v5-pro-edit": { included: 1, usd: 0.00345 },
  "qwen-image-3-edit": { included: 0, usd: 0.00345 },
  "qwen-image-3-pro-edit": { included: 0, usd: 0.00345 },
};

/** Máximo de imagens base por modelo de edição (constraints.maxInputImages; ausente = 3 na Venice). */
const EDIT_MAX_INPUT_IMAGES: Record<string, number> = {
  "seedream-v5-5-edit": 10,
  "seedream-v4-edit": 14,
};

/** US$ de UMA imagem do modelo com `inputImages` imagens base (0 = gerada do zero). Desconhecido: chuta para cima. */
export function imageUnitCostUsd(model: string | undefined, inputImages = 0) {
  const base = IMAGE_PRICES[model ?? ""] ?? 0.05;
  const extra = EDIT_INPUT_IMAGE_PRICES[model ?? ""];
  return extra ? base + extra.usd * Math.max(0, Math.round(inputImages) - extra.included) : base;
}

/**
 * O Seedream mais barato para `inputImages` imagens base (decisão de produto, dez/2026), puro e testado:
 *  - 0 (gera do zero): seedream-v5-5 (0,03) × seedream-v4 (0,05) → v5-5;
 *  - com imagens base: seedream-v5-5-edit (0,03 + 0,012 por imagem) × seedream-v4-edit (0,05 fixo):
 *    1 imagem → v5-5-edit (0,042); 2 ou mais → v4-edit (v5-5-edit custaria 0,054 / 0,066).
 *  Números de 11/12/2026; a escolha sempre sai da tabela (se a Venice mudar o preço, ela muda sozinha).
 * Empate: o primeiro da lista (o mais novo). Modelo que não aceita tantas imagens base fica de fora.
 */
export function pickCheapestSeedream(inputImages: number): string {
  const n = Math.max(0, Math.round(Number.isFinite(inputImages) ? inputImages : 0));
  const candidates: readonly string[] = n === 0 ? SEEDREAM_GENERATE_MODELS : SEEDREAM_EDIT_MODELS.filter((m) => (EDIT_MAX_INPUT_IMAGES[m] ?? 3) >= n);
  let best = candidates[0] ?? (n === 0 ? SEEDREAM_GENERATE_MODELS[0] : SEEDREAM_EDIT_MODELS[1]);
  for (const m of candidates) if (imageUnitCostUsd(m, n) < imageUnitCostUsd(best, n) - 1e-9) best = m;
  return best;
}

/**
 * Imagens base que a estimativa assume na imagem íntima: 2 avatares + 1 referência de pose (o pior caso do casal; sem
 * referência sai mais barato) = 3. No ménage são 3 avatares e a referência não vai (não cabe no limite de 3 do Qwen):
 * também 3 imagens base, então a mesma estimativa (seedream-v4-edit, US$ 0,05) vale para casal e ménage.
 */
export const ESTIMATE_INTIMATE_INPUT_IMAGES = 3;

/** US$ por 1M caracteres narrados (GET /models?type=tts da Venice, conferido em 12/12/2026). */
export const TTS_PRICES: Record<string, number> = {
  "tts-xai-v1": 18.75,
  "tts-minimax-speech-02-hd": 125,
  "tts-kokoro": 3.5,
  "tts-inworld-1-5-max": 12.5,
  "tts-gradium-v1": 47.5,
  "tts-elevenlabs-turbo-v2-5": 62.5,
  "tts-gemini-3-1-flash": 187.5,
};

/** Média de caracteres por palavra em pt-BR, com espaços (outros idiomas: charsPerWordFor, lib/ai/languages.ts). */
export const CHARS_PER_WORD = 6.2;

export { charsPerWordFor };

/** US$ de traduzir o texto (`words` palavras) para um idioma, mais os metadados. */
export function translateTextCostUsd(words: number): number {
  return PRICES.translatePer1kWords * (Math.max(0, words) / 1000) + PRICES.translateMeta;
}

/** US$ de traduzir só campos curtos (taxonomia: nome e descrição) para `languages` idiomas. */
export function translateFieldsCostUsd(languages = 1): number {
  return PRICES.translateMeta * Math.max(0, languages);
}

export type TranslationCostLine = { language: string; textUsd: number; narrationUsd: number; totalUsd: number };

/**
 * Custo POR IDIOMA de traduzir uma história de `words` palavras (as do original; a tradução tem tamanho parecido):
 * texto (+ metadados) e, se `narration`, o TTS no modelo (caracteres do idioma de destino). Idioma desconhecido: fatores do inglês.
 */
export function translationCostLines(o: { words: number; languages: readonly string[]; text?: boolean; narration?: boolean; ttsModel?: string }): TranslationCostLine[] {
  return o.languages.map((language) => {
    const textUsd = o.text === false ? 0 : translateTextCostUsd(o.words);
    const narrationUsd = o.narration ? ttsCostUsd(Math.max(0, o.words) * charsPerWordFor(language), o.ttsModel ?? "") : 0;
    return { language, textUsd, narrationUsd, totalUsd: textUsd + narrationUsd };
  });
}

/** US$ por 1M caracteres do modelo de TTS (o mesmo valor que ttsCostUsd usa). */
export function ttsPricePerMillionUsd(model: string) {
  return TTS_PRICES[model] ?? 62.5;
}

/** Custo em US$ de narrar `characters` caracteres (a Venice não devolve o custo do TTS na resposta). */
export function ttsCostUsd(characters: number, model: string) {
  return (characters / 1_000_000) * ttsPricePerMillionUsd(model);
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

/**
 * US$ do ambiente por trecho no PIOR caso: a análise do texto + até AMBIENT_MAX_SEGMENTS faixas de `seconds` segundos.
 * Os trechos reais saem da análise (às vezes 1 só), então o custo real fica entre uma faixa e este valor.
 */
export function ambientPlanMaxCostUsd(seconds: number, segments: number = AMBIENT_MAX_SEGMENTS) {
  return PRICES.ambientPlan + ambientCostUsd(seconds) * Math.max(1, Math.min(AMBIENT_MAX_SEGMENTS, Math.round(segments)));
}

/**
 * US$ de `count` imagens no modelo (desconhecido: chuta para cima). `inputImages` = imagens base de cada edição (os
 * modelos cobrados por imagem base, ex. seedream-v5-5-edit, somam o extra; 0 = gerada do zero).
 */
export function imageCostUsd(model: string | undefined, count = 1, inputImages = 0) {
  return imageUnitCostUsd(model, inputImages) * Math.max(0, count);
}

/** Personagens novas que a estimativa assume quando não se sabe quantas a IA vai criar (avatares). */
export const DEFAULT_NEW_CHARACTERS = 2;

export type EstimateModels = {
  /** Capa e avatares (padrão: seedream-v5-5, o mesmo da cena). */
  image?: string;
  /** Imagem de cena e do modo ouvir (padrão: seedream-v5-5, US$ 0,03). */
  sceneImage?: string;
  tts?: string;
  /**
   * Imagem íntima gerada do zero (sem avatar / idade; padrão seedream-v5-5). A estimativa não usa: conta o caso normal,
   * a edição a partir dos avatares (`intimateEdit`). O Qwen (2ª opção) só entra no custo executado.
   */
  intimateImage?: string;
  /**
   * Imagem íntima a partir dos avatares: é o que a estimativa conta, com ESTIMATE_INTIMATE_INPUT_IMAGES imagens base.
   * Padrão: o Seedream mais barato para elas (pickCheapestSeedream, com 3 imagens base, hoje seedream-v4-edit, US$ 0,05).
   */
  intimateEdit?: string;
  /** Música da cena (padrão: sonilo-v1-1-music). */
  music?: string;
};

/**
 * Música de fundo da cena íntima: vem com a opção de som ambiente, em toda intensidade com cena íntima.
 * Padrão: DEFAULT_MUSIC_SECONDS (90 s) no modelo de música (sonilo ≈ US$ 0,26).
 */
export function sceneMusicCostUsd(o: { intensity?: string; ambient: boolean; musicSeconds?: number }, models: EstimateModels = {}) {
  if (!o.ambient || !hasIntimateMedia(o.intensity)) return 0;
  return musicCostUsd(o.musicSeconds ?? DEFAULT_MUSIC_SECONDS, models.music ?? DEFAULT_MUSIC_MODEL);
}

/** Custo de gerar o texto de novo ("Gerar novo texto com IA"): bíblia + `parts` partes; nada de imagem, áudio ou tradução. */
export function regenerateTextCostUsd(parts: number) {
  return regenerateTextCostLines(parts).totalUsd;
}

export function regenerateTextCostLines(parts: number) {
  const bibleUsd = PRICES.bible;
  const partsUsd = PRICES.textPerPart * Math.max(1, Math.round(parts));
  return { bibleUsd, partsUsd, totalUsd: bibleUsd + partsUsd };
}

/**
 * Quantas das imagens novas do modo ouvir devem cair na cena íntima principal (e viram `intimate`) quando ainda
 * não se sabe onde ela fica: leve nenhuma; média ~30% do texto; intensa ~65% (INTENSA_ARC). Só para estimar custo.
 */
export function expectedIntimateListenImages(intensity: string | undefined, count: number) {
  const share = intensity === "intensa" ? 0.65 : intensity === "media" ? 0.3 : 0;
  return Math.min(Math.max(0, count), Math.round(Math.max(0, count) * share));
}

/**
 * Preço esperado de `count` imagens íntimas: edição a partir dos avatares (2 avatares + referência de pose), no modelo
 * escolhido ou no Seedream mais barato para isso. O Qwen (2ª opção) só aparece no custo real.
 */
function intimateUnitCost(models: EstimateModels, count: number) {
  const n = ESTIMATE_INTIMATE_INPUT_IMAGES;
  return imageCostUsd(models.intimateEdit ?? pickCheapestSeedream(n), count, n);
}

/**
 * Custo das imagens novas do modo ouvir (1:1): a chamada de texto dos momentos + `count` imagens, das quais
 * `intimateCount` no modelo de edição da imagem íntima (Seedream a partir dos avatares, ~US$ 0,05) e o resto no modelo de
 * cena (seedream-v5-5, US$ 0,03 cada). `count` 0 = 0.
 */
export function listenImagesCostUsd(o: { count: number; intimateCount?: number }, models: EstimateModels = {}) {
  if (!(o.count > 0)) return 0;
  const intimate = Math.min(o.count, Math.max(0, o.intimateCount ?? 0));
  return (
    PRICES.listenMoments +
    imageCostUsd(models.sceneImage ?? DEFAULT_SCENE_IMAGE_MODEL, o.count - intimate) +
    intimateUnitCost(models, intimate)
  );
}

/**
 * US$ de refazer UMA imagem do modo ouvir (gerar de novo pelo mesmo caminho): a de cena (1 geração no Seedream mais barato)
 * ou a íntima (edição a partir dos avatares, ~US$ 0,05). O Qwen (2ª opção) só entra no custo real. Só referência.
 */
export function regenerateImageUnitCostUsd(intimate: boolean, models: EstimateModels = {}) {
  return intimate ? intimateUnitCost(models, 1) : imageCostUsd(models.sceneImage ?? DEFAULT_SCENE_IMAGE_MODEL, 1);
}

/** US$ da chamada de texto que descreve as imagens sem rastro da geração (uma só, para todas). */
export const REGENERATE_DESCRIBE_USD = PRICES.listenMoments;

/**
 * Custo de refazer `scene` imagens de cena e `intimate` íntimas; `describe` = alguma imagem não tem rastro da geração e
 * precisa de uma chamada à IA de texto para descrever o momento. 0 imagens = 0.
 */
export function regenerateImagesCostUsd(o: { scene: number; intimate: number; describe?: boolean }, models: EstimateModels = {}) {
  const scene = Math.max(0, o.scene);
  const intimate = Math.max(0, o.intimate);
  if (!(scene + intimate > 0)) return 0;
  return (o.describe ? REGENERATE_DESCRIBE_USD : 0) + imageCostUsd(models.sceneImage ?? DEFAULT_SCENE_IMAGE_MODEL, scene) + intimateUnitCost(models, intimate);
}

/**
 * Todas as intensidades (leve, média, intensa) ganham imagem íntima do casal e efeitos na narração dos
 * trechos íntimos (desde dez/2026 a leve também). Intensidade desconhecida: não.
 */
export function hasIntimateMedia(intensity: string | undefined) {
  return intimateImageCount(intensity) > 0;
}

/**
 * Custo extra da cena íntima: análise da cena (se houver imagens, narração ou ambiente) + imagens íntimas (se houver
 * imagens): 1 na leve; na média e na intensa, 1 por ato (`acts`; padrão DEFAULT_ACTS_COUNT).
 */
export function intimateCostUsd(o: { intensity?: string; images: boolean; narration: boolean; ambient?: boolean; acts?: number }, models: EstimateModels = {}) {
  if (!hasIntimateMedia(o.intensity) || !(o.images || o.narration || o.ambient)) return 0;
  return (
    PRICES.intimateAnalysis +
    (o.images ? intimateUnitCost(models, intimateImageCount(o.intensity, o.acts)) : 0)
  );
}

/**
 * Custo de gerar uma história de `minutes` minutos: bíblia + capa + partes do texto + (com imagens: avatares
 * das personagens novas + imagem de cena) + narração + ambiente (análise + até AMBIENT_MAX_SEGMENTS faixas, limite superior) + análise da cena íntima e imagens íntimas
 * do casal (1 na leve; 1 por ato na média/intensa) + música da cena (com ambiente) + imagens extras do modo ouvir.
 * `newCharacters`: quantas personagens novas a IA deve criar (cada uma ganha 1 avatar); padrão DEFAULT_NEW_CHARACTERS.
 * `acts`: quantos atos/posições foram escolhidos (padrão DEFAULT_ACTS_COUNT, o sorteio).
 */
export function estimateCostUsd(
  o: {
    minutes: number;
    images: boolean;
    narration: boolean;
    ambient: boolean;
    ambientSeconds?: number;
    /** Segundos da música da cena (padrão 90). */
    musicSeconds?: number;
    newCharacters?: number;
    /** leve | media | intensa (somam a análise da cena e as imagens íntimas: 1 na leve, 1 por ato na média/intensa). */
    intensity?: string;
    /** Quantos atos/posições da cena íntima (média/intensa: 1 imagem íntima por ato). Padrão: DEFAULT_ACTS_COUNT. */
    acts?: number;
    /** Idioma do texto original (padrão pt-BR): muda palavras por minuto e caracteres por palavra. */
    language?: string;
    /** Idiomas extras (`translate_to`): texto + metadados e, com `translateNarration` (padrão: igual a `narration`), narração. */
    translateTo?: readonly string[];
    translateNarration?: boolean;
  },
  models: EstimateModels = {},
) {
  const coverModel = models.image ?? DEFAULT_COVER_IMAGE_MODEL;
  const image = imageCostUsd(coverModel);
  // Duração limitada ao teto da intensidade (intensa: 10 min), como na server action.
  const { parts, minutes } = planParts(o.minutes, o.intensity as Intensity | undefined);
  const words = wordsForMinutes(minutes, o.language);
  const translations = translationCostLines({ words, languages: o.translateTo ?? [], narration: o.translateNarration ?? o.narration, ttsModel: models.tts ?? "" }).reduce((sum, l) => sum + l.totalUsd, 0);
  return (
    translations +
    PRICES.bible +
    image + // capa
    PRICES.textPerPart * parts +
    (o.images ? imageCostUsd(models.sceneImage ?? DEFAULT_SCENE_IMAGE_MODEL) + imageCostUsd(coverModel, o.newCharacters ?? DEFAULT_NEW_CHARACTERS) : 0) +
    (o.narration ? ttsCostUsd(words * (o.language ? charsPerWordFor(o.language) : CHARS_PER_WORD), models.tts ?? "") : 0) +
    (o.ambient ? ambientPlanMaxCostUsd(o.ambientSeconds ?? 20) : 0) +
    intimateCostUsd(o, models) +
    sceneMusicCostUsd(o, models) +
    newStoryListenImagesCostUsd({ minutes, intensity: o.intensity, images: o.images, narration: o.narration, acts: o.acts }, models)
  );
}

/**
 * Quantas imagens extras do modo ouvir uma história NOVA ganha (com imagens e narração): ~1 por minuto (mínimo 3)
 * menos a de cena e as íntimas (1 na leve; 1 por ato na média/intensa). Se as imagens de ato já passam da conta, 0.
 */
export function newStoryListenImagesCount(o: { minutes: number; intensity?: string; images: boolean; narration: boolean; acts?: number }) {
  if (!o.images || !o.narration) return 0;
  return listenImagesNeeded(o.minutes, 1 + intimateImageCount(o.intensity, o.acts));
}

/**
 * Custo das imagens extras do modo ouvir de uma história NOVA (newStoryListenImagesCount). Todas são de cena (Seedream):
 * na média/intensa cada ato já tem a sua imagem íntima, então as extras não repetem a cena de sexo; na leve não há
 * imagem íntima no modo ouvir.
 */
export function newStoryListenImagesCostUsd(o: { minutes: number; intensity?: string; images: boolean; narration: boolean; acts?: number }, models: EstimateModels = {}) {
  return listenImagesCostUsd({ count: newStoryListenImagesCount(o), intimateCount: 0 }, models);
}
