import "server-only";
import { COVER_NEGATIVE_PROMPT } from "@/lib/venice/cover-prompt";
import { DEFAULT_COVER_IMAGE_MODEL, DEFAULT_IMAGE_FALLBACK_EDIT_MODEL, DEFAULT_IMAGE_FALLBACK_MODEL, DEFAULT_TEXT_MODEL } from "@/lib/ai/models";
import { ESTIMATE_INTIMATE_INPUT_IMAGES, pickCheapestSeedream } from "@/lib/ai/estimate";
import { DEFAULT_TTS_MODEL, defaultNarratorVoice, isMultiVoiceModel, ttsLanguageFor } from "@/lib/ai/voices";
import { VeniceAudioFailedError, VeniceBlockedError, VeniceBlurredError, VeniceError } from "@/lib/venice/errors";
import { readRateLimit, retryAfterMs, type RateLimitState } from "@/lib/venice/rate-limit";
import { DEFAULT_MUSIC_MODEL, DEFAULT_MUSIC_SECONDS, musicSpec } from "@/lib/ai/music";

export { DEFAULT_TTS_MODEL, isMultiVoiceModel, VeniceAudioFailedError, VeniceBlockedError, VeniceBlurredError, VeniceError };
export type { RateLimitState };

// Cliente da API da Venice: texto, imagem, voz e áudio (fila assíncrona).
// Modelos e vozes vêm do .env para poder trocar sem mexer no código.
// VENICE_BASE_URL permite apontar para o mock local (scripts/mock-venice.mjs) em testes.
const BASE = process.env.VENICE_BASE_URL || "https://api.venice.ai/api/v1";

export const veniceModels = {
  text: () => process.env.VENICE_TEXT_MODEL || DEFAULT_TEXT_MODEL,
  // Capa e avatares: Seedream (seedream-v5-5), o mesmo da cena, para o desenho ser o mesmo; reserva = imageFallback() (Qwen).
  image: () => process.env.VENICE_IMAGE_MODEL || DEFAULT_COVER_IMAGE_MODEL,
  // Imagem de cena (principal e cenas NÃO íntimas do modo ouvir), gerada do zero: o Seedream mais barato (seedream-v5-5,
  // 1K, safe_mode desligado); borrada/bloqueada/erro → imageFallback(). VENICE_SCENE_IMAGE_MODEL fixa outro.
  sceneImage: () => process.env.VENICE_SCENE_IMAGE_MODEL || pickCheapestSeedream(0),
  // Cena de sexo a partir dos avatares (+ referência de pose): o Seedream de edição mais barato para `inputImages`
  // imagens base (pickCheapestSeedream). VENICE_INTIMATE_EDIT_MODEL fixa outro. Ordem completa em lib/ai/intimate-image.ts.
  intimateEdit: (inputImages: number = ESTIMATE_INTIMATE_INPUT_IMAGES) => process.env.VENICE_INTIMATE_EDIT_MODEL || pickCheapestSeedream(inputImages),
  // Cena de sexo gerada do zero (sem avatar ou participante < 21 anos): seedream-v5-5. VENICE_INTIMATE_IMAGE_MODEL fixa outro.
  intimateImage: () => process.env.VENICE_INTIMATE_IMAGE_MODEL || pickCheapestSeedream(0),
  // 2ª opção quando o Seedream vem borrado, bloqueado ou com erro (uncensored): gera do zero / a partir dos avatares.
  imageFallback: () => process.env.VENICE_IMAGE_FALLBACK_MODEL || DEFAULT_IMAGE_FALLBACK_MODEL,
  imageFallbackEdit: () => process.env.VENICE_IMAGE_FALLBACK_EDIT_MODEL || DEFAULT_IMAGE_FALLBACK_EDIT_MODEL,
  // xAI TTS v1 (US$ 18,75 por 1M caracteres): 26 vozes e pausas `[pause]`/`[long-pause]`, uma voz por
  // personagem. MiniMax Speech-02 HD (US$ 125) também tem vozes por personagem; Kokoro (US$ 3,50), uma só.
  // Vozes por modelo: lib/ai/voices.ts.
  tts: () => process.env.VENICE_TTS_MODEL || DEFAULT_TTS_MODEL,
  // Voz única (modelos sem vozes por personagem) ou narrador padrão quando a história não tem um.
  ttsVoice: () => {
    const model = process.env.VENICE_TTS_MODEL || DEFAULT_TTS_MODEL;
    return process.env.VENICE_TTS_VOICE || defaultNarratorVoice(model) || "pf_dora";
  },
  ttsLanguage: () => process.env.VENICE_TTS_LANGUAGE || "pt",
  sfx: () => process.env.VENICE_SFX_MODEL || "elevenlabs-sound-effects-v2",
  sfxSeconds: () => Number(process.env.VENICE_SFX_SECONDS || 20),
  // Música de fundo da cena íntima (lib/ai/music.ts). Padrão: sonilo-v1-1-music (licenciada para uso comercial).
  music: () => process.env.VENICE_MUSIC_MODEL || DEFAULT_MUSIC_MODEL,
  musicSeconds: () => Number(process.env.VENICE_MUSIC_SECONDS || DEFAULT_MUSIC_SECONDS),
};

