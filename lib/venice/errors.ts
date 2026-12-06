// Erro da API da Venice. Fica fora de client.ts (que é server-only) para as regras de nova tentativa
// poderem ser testadas sem rede.

export class VeniceError extends Error {
  constructor(
    message: string,
    /** Status HTTP da Venice; 0 = falha de rede ou tempo esgotado (sem resposta). */
    readonly status: number,
    /** Quanto esperar antes de tentar de novo, quando a Venice diz (Retry-After / reset do limite). */
    readonly retryAfterMs?: number,
    /** Corpo da resposta de erro (cortado), para quem precisa ler um campo (ex.: `credits_refunded` do 422). */
    readonly body?: string,
  ) {
    super(message);
    this.name = "VeniceError";
  }
}

/**
 * A Venice devolveu a imagem borrada (cabeçalho `x-venice-is-blurred: true`): o filtro de conteúdo adulto
 * (Safe Venice) cobriu a imagem. Já tentamos de novo uma vez; o admin pode tentar outra vez ou pular.
 */
export class VeniceBlurredError extends VeniceError {
  constructor(
    message = "A Venice devolveu a imagem borrada pelo filtro de conteúdo adulto (duas vezes seguidas).",
    /** Imagens cobradas pela Venice nas tentativas (borradas também custam). */
    readonly billed = 0,
  ) {
    super(message, 200);
    this.name = "VeniceBlurredError";
  }
}

/**
 * A moderação da Venice BLOQUEOU a imagem (diferente de borrada): recusa de política (HTTP 422, ContentViolationError),
 * imagem devolvida tarjada com `x-venice-is-content-violation: true`, ou resposta sem imagens (variantes omitidas,
 * `content_policy_violation_count`). Status 422 para quem só olha o VeniceError. `billed` = imagens cobradas (a Venice
 * cobra quando gerou e depois recusou: `credits_refunded: false`, e a imagem tarjada também conta).
 */
export class VeniceBlockedError extends VeniceError {
  constructor(
    message = "A moderação da Venice bloqueou a imagem.",
    readonly billed = 0,
  ) {
    super(message, 422);
    this.name = "VeniceBlockedError";
  }
}

/**
 * A fila de áudio da Venice respondeu que ESTE pedido falhou (status FAILED/ERROR): o `queue_id` não volta mais, só
 * enfileirando de novo. Diferente de falha de rede/HTTP, em que o mesmo `queue_id` ainda pode ser consultado.
 */
export class VeniceAudioFailedError extends VeniceError {
  constructor(detail: string) {
    super(`Falha ao gerar áudio: ${detail}`, 200);
    this.name = "VeniceAudioFailedError";
  }
}

/** Falha passageira (rede, tempo esgotado, limite de requisições, erro do servidor): vale tentar de novo. */
export function isTransientVeniceError(e: unknown): e is VeniceError {
  return e instanceof VeniceError && (e.status === 0 || e.status === 429 || e.status >= 500);
}
