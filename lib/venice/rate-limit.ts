// Leitura dos cabeçalhos de limite de requisições da Venice (sem rede, testável).
//
// O que a Venice devolve (conferido em 03/12/2026, conta paga, tts-xai-v1 = 60 RPM; os limites por
// modelo estão em GET /api_keys/rate_limits):
//   x-ratelimit-limit-requests: 60
//   x-ratelimit-remaining-requests: 59
//   x-ratelimit-reset-requests: 1796326314755   (epoch em ms: quando a janela de 1 min recomeça)
//   x-ratelimit-remaining / x-ratelimit-resets  (um segundo limite da chave, também epoch em ms)
// Em 429 pode vir Retry-After (segundos ou data HTTP).

export type RateLimitState = {
  limit?: number;
  remaining?: number;
  /** Epoch em ms em que a janela recomeça. */
  resetAt?: number;
};

type HeaderSource = { get(name: string): string | null };

function toNumber(value: string | null): number | undefined {
  if (value == null || value.trim() === "") return undefined;
  const n = Number(value);
  return Number.isFinite(n) ? n : undefined;
}

/**
 * Converte um cabeçalho de reset em epoch (ms). Aceita epoch em ms, epoch em segundos,
 * segundos relativos ("12", "1.5") e duração no estilo "1m30s" / "500ms".
 */
export function parseResetHeader(value: string | null, now: number): number | undefined {
  if (value == null) return undefined;
  const raw = value.trim();
  if (!raw) return undefined;
  const n = Number(raw);
  if (Number.isFinite(n)) {
    if (n > 1e12) return n; // epoch em ms
    if (n > 1e9) return n * 1000; // epoch em segundos
    return now + Math.max(0, n) * 1000; // segundos a partir de agora
  }
  const duration = raw.match(/^(?:(\d+(?:\.\d+)?)h)?(?:(\d+(?:\.\d+)?)m(?!s))?(?:(\d+(?:\.\d+)?)s)?(?:(\d+(?:\.\d+)?)ms)?$/);
  if (duration && duration.slice(1).some(Boolean)) {
    const [, h, m, s, ms] = duration;
    return now + Number(h ?? 0) * 3_600_000 + Number(m ?? 0) * 60_000 + Number(s ?? 0) * 1000 + Number(ms ?? 0);
  }
  const date = Date.parse(raw);
  return Number.isFinite(date) ? date : undefined;
}

/** Estado do limite de requisições do modelo a partir dos cabeçalhos (null se a resposta não traz). */
export function readRateLimit(headers: HeaderSource, now = Date.now()): RateLimitState | null {
  const remaining = toNumber(headers.get("x-ratelimit-remaining-requests"));
  const resetAt = parseResetHeader(headers.get("x-ratelimit-reset-requests"), now);
  const limit = toNumber(headers.get("x-ratelimit-limit-requests"));
  if (remaining === undefined && resetAt === undefined && limit === undefined) return null;
  return { limit, remaining, resetAt };
}

/**
 * Quanto esperar (ms) antes de repetir um pedido recusado (429/503), segundo a própria resposta.
 * Ordem: Retry-After; reset do limite que zerou; reset do limite de requisições. undefined = sem pista.
 */
export function retryAfterMs(headers: HeaderSource, now = Date.now()): number | undefined {
  const retryAfter = headers.get("retry-after");
  if (retryAfter != null && retryAfter.trim() !== "") {
    const seconds = Number(retryAfter.trim());
    if (Number.isFinite(seconds)) return Math.max(0, Math.round(seconds * 1000));
    const date = Date.parse(retryAfter);
    if (Number.isFinite(date)) return Math.max(0, date - now);
  }
  const candidates: { remaining?: number; resetAt?: number }[] = [
    {
      remaining: toNumber(headers.get("x-ratelimit-remaining-requests")),
      resetAt: parseResetHeader(headers.get("x-ratelimit-reset-requests"), now),
    },
    {
      remaining: toNumber(headers.get("x-ratelimit-remaining")),
      resetAt: parseResetHeader(headers.get("x-ratelimit-resets"), now),
    },
  ];
  const exhausted = candidates.filter((c) => c.remaining !== undefined && c.remaining <= 0 && c.resetAt !== undefined);
  const pick = exhausted.length ? exhausted : candidates.slice(0, 1).filter((c) => c.resetAt !== undefined);
  if (!pick.length) return undefined;
  const until = Math.max(...pick.map((c) => c.resetAt!));
  return Math.max(0, until - now);
}