export function veniceEnabled() {
  return Boolean(process.env.VENICE_API_KEY);
}

function friendly(status: number, detail: string) {
  if (status === 401) return "Chave da Venice inválida.";
  if (status === 402) return "Sem saldo na conta da Venice.";
  if (status === 422) return "A Venice recusou o pedido pela política de conteúdo. Ajuste o tema ou o contexto.";
  // TTS do Gemini recusa texto sexual com 400 "rejected due to content policy violations".
  if (status === 400 && /content policy/i.test(detail)) return "O modelo de voz recusou o texto pela política de conteúdo do fornecedor.";
  if (status === 429) return "Limite de requisições da Venice atingido. Tente de novo em instantes.";
  if (status === 503) return "Modelo da Venice sem capacidade no momento. Tente de novo.";
  return `Venice respondeu ${status}. ${detail.slice(0, 300)}`;
}

async function venice(path: string, body: unknown, timeoutMs = 120_000): Promise<Response> {
  const apiKey = process.env.VENICE_API_KEY;
  // 401 (e não 0): chave ausente não é falha passageira, não adianta tentar de novo.
  if (!apiKey) throw new VeniceError("VENICE_API_KEY não configurada.", 401);
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch (e) {
    const timeout = e instanceof Error && (e.name === "TimeoutError" || e.name === "AbortError");
    throw new VeniceError(timeout ? "A Venice demorou demais para responder. Tente de novo." : "Não foi possível conectar à Venice. Verifique a internet e tente de novo.", 0);
  }
  if (!res.ok) {
    const detail = await res.text().catch(() => "");
    // 429/503: a Venice diz quando a janela do limite recomeça (Retry-After ou x-ratelimit-reset-*).
    const wait = res.status === 429 || res.status === 503 ? retryAfterMs(res.headers) : undefined;
    throw new VeniceError(friendly(res.status, detail), res.status, wait, detail.slice(0, 2000));
  }
  return res;
}

/** GET simples (listagem de modelos). Erros viram VeniceError; devolve o JSON. */
export async function veniceGetJson(path: string, timeoutMs = 15_000): Promise<unknown> {
  const apiKey = process.env.VENICE_API_KEY;
  if (!apiKey) throw new VeniceError("VENICE_API_KEY não configurada.", 401);
  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(timeoutMs) });
  } catch {
    throw new VeniceError("Não foi possível conectar à Venice.", 0);
  }
  if (!res.ok) throw new VeniceError(friendly(res.status, await res.text().catch(() => "")), res.status);
  return res.json().catch(() => ({}));
}

// --- Imagem ------------------------------------------------------------------------

export type VeniceImage = { base64: string; mime: string };

// Alguns modelos trabalham por proporção (e recusam width/height); outros por pixels.
function usesAspectRatio(model: string) {
  return /qwen|nano-banana|gpt-image|grok|flux|seedream/i.test(model);
}

