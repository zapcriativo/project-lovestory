import "server-only";
import { COVER_NEGATIVE_PROMPT } from "@/lib/venice/cover-prompt";
import { DEFAULT_TEXT_MODEL } from "@/lib/ai/models";
import { DEFAULT_TTS_MODEL, defaultNarratorVoice, isMultiVoiceModel } from "@/lib/ai/voices";

export { DEFAULT_TTS_MODEL, isMultiVoiceModel };

// Cliente da API da Venice: texto, imagem, voz e áudio (fila assíncrona).
// Modelos e vozes vêm do .env para poder trocar sem mexer no código.
// VENICE_BASE_URL permite apontar para o mock local (scripts/mock-venice.mjs) em testes.
const BASE = process.env.VENICE_BASE_URL || "https://api.venice.ai/api/v1";

export const veniceModels = {
  text: () => process.env.VENICE_TEXT_MODEL || DEFAULT_TEXT_MODEL,
  image: () => process.env.VENICE_IMAGE_MODEL || "flux-2-pro",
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
};

export function veniceEnabled() {
  return Boolean(process.env.VENICE_API_KEY);
}

export class VeniceError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}

function friendly(status: number, detail: string) {
  if (status === 401) return "Chave da Venice inválida.";
  if (status === 402) return "Sem saldo na conta da Venice.";
  if (status === 422) return "A Venice recusou o pedido pela política de conteúdo. Ajuste o tema ou o contexto.";
  if (status === 429) return "Limite de requisições da Venice atingido. Tente de novo em instantes.";
  if (status === 503) return "Modelo da Venice sem capacidade no momento. Tente de novo.";
  return `Venice respondeu ${status}. ${detail.slice(0, 300)}`;
}

async function venice(path: string, body: unknown, timeoutMs = 120_000): Promise<Response> {
  const apiKey = process.env.VENICE_API_KEY;
  if (!apiKey) throw new VeniceError("VENICE_API_KEY não configurada.", 0);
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
    throw new VeniceError(friendly(res.status, detail), res.status);
  }
  return res;
}

// --- Imagem ------------------------------------------------------------------------

export type VeniceImage = { base64: string; mime: string };

// Alguns modelos trabalham por proporção (e recusam width/height); outros por pixels.
function usesAspectRatio(model: string) {
  return /qwen|nano-banana|gpt-image|grok|flux/i.test(model);
}

const SIZES = {
  "3:4": { width: 896, height: 1196 },
  "16:9": { width: 1344, height: 768 },
  "1:1": { width: 1024, height: 1024 },
} as const;

export async function generateImages(
  prompt: string,
  { variants = 1, aspect = "3:4" as keyof typeof SIZES, negative = COVER_NEGATIVE_PROMPT } = {},
): Promise<VeniceImage[]> {
  const model = veniceModels.image();
  const body: Record<string, unknown> = {
    model,
    prompt,
    negative_prompt: negative,
    format: "webp",
    variants,
    safe_mode: true,
    hide_watermark: true,
  };
  if (usesAspectRatio(model)) body.aspect_ratio = aspect;
  else Object.assign(body, SIZES[aspect]);

  // A moderação avalia a imagem gerada: uma recusa (422) ou resposta sem imagens
  // costuma passar na tentativa seguinte. Tenta até 3 vezes antes de desistir.
  let lastError: unknown;
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const res = await venice("/image/generate", body);
      const json = (await res.json()) as { images?: string[] };
      const images = (json.images ?? []).map((b64) => ({ base64: b64.replace(/^data:image\/\w+;base64,/, ""), mime: "image/webp" }));
      if (images.length) return images;
      lastError = new VeniceError("A Venice não devolveu imagens (provável bloqueio de conteúdo).", 422);
    } catch (e) {
      if (!(e instanceof VeniceError && e.status === 422)) throw e;
      lastError = e;
    }
  }
  throw lastError;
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

export async function speech(input: string, { voice, model }: { voice?: string; model?: string } = {}): Promise<Buffer> {
  const ttsModel = model || veniceModels.tts();
  const body: Record<string, unknown> = {
    model: ttsModel,
    input,
    voice: voice || veniceModels.ttsVoice(),
    response_format: "mp3",
  };
  // O MiniMax detecta o idioma sozinho (a API não lista `language` para ele); Kokoro precisa dele.
  if (!isMultiVoiceModel(ttsModel)) body.language = veniceModels.ttsLanguage();
  const res = await venice("/audio/speech", body, 180_000);
  return Buffer.from(await res.arrayBuffer());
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

/** null enquanto processa; o arquivo quando pronto. */
export async function retrieveAudio(queueId: string): Promise<{ data: Buffer; mime: string } | null> {
  const res = await venice("/audio/retrieve", { model: veniceModels.sfx(), queue_id: queueId });
  const type = res.headers.get("content-type") ?? "";
  if (type.includes("application/json")) {
    const json = (await res.json()) as { status?: string; error?: string };
    if (json.status && /fail|error/i.test(json.status)) throw new VeniceError(`Falha ao gerar áudio: ${json.error ?? json.status}`, 200);
    return null;
  }
  return { data: Buffer.from(await res.arrayBuffer()), mime: type.split(";")[0] || "audio/mpeg" };
}

export async function completeAudio(queueId: string) {
  await venice("/audio/complete", { model: veniceModels.sfx(), queue_id: queueId }).catch(() => {});
}
