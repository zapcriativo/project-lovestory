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

// Imagens: divisão por tipo (decisão de produto, dez/2026).
//  - Capa e avatares: flux-2-pro (VENICE_IMAGE_MODEL).
//  - Imagem de cena (cena principal da geração e cenas NÃO íntimas do modo ouvir): flux-2-pro, com
//    safe_mode desligado e rejectBlurred (borrada duas vezes = o passo falha de forma recuperável).
//    Troca por VENICE_SCENE_IMAGE_MODEL.
export const DEFAULT_SCENE_IMAGE_MODEL = "flux-2-pro";

//  - Cena de sexo (imagem íntima da cena principal e as íntimas do modo ouvir): tenta primeiro o Qwen Edit
//    Uncensored (US$ 0,04, safe_mode desligado), que parte dos AVATARES das personagens (Flux) como imagens
//    base; sem avatar, erro, recusa (422) ou borrada duas vezes, cai no Seedream V4.5 gerando do zero.
//    Troca por VENICE_INTIMATE_EDIT_MODEL. Prompt de até 1500 caracteres (promptCharacterLimit do modelo).
export const DEFAULT_INTIMATE_EDIT_MODEL = "qwen-edit-uncensored";

// Fallback da imagem íntima (gera do zero): Seedream V4.5 (GET /models?type=image: "served uncensored",
// US$ 0,05) testado em dez/2026: pintura editorial no mesmo acabamento das capas, nudez parcial sem explícito,
// não veio borrada. Troca por VENICE_INTIMATE_IMAGE_MODEL (ex.: chroma, US$ 0,01, mais fotográfico).
export const DEFAULT_INTIMATE_IMAGE_MODEL = "seedream-v4";

/** Limite de caracteres do prompt do Qwen Edit Uncensored (promptCharacterLimit em GET /models?type=inpaint). */
export const INTIMATE_EDIT_PROMPT_LIMIT = 1500;