/**
 * Modelos que aceitam o campo `resolution` ("1K", "2K"…: constraints.resolutions em GET /models). Nos outros o campo
 * fica de fora (eles têm uma resolução só). Swagger: /image/generate, /image/edit e /image/multi-edit têm `resolution`.
 */
export function supportsResolution(model: string) {
  return /^(seedream-v5-5|seedream-v5-pro|qwen-image-3|qwen-image-3-pro|qwen-image-2-1-turbo|qwen-image-2-1-pro|krea-2-turbo|grok-imagine-image-2-0)(-edit)?$/.test(model);
}

/** A Venice marca com `x-venice-is-blurred: true` a imagem coberta pelo filtro de conteúdo adulto. */
export function isBlurredResponse(headers: Headers) {
  return (headers.get("x-venice-is-blurred") ?? "").trim().toLowerCase() === "true";
}

/**
 * A Venice marca com `x-venice-is-content-violation: true` a imagem que a moderação tarjou (não cumpre os termos):
 * veio "imagem", mas é inútil. Conta como bloqueio (swagger de /image/generate, /image/edit e /image/multi-edit).
 */
export function isContentViolationResponse(headers: Headers) {
  return (headers.get("x-venice-is-content-violation") ?? "").trim().toLowerCase() === "true";
}

/** 422 da Venice com `credits_refunded: false`: a imagem foi gerada e depois recusada, e foi cobrada. */
function refusalWasCharged(e: VeniceError) {
  try {
    return (JSON.parse(e.body ?? "") as { credits_refunded?: unknown }).credits_refunded === false;
  } catch {
    return false;
  }
}

export type ImageOptions = {
  variants?: number;
  aspect?: keyof typeof SIZES;
  negative?: string;
  /** Modelo de imagem (padrão: VENICE_IMAGE_MODEL; cenas passam veniceModels.sceneImage()). */
  model?: string;
  /** Safe Venice: borra nudez. Padrão true; só a imagem íntima desliga. */
  safeMode?: boolean;
  /**
   * Imagem borrada não serve: tenta de novo UMA vez e, se vier borrada de novo, lança VeniceBlurredError.
   * (Sem isto, a imagem borrada é aceita como antes.)
   */
  rejectBlurred?: boolean;
  /** Resolução ("1K"…), só enviada aos modelos que aceitam (supportsResolution). */
  resolution?: string;
};

/** Imagens geradas + quantas gerações a Venice cobrou (tentativas que devolveram imagem, inclusive borradas). */
export type GeneratedImages = { images: VeniceImage[]; billed: number; model: string };

const SIZES = {
  "3:4": { width: 896, height: 1196 },
  "16:9": { width: 1344, height: 768 },
  "1:1": { width: 1024, height: 1024 },
} as const;

/** Lado máximo em pixels por modelo (GET /models: chroma recusa > 1280). */
function maxSide(model: string) {
  return /chroma/i.test(model) ? 1280 : Infinity;
}

/** Reduz mantendo a proporção, com lados múltiplos de 8 (exigência dos modelos SDXL/FLUX). */
function fitSize(size: { width: number; height: number }, max: number) {
  const scale = Math.min(1, max / Math.max(size.width, size.height));
  if (scale === 1) return size;
  return { width: Math.floor((size.width * scale) / 8) * 8, height: Math.floor((size.height * scale) / 8) * 8 };
}

export async function generateImages(prompt: string, opts: ImageOptions = {}): Promise<VeniceImage[]> {
  return (await generateImagesDetailed(prompt, opts)).images;
}

