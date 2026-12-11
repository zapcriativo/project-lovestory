// Modelos de texto sem censura da Venice oferecidos no gerador (lista de dez/2026).
// Preços em US$ por 1M tokens (entrada / saída). Conferir em GET /api/v1/models.
export const TEXT_MODEL_OPTIONS = [
  { id: "deepseek-v4-1-flash-1017-uncensored", label: "DeepSeek V4.1 Flash Uncensored", price: "0,33 / 1,32" },
  { id: "qwen-3-6-plus", label: "Qwen 3.6 Plus Uncensored", price: "0,63 / 3,75" },
  { id: "glm-5-3-flash-uncensored", label: "GLM 5.3 Flash Uncensored", price: "0,17 / 0,55" },
  { id: "venice-uncensored-1-2", label: "Venice Uncensored 1.2", price: "0,20 / 0,90" },
] as const;

// Testado em dez/2026: bom português, respeita o roteiro, ~US$ 0,005 por capítulo.
export const DEFAULT_TEXT_MODEL = "deepseek-v4-1-flash-1017-uncensored";

/** Opções do formulário: as fixas + o modelo do .env, se for outro. */
export function textModelOptions(envModel: string) {
  const known = TEXT_MODEL_OPTIONS.some((o) => o.id === envModel);
  return known ? [...TEXT_MODEL_OPTIONS] : [...TEXT_MODEL_OPTIONS, { id: envModel, label: `${envModel} (.env)`, price: "—" }];
}

export function isAllowedTextModel(id: string, envModel: string) {
  return textModelOptions(envModel).some((o) => o.id === id);
}

// Imagens (decisão de produto, dez/2026; preços de GET /models, resolução 1K): UMA família de modelos para tudo, para os
// desenhos saírem do mesmo "ilustrador" (gouache editorial, lib/ai/style-terms.ts): Seedream.
//  - Capa, avatares, imagem de cena e cenas NÃO íntimas do modo ouvir: gerados do zero com seedream-v5-5 (1K, safe_mode desligado).
//  - Cena de sexo (as íntimas): Seedream, o MAIS BARATO para o número de imagens base, decidido por imagem na hora da
//    chamada (pickCheapestSeedream em lib/ai/estimate.ts), a partir dos avatares ou do zero.
//  - Reserva de TODAS (borrada, bloqueada pela moderação ou erro): Qwen Image 3 Pro (uncensored). Ordem em
//    lib/ai/scene-image.ts (cena, capa e avatares) e lib/ai/intimate-image.ts.
// O flux-2-pro NÃO é mais usado em nenhum caminho padrão (só por VENICE_IMAGE_MODEL).

/** Seedream que gera do zero (sem imagem base), candidatos da escolha pelo preço. */
export const SEEDREAM_GENERATE_MODELS = ["seedream-v5-5", "seedream-v4"] as const;
/** Seedream que edita a partir de imagens base (avatares + referência de pose), candidatos da escolha pelo preço. */
export const SEEDREAM_EDIT_MODELS = ["seedream-v5-5-edit", "seedream-v4-edit"] as const;

/**
 * Capa e avatares (retratos e capas geradas do zero): o mesmo Seedream da cena, para o desenho ser o mesmo. O 3:4 da capa
 * e o 1:1 dos avatares estão nas aspectRatios dele (GET /models). VENICE_IMAGE_MODEL fixa outro modelo.
 */
export const DEFAULT_COVER_IMAGE_MODEL = "seedream-v5-5";

/**
 * Imagem de cena (cena principal e cenas NÃO íntimas do modo ouvir): gera do zero; sem imagem base o mais barato é
 * sempre o seedream-v5-5 (US$ 0,03 em 1K). VENICE_SCENE_IMAGE_MODEL fixa outro modelo.
 */
export const DEFAULT_SCENE_IMAGE_MODEL = "seedream-v5-5";

/**
 * Cena de sexo a partir dos avatares: o Seedream de edição mais barato para o número de imagens base (1 imagem =
 * seedream-v5-5-edit, US$ 0,042; 2 avatares, com ou sem referência de pose = seedream-v4-edit, US$ 0,05, porque o
 * v5-5-edit custaria 0,054 / 0,066; preços de 11/12/2026). Este é o padrão
 * mostrado/estimado (3 imagens base, o pior caso). VENICE_INTIMATE_EDIT_MODEL fixa outro modelo.
 */
export const DEFAULT_INTIMATE_EDIT_MODEL = "seedream-v4-edit";

/** Cena de sexo gerada do zero (sem avatar, ou participante com menos de 21 anos): seedream-v5-5. Troca por VENICE_INTIMATE_IMAGE_MODEL. */
export const DEFAULT_INTIMATE_IMAGE_MODEL = "seedream-v5-5";

/** 2ª opção (Seedream borrada, bloqueada ou com erro), gerando do zero: Qwen Image 3 Pro (uncensored, US$ 0,05 em 1K). */
export const DEFAULT_IMAGE_FALLBACK_MODEL = "qwen-image-3-pro";
/** 2ª opção a partir dos avatares: Qwen Image 3 Pro Edit (US$ 0,05 + 0,00345 por imagem base; aceita até 3 imagens). */
export const DEFAULT_IMAGE_FALLBACK_EDIT_MODEL = "qwen-image-3-pro-edit";

/** O antigo padrão das íntimas (até dez/2026). Continua selecionável no "Editar imagem". */
export const LEGACY_INTIMATE_EDIT_MODEL = "qwen-edit-uncensored";

/** Resolução pedida às imagens de cena e íntimas (campo `resolution` da Venice). */
export const SCENE_IMAGE_RESOLUTION = "1K";

/** Limite legado do prompt de edição da cena de sexo (qwen-edit-uncensored, 1500: não cabe o bloco de estilo + as regras; ver INTIMATE_GENERATION_EDIT_PROMPT_MAX). */
export const INTIMATE_EDIT_PROMPT_LIMIT = 1500;
