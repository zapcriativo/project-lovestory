// Narração em lotes respeitando o limite de requisições da Venice (sem rede: testável com `speak`/`save` falsos).
//
// - Cada pedaço é salvo assim que fica pronto; quem chama passa os já prontos (`done`) e eles são pulados.
// - Um "portão" lê os cabeçalhos x-ratelimit-* e, quando a janela acaba, espera o reset em vez de levar 429.
// - 429/5xx/rede: nova tentativa respeitando Retry-After / reset; sem pista, backoff exponencial com jitter.
// - Prazo por chamada: não começa pedido novo depois do prazo "macio" e não espera além do prazo "duro"
//   (cada chamada é uma server action com maxDuration de 300 s; passos "running" há 5 min são retomados).

import { publicErrorMessage } from "@/lib/safe-error";
import { isTransientVeniceError, VeniceError } from "@/lib/venice/errors";
import type { RateLimitState } from "@/lib/venice/rate-limit";
import type { TtsRequest } from "@/lib/ai/narration";
import { modelRefusesExplicit, ttsModelLabel } from "@/lib/ai/voices";

export type SpeechResult = { audio: Uint8Array; rate: RateLimitState | null };

export type Clock = {
  now(): number;
  sleep(ms: number): Promise<void>;
  random(): number;
};

export const realClock: Clock = {
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  random: () => Math.random(),
};

/** Tentativas por pedido de TTS (só falhas passageiras repetem). */
export const TTS_ATTEMPTS = 6;
/** Esperas entre tentativas sem pista da Venice: ~4 s, 10 s, 20 s, 40 s, 60 s (±20% de jitter). */
export const TTS_BACKOFF_MS = [4_000, 10_000, 20_000, 40_000, 60_000] as const;
/** ElevenLabs/Gemini respondem à cena de sexo com 500/400 que não passam em nova tentativa: só 2 tentativas (a 2ª cobre um 500 passageiro). */
export const TTS_ATTEMPTS_REFUSING_MODELS = 2;
/** Retry-After maior que isso = limite longo (ex.: diário): não adianta esperar dentro da chamada. */
export const TTS_MAX_WAIT_MS = 90_000;
/** Concorrência padrão do TTS (VENICE_TTS_CONCURRENCY muda; 1 a 4). */
export const DEFAULT_TTS_CONCURRENCY = 2;

export function ttsConcurrency(value = process.env.VENICE_TTS_CONCURRENCY): number {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n >= 1 ? Math.min(4, n) : DEFAULT_TTS_CONCURRENCY;
}

/** Espera da tentativa `attempt` (1 = depois da 1ª falha) com jitter de ±20%. */
export function backoffDelayMs(attempt: number, random: () => number = Math.random): number {
  const base = TTS_BACKOFF_MS[Math.min(Math.max(attempt, 1), TTS_BACKOFF_MS.length) - 1];
  return Math.round(base * (0.8 + 0.4 * random()));
}

/**
 * Portão do limite de requisições de um modelo. Guarda quantos pedidos restam na janela atual
 * (segundo a última resposta, descontando os que ainda estão em voo) e quando ela recomeça.
 */
export class RateGate {
  private remaining: number | undefined;
  private resetAt: number | undefined;
  private inFlight = 0;

  constructor(private readonly clock: Clock = realClock) {}

  /** Reserva um pedido. Espera o reset se a janela acabou; false se a espera passaria de `deadline`. */
  async acquire(deadline: number): Promise<boolean> {
    for (;;) {
      const now = this.clock.now();
      if (this.resetAt !== undefined && now >= this.resetAt) {
        this.remaining = undefined;
        this.resetAt = undefined;
      }
      if (this.remaining === undefined || this.remaining > 0) {
        if (this.remaining !== undefined) this.remaining--;
        this.inFlight++;
        return true;
      }
      // Margem de 0,5 s sobre o reset (relógios diferentes).
      const wait = this.resetAt! - now + 500;
      if (now + wait > deadline) return false;
      await this.clock.sleep(wait);
    }
  }