export async function generateImagesDetailed(
  prompt: string,
  { variants = 1, aspect = "3:4", negative = COVER_NEGATIVE_PROMPT, model: chosen, safeMode = true, rejectBlurred = false, resolution }: ImageOptions = {},
): Promise<GeneratedImages> {
  const model = chosen || veniceModels.image();
  const body = generateBody(model, prompt, { negative, variants, safeMode, aspect, resolution });

  // A moderação avalia a imagem gerada: uma recusa (422) ou resposta sem imagens
  // costuma passar na tentativa seguinte. Tenta até 3 vezes antes de desistir.
  // Imagem borrada (rejectBlurred): uma nova tentativa só; na segunda, falha com mensagem clara.
  let lastError: unknown;
  let billed = 0;
  let blurred = 0;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await venice("/image/generate", body);
      const json = (await res.json()) as { images?: string[] };
      const images = (json.images ?? []).map((b64) => ({ base64: b64.replace(/^data:image\/\w+;base64,/, ""), mime: "image/webp" }));
      if (images.length) {
        billed += images.length;
        if (isContentViolationResponse(res.headers)) {
          // Imagem tarjada pela moderação: inútil, como uma recusa (422); tenta de novo como antes.
          lastError = new VeniceError("A moderação da Venice bloqueou a imagem.", 422);
          continue;
        }
        if (rejectBlurred && isBlurredResponse(res.headers)) {
          blurred++;
          lastError = new VeniceBlurredError();
          if (blurred >= 2) break;
          continue;
        }
        return { images, billed, model };
      }
      lastError = new VeniceError("A Venice não devolveu imagens (provável bloqueio de conteúdo).", 422);
    } catch (e) {
      if (!(e instanceof VeniceError && e.status === 422)) throw e;
      lastError = e;
    }
  }
  if (lastError instanceof VeniceBlurredError) throw new VeniceBlurredError(lastError.message, billed);
  throw lastError;
}

function generateBody(model: string, prompt: string, o: { negative: string; variants: number; safeMode: boolean; aspect: keyof typeof SIZES; resolution?: string }) {
  const body: Record<string, unknown> = { model, prompt, negative_prompt: o.negative, format: "webp", variants: o.variants, safe_mode: o.safeMode, hide_watermark: true };
  if (usesAspectRatio(model)) body.aspect_ratio = o.aspect;
  else Object.assign(body, fitSize(SIZES[o.aspect], maxSide(model)));
  if (o.resolution && supportsResolution(model)) body.resolution = o.resolution;
  return body;
}

/**
 * UMA tentativa de gerar 1 imagem do zero, sem refazer nada: é a 1ª opção da imagem de cena e da cena de sexo gerada do
 * zero (lib/ai/scene-image.ts, lib/ai/intimate-image.ts), que no primeiro sinal de filtro passa para o Qwen. Falhas:
 *  - borrada (`x-venice-is-blurred`): VeniceBlurredError (billed 1);
 *  - bloqueada: VeniceBlockedError — HTTP 422 (recusa de política; billed 1 se `credits_refunded: false`), imagem
 *    tarjada (`x-venice-is-content-violation: true`, billed 1) ou resposta sem imagens (billed 0);
 *  - erro técnico (rede, 5xx, 429, saldo, chave): VeniceError como sempre.
 */
export async function generateImageOnce(
  prompt: string,
  { aspect = "1:1", negative = COVER_NEGATIVE_PROMPT, model: chosen, safeMode = false, resolution }: Omit<ImageOptions, "variants" | "rejectBlurred"> = {},
): Promise<GeneratedImages> {
  const model = chosen || veniceModels.sceneImage();
  const body = generateBody(model, prompt, { negative, variants: 1, safeMode, aspect, resolution });
  let res: Response;
  try {
    res = await venice("/image/generate", body);
  } catch (e) {
    if (e instanceof VeniceError && e.status === 422) throw new VeniceBlockedError(e.message, refusalWasCharged(e) ? 1 : 0);
    throw e;
  }
  const json = (await res.json().catch(() => ({}))) as { images?: string[] };
  const images = (json.images ?? []).map((b64) => ({ base64: b64.replace(/^data:image\/\w+;base64,/, ""), mime: "image/webp" }));
  if (!images.length) throw new VeniceBlockedError("A Venice não devolveu a imagem (bloqueio de conteúdo).", 0);
  if (isContentViolationResponse(res.headers)) throw new VeniceBlockedError(undefined, images.length);
  if (isBlurredResponse(res.headers)) throw new VeniceBlurredError("A Venice devolveu a imagem borrada pelo filtro de conteúdo adulto.", images.length);
  return { images, billed: images.length, model };
}

export type EditImageOptions = {
  /** Modelo de edição (padrão: veniceModels.intimateEdit()). */
  model?: string;
  prompt: string;
  /** Imagens base em base64 (sem prefixo data:). 1 → /image/edit; 2 ou mais → /image/multi-edit (combina as imagens). */
  images: string[];
  aspect?: "16:9" | "1:1" | "3:4";
  /** Safe Venice borra nudez; o padrão aqui é desligado (só a imagem íntima edita). */
  safeMode?: boolean;
  /** Borrada: tenta de novo (até `attempts` vezes no total) e, se vier borrada de novo, lança VeniceBlurredError (padrão: sim). */
  rejectBlurred?: boolean;
  /** Tentativas quando vem borrada (padrão 2; 1 = sem refazer, para quem tem o próprio fallback). */
  attempts?: number;
  /** Resolução ("1K"…), só enviada aos modelos que aceitam (supportsResolution). */
  resolution?: string;
};

/**
 * Edita/compõe imagens a partir de imagens base (avatares) com o prompt: a resposta da Venice é BINÁRIA (a própria
 * imagem, content-type image/png ou webp), não JSON. `x-venice-is-blurred` marca o borrão do filtro de conteúdo
 * (`rejectBlurred`: refaz até `attempts`; borrada de novo, VeniceBlurredError com `billed`). Bloqueio da moderação
 * (HTTP 422, `x-venice-is-content-violation: true` ou resposta sem imagem): VeniceBlockedError (status 422, com
 * `billed`). 429, saldo etc. saem como VeniceError (mensagem amigável); quem chama decide o fallback.
 * Campos por rota (swagger): /image/edit usa `model` e `image`; /image/multi-edit usa `modelId` e `images`.
 */
export async function editImagesDetailed({
  model: chosen,
  prompt,
  images,
  aspect = "16:9",
  safeMode = false,
  rejectBlurred = true,
  attempts = 2,
  resolution,
}: EditImageOptions): Promise<GeneratedImages> {
  const model = chosen || veniceModels.intimateEdit(images.length);
  if (!images.length) throw new VeniceError("Nenhuma imagem base para editar.", 400);
  const common: Record<string, unknown> = { prompt, safe_mode: safeMode, aspect_ratio: aspect };
  if (resolution && supportsResolution(model)) common.resolution = resolution;
  const strip = (b64: string) => b64.replace(/^data:image\/\w+;base64,/, "");
  const [path, body] =
    images.length === 1
      ? (["/image/edit", { ...common, model, image: strip(images[0]) }] as const)
      : (["/image/multi-edit", { ...common, modelId: model, images: images.map(strip) }] as const);

  let billed = 0;
  let blurred = 0;
  const tries = Math.max(1, Math.round(attempts));
  for (let attempt = 1; attempt <= tries; attempt++) {
    let res: Response;
    try {
      res = await venice(path, body, 180_000);
    } catch (e) {
      if (e instanceof VeniceError && e.status === 422) throw new VeniceBlockedError(e.message, billed + (refusalWasCharged(e) ? 1 : 0));
      throw e;
    }
    const type = (res.headers.get("content-type") ?? "").split(";")[0].trim().toLowerCase();
    let base64: string;
    let mime = type.startsWith("image/") ? type : "image/png";
    if (type.includes("json")) {
      // Resposta em JSON (formato de /image/generate): primeira imagem em base64.
      const json = (await res.json().catch(() => ({}))) as { images?: string[] };
      const first = json.images?.[0];
      if (!first) throw new VeniceBlockedError("A Venice não devolveu a imagem editada (provável bloqueio de conteúdo).", billed);
      base64 = strip(first);
      mime = "image/webp";
    } else {
      const bytes = Buffer.from(await res.arrayBuffer());
      if (!bytes.length) throw new VeniceBlockedError("A Venice devolveu uma imagem vazia.", billed);
      base64 = bytes.toString("base64");
    }
    billed++;
    // Imagem tarjada pela moderação: inútil; não adianta refazer, quem chama decide o fallback.
    if (isContentViolationResponse(res.headers)) throw new VeniceBlockedError(undefined, billed);
    if (rejectBlurred && isBlurredResponse(res.headers)) {
      blurred++;
      if (blurred >= tries) break;
      continue;
    }
    return { images: [{ base64, mime }], billed, model };
  }
  throw new VeniceBlurredError(tries === 1 ? "A Venice devolveu a imagem borrada pelo filtro de conteúdo adulto." : undefined, billed);
}