  /** Fim de um pedido; com os cabeçalhos da resposta, atualiza o que resta na janela. */
  release(rate: RateLimitState | null) {
    this.inFlight = Math.max(0, this.inFlight - 1);
    if (!rate || rate.remaining === undefined || rate.resetAt === undefined) return;
    if (rate.resetAt <= this.clock.now()) return;
    const remaining = Math.max(0, rate.remaining - this.inFlight);
    const sameWindow = this.resetAt !== undefined && Math.abs(rate.resetAt - this.resetAt) < 1000;
    this.remaining = sameWindow && this.remaining !== undefined ? Math.min(this.remaining, remaining) : remaining;
    this.resetAt = sameWindow ? Math.max(this.resetAt!, rate.resetAt) : rate.resetAt;
  }

  /** Depois de um 429: ninguém pede nada até `until`. */
  block(until: number) {
    this.remaining = 0;
    this.resetAt = Math.max(this.resetAt ?? 0, until);
  }

  /** Para testes. */
  snapshot() {
    return { remaining: this.remaining, resetAt: this.resetAt, inFlight: this.inFlight };
  }
}

/** A chamada chegou ao prazo antes de conseguir este pedido (não é falha: o pedaço fica para a próxima). */
export class DeadlineReached extends Error {
  constructor(readonly lastError?: unknown) {
    super("Prazo da chamada atingido.");
    this.name = "DeadlineReached";
  }
}

type RetryOptions = { attempts?: number; hardDeadline: number; clock?: Clock; gate: RateGate };

/**
 * Faz um pedido de TTS com novas tentativas para falhas passageiras. Respeita `retryAfterMs` do erro
 * (Retry-After / reset do limite) e, sem ele, usa backoff exponencial com jitter.
 * Falha não passageira (400, 401, 402, 422…) sobe na hora.
 */
export async function speakWithRetry<T extends { rate: RateLimitState | null }>(
  speak: (timeoutMs: number) => Promise<T>,
  { attempts = TTS_ATTEMPTS, hardDeadline, clock = realClock, gate }: RetryOptions,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= attempts; attempt++) {
    if (!(await gate.acquire(hardDeadline))) throw new DeadlineReached(lastError);
    // O pedido não pode passar do prazo duro (mínimo de 15 s para não abortar um pedido curto à toa).
    const timeoutMs = Math.max(15_000, Math.min(90_000, hardDeadline - clock.now()));
    try {
      const result = await speak(timeoutMs);
      gate.release(result.rate);
      return result;
    } catch (e) {
      gate.release(null);
      lastError = e;
      if (!isTransientVeniceError(e) || attempt === attempts) throw e;
      if (e.retryAfterMs !== undefined && e.retryAfterMs > TTS_MAX_WAIT_MS) throw e;
      const now = clock.now();
      const wait =
        e.retryAfterMs !== undefined
          ? e.retryAfterMs + 250 + Math.round(750 * clock.random()) // pequena folga para não chegar todos juntos
          : backoffDelayMs(attempt, () => clock.random());
      if (now + wait > hardDeadline) throw new DeadlineReached(e);
      if (e.status === 429) {
        // Limite: segura todos os pedidos do modelo (os outros trabalhadores também esperam no portão).
        gate.block(now + wait);
      } else {
        await clock.sleep(wait);
      }
    }
  }
  throw lastError;
}

export type NarrateOptions = {
  concurrency: number;
  /** Epoch ms: depois disso não começa pedaço novo. */
  softDeadline: number;
  /** Epoch ms: nenhuma espera passa daqui. */
  hardDeadline: number;
  /** Máximo de pedaços novos nesta chamada (para o progresso aparecer na tela de tempos em tempos). */
  maxRequests?: number;
  attempts?: number;
  clock?: Clock;
  gate?: RateGate;
};

export type NarrateDeps = {
  /** Pede o áudio de um trecho (TTS). */
  speak: (request: TtsRequest, timeoutMs: number) => Promise<SpeechResult>;
  /** Salva o pedaço `index` (Storage). Chamado logo que o áudio chega. */
  save: (index: number, audio: Uint8Array) => Promise<void>;
};