/** Capas 3:4 (mantido para o painel de capa do admin). */
export function generateCoverImages(prompt: string, variants = 2) {
  return generateImages(prompt, { variants, aspect: "3:4" });
}

// --- Texto -------------------------------------------------------------------------

export type ChatMessage = { role: "system" | "user" | "assistant"; content: string };

export async function chat(
  messages: ChatMessage[],
  {
    jsonSchema,
    maxTokens = 4000,
    temperature = 0.9,
    model,
    disableThinking = false,
  }: {
    jsonSchema?: { name: string; schema: object };
    maxTokens?: number;
    temperature?: number;
    model?: string;
    /** Modelos de raciocínio gastam tokens "pensando" antes de escrever; dá para desligar. */
    disableThinking?: boolean;
  } = {},
): Promise<{ content: string; costUsd: number }> {
  const body: Record<string, unknown> = {
    model: model || veniceModels.text(),
    messages,
    temperature,
    max_completion_tokens: maxTokens,
    venice_parameters: {
      include_venice_system_prompt: false,
      enable_web_search: "off",
      strip_thinking_response: true,
      disable_thinking: disableThinking,
    },
  };
  if (jsonSchema) {
    body.response_format = { type: "json_schema", json_schema: { name: jsonSchema.name, strict: true, schema: jsonSchema.schema } };
  }

  let res: Response;
  try {
    res = await venice("/chat/completions", body, 240_000);
  } catch (e) {
    // Nem todo modelo aceita json_schema: tenta de novo pedindo JSON só no prompt.
    if (jsonSchema && e instanceof VeniceError && e.status === 400) {
      delete body.response_format;
      res = await venice("/chat/completions", body, 240_000);
    } else throw e;
  }

  const json = (await res.json()) as {
    choices?: { message?: { content?: string }; finish_reason?: string }[];
    cost?: { usd?: number };
  };
  const choice = json.choices?.[0];
  const content = choice?.message?.content ?? "";
  if (choice?.finish_reason === "length") {
    throw new VeniceError("A resposta da IA foi cortada pelo limite de tamanho. Tente de novo (ou reduza a duração da história).", 200);
  }
  if (choice?.finish_reason === "content_filter") {
    throw new VeniceError("O modelo de texto recusou o conteúdo. Use um modelo sem censura ou ajuste o contexto.", 422);
  }
  if (!content.trim()) throw new VeniceError("A Venice devolveu uma resposta vazia.", 200);
  return { content, costUsd: Number(json.cost?.usd ?? 0) };
}

export { parseJsonLoose } from "@/lib/ai/json";

// --- Voz (TTS, síncrono, até 4.096 caracteres por chamada) ---------------------------

export const TTS_MAX_CHARS = 4000;

export async function speech(input: string, opts: { voice?: string; model?: string; language?: string | null } = {}): Promise<Buffer> {
  return (await speechWithRateLimit(input, opts)).audio;
}

/**
 * TTS que também devolve o estado do limite de requisições do modelo (cabeçalhos x-ratelimit-*),
 * para a narração em lotes se pautar por ele. tts-xai-v1: 60 pedidos por minuto na conta paga.
 */
export async function speechWithRateLimit(
  input: string,
  {
    voice,
    model,
    timeoutMs = 90_000,
    format = "mp3",
    speed,
    language: ttsLanguage,
  }: {
    voice?: string;
    model?: string;
    timeoutMs?: number;
    /** "wav" na narração do xAI (montagem em PCM: lib/audio/pcm.ts); "mp3" nos demais. */
    format?: "mp3" | "wav";
    /** Velocidade (0,7–1,5 no xAI). Ausente = padrão do modelo. Só o script de amostras usa por enquanto. */
    speed?: number;
    /** Idioma da narração: `languages.tts_language` ("pt-BR", "en", "es", "fr"...). Ausente = padrão do xAI (pt-BR) / VENICE_TTS_LANGUAGE. */
    language?: string | null;
  } = {},
): Promise<{ audio: Buffer; rate: RateLimitState | null }> {
  const ttsModel = model || veniceModels.tts();
  const body: Record<string, unknown> = {
    model: ttsModel,
    input,
    voice: voice || veniceModels.ttsVoice(),
    response_format: format,
  };
  if (speed !== undefined) body.speed = speed;
  // xAI: sempre com `language` (sem ele, falas curtas e nomes próprios saíam com sotaque inglês): o idioma da narração
  // (`languages.tts_language`) ou, sem ele, "pt-BR". MiniMax detecta sozinho; Kokoro e outros de uma voz recebem o idioma
  // ou VENICE_TTS_LANGUAGE. Regra em ttsLanguageFor (lib/ai/voices.ts).
  const language = ttsLanguageFor(ttsModel, veniceModels.ttsLanguage(), ttsLanguage);
  if (language) body.language = language;
  const res = await venice("/audio/speech", body, timeoutMs);
  return { audio: Buffer.from(await res.arrayBuffer()), rate: readRateLimit(res.headers) };
}

// --- Áudio em fila (efeitos sonoros / ambiente) ------------------------------------

// Limites do elevenlabs-sound-effects-v2 (GET /models): até 22 s, prompt até 450 caracteres, aceita loop.
const SFX_MAX_SECONDS = 22;
const SFX_PROMPT_LIMIT = 450;

export async function queueAudio(prompt: string, durationSeconds: number): Promise<string> {
  const res = await venice("/audio/queue", {
    model: veniceModels.sfx(),
    prompt: prompt.slice(0, SFX_PROMPT_LIMIT),
    duration_seconds: Math.max(1, Math.min(SFX_MAX_SECONDS, Math.round(durationSeconds))),
    loop: process.env.VENICE_SFX_LOOP !== "false",
  });
  const json = (await res.json()) as { queue_id?: string };
  if (!json.queue_id) throw new VeniceError("A Venice não devolveu o id da fila de áudio.", 200);
  return json.queue_id;
}

/**
 * Música da cena na fila de áudio (modelos de música: lib/ai/music.ts). Só manda os campos que o modelo
 * aceita (a Venice recusa campos extras): force_instrumental e loop quando suportados.
 */
export async function queueMusic(prompt: string, { model = veniceModels.music(), seconds }: { model?: string; seconds: number }): Promise<string> {
  const spec = musicSpec(model);
  const body: Record<string, unknown> = {
    model,
    prompt: prompt.slice(0, spec.promptLimit),
    duration_seconds: Math.max(spec.minSeconds, Math.min(spec.maxSeconds, Math.round(seconds))),
  };
  if (spec.forceInstrumental) body.force_instrumental = true;
  if (spec.loop) body.loop = true;
  const res = await venice("/audio/queue", body);
  const json = (await res.json()) as { queue_id?: string };
  if (!json.queue_id) throw new VeniceError("A Venice não devolveu o id da fila de áudio.", 200);
  return json.queue_id;
}

/** null enquanto processa; o arquivo quando pronto. `model`: o da fila (padrão: o de efeitos/ambiente). */
export async function retrieveAudio(queueId: string, model: string = veniceModels.sfx()): Promise<{ data: Buffer; mime: string } | null> {
  const res = await venice("/audio/retrieve", { model, queue_id: queueId });
  const type = res.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    const json = (await res.json()) as { status?: string; error?: string };
    if (json.status && /fail|error/i.test(json.status)) throw new VeniceAudioFailedError(json.error ?? json.status);
    return null;
  }
  return { data: Buffer.from(await res.arrayBuffer()), mime: type.split(";")[0] || "audio/mpeg" };
}

export async function completeAudio(queueId: string, model: string = veniceModels.sfx()) {
  await venice("/audio/complete", { model, queue_id: queueId }).catch(() => {});
}