export type NarrateOutcome = {
  /** Índices narrados E salvos nesta chamada. */
  completed: number[];
  /** Pedidos que a Venice atendeu (e cobrou) nesta chamada, inclusive um eventual pedaço que falhou ao salvar. */
  spent: TtsRequest[];
  /** Falha que parou a chamada (não passageira, tentativas esgotadas ou erro ao salvar). */
  error?: unknown;
  /** A chamada parou pelo prazo com pedidos ainda pendentes. */
  deadlineHit: boolean;
  /** Último erro passageiro visto quando o prazo parou um pedido (para explicar a falha se nada andou). */
  deadlineCause?: unknown;
};

/** Narra os trechos do plano que ainda não estão em `done`, na ordem, com no máximo `concurrency` em paralelo. */
export async function narratePending(
  plan: readonly TtsRequest[],
  done: ReadonlySet<number>,
  opts: NarrateOptions,
  deps: NarrateDeps,
): Promise<NarrateOutcome> {
  const clock = opts.clock ?? realClock;
  const gate = opts.gate ?? new RateGate(clock);
  const pending = plan.map((_, i) => i).filter((i) => !done.has(i));
  const limit = Math.min(pending.length, opts.maxRequests ?? pending.length);
  const outcome: NarrateOutcome = { completed: [], spent: [], deadlineHit: false };
  let next = 0;
  let stop = false;

  const worker = async () => {
    while (!stop && next < limit) {
      if (clock.now() >= opts.softDeadline) {
        outcome.deadlineHit = true;
        return;
      }
      const index = pending[next++];
      const request = plan[index];
      let audio: Uint8Array;
      try {
        ({ audio } = await speakWithRetry((timeoutMs) => deps.speak(request, timeoutMs), {
          attempts: opts.attempts,
          hardDeadline: opts.hardDeadline,
          clock,
          gate,
        }));
      } catch (e) {
        if (e instanceof DeadlineReached) {
          outcome.deadlineHit = true;
          outcome.deadlineCause ??= e.lastError;
        } else outcome.error ??= e;
        stop = true;
        return;
      }
      outcome.spent.push(request);
      try {
        await deps.save(index, audio);
      } catch (e) {
        outcome.error ??= e;
        stop = true;
        return;
      }
      outcome.completed.push(index);
    }
  };

  await Promise.all(Array.from({ length: Math.max(1, Math.min(opts.concurrency, limit)) }, worker));
  outcome.completed.sort((a, b) => a - b);
  return outcome;
}

/**
 * Recusa de conteúdo do modelo de voz (só ElevenLabs e Gemini, que não narram texto sexual: ElevenLabs responde HTTP 500 e o
 * Gemini HTTP 400 "content policy"). null = não parece recusa (ou modelo que narra tudo, como o xAI).
 */
export function ttsRefusalMessage(e: unknown, model: string): string | null {
  if (!modelRefusesExplicit(model) || !(e instanceof VeniceError)) return null;
  const policy = e.status === 400 && /content policy|política de conteúdo/i.test(`${e.message} ${e.body ?? ""}`);
  if (e.status !== 500 && !policy) return null;
  return `O modelo ${ttsModelLabel(model)} recusou este trecho (HTTP ${e.status}): ele não narra texto sexual explícito. Use o xAI para esta história, ou escolha esse modelo só para histórias sem cena de sexo.`;
}

/** Mensagem curta para o admin quando a narração para por limite/erro. */
export function narrationErrorMessage(e: unknown, model?: string): string {
  const refusal = model ? ttsRefusalMessage(e, model) : null;
  if (refusal) return refusal;
  if (e instanceof VeniceError && e.status === 429) {
    const wait = e.retryAfterMs !== undefined ? ` A Venice libera de novo em ~${Math.max(1, Math.ceil(e.retryAfterMs / 60_000))} min.` : "";
    return `Limite de requisições da Venice atingido mesmo esperando.${wait} Os trechos já narrados foram guardados; "Tentar de novo" continua de onde parou.`;
  }
  return publicErrorMessage(e, "Falha na narração.");
}
