import { describe, expect, it } from "vitest";
import { VeniceError } from "@/lib/venice/errors";
import { parseResetHeader, readRateLimit, retryAfterMs } from "@/lib/venice/rate-limit";
import {
  backoffDelayMs,
  DeadlineReached,
  narratePending,
  RateGate,
  speakWithRetry,
  TTS_ATTEMPTS,
  ttsConcurrency,
  type Clock,
  type SpeechResult,
} from "@/lib/ai/tts-batch";
import type { TtsRequest } from "@/lib/ai/narration";

const T0 = 1_796_326_000_000;

/** Relógio falso: `sleep` avança o tempo na hora (sem esperar de verdade). */
function fakeClock(start = T0): Clock & { sleeps: number[]; t: () => number } {
  let t = start;
  const sleeps: number[] = [];
  return {
    now: () => t,
    sleep: async (ms) => {
      sleeps.push(ms);
      t += ms;
    },
    random: () => 0.5, // jitter neutro: backoff = valor-base
    sleeps,
    t: () => t,
  };
}

const headers = (h: Record<string, string>) => new Headers(h);
const ok = (rate: SpeechResult["rate"] = null): SpeechResult => ({ audio: new Uint8Array([1, 2, 3]), rate });
const limited = (retryAfter?: number) => new VeniceError("Limite de requisições da Venice atingido.", 429, retryAfter);

describe("cabeçalhos de limite da Venice", () => {
  it("lê os cabeçalhos reais do tts-xai-v1 (60 RPM, reset em epoch ms)", () => {
    const rate = readRateLimit(
      headers({
        "x-ratelimit-limit-requests": "60",
        "x-ratelimit-remaining-requests": "59",
        "x-ratelimit-reset-requests": String(T0 + 59_000),
        "x-ratelimit-remaining": "50",
        "x-ratelimit-resets": String(T0 + 29_000),
      }),
      T0,
    );
    expect(rate).toEqual({ limit: 60, remaining: 59, resetAt: T0 + 59_000 });
  });

  it("sem cabeçalhos de limite devolve null", () => {
    expect(readRateLimit(headers({ "content-type": "audio/mpeg" }), T0)).toBeNull();
  });

  it("entende reset em epoch ms, epoch s, segundos, duração e data", () => {
    expect(parseResetHeader(String(T0 + 5000), T0)).toBe(T0 + 5000);
    expect(parseResetHeader(String(Math.floor((T0 + 5000) / 1000)), T0)).toBe(T0 + 5000);
    expect(parseResetHeader("12", T0)).toBe(T0 + 12_000);
    expect(parseResetHeader("1m30s", T0)).toBe(T0 + 90_000);
    expect(parseResetHeader("500ms", T0)).toBe(T0 + 500);
    expect(parseResetHeader(new Date(T0 + 7000).toUTCString(), T0)).toBe(Math.floor((T0 + 7000) / 1000) * 1000);
    expect(parseResetHeader("", T0)).toBeUndefined();
    expect(parseResetHeader(null, T0)).toBeUndefined();
  });

  it("Retry-After em segundos ou data HTTP tem prioridade", () => {
    expect(retryAfterMs(headers({ "retry-after": "17", "x-ratelimit-reset-requests": String(T0 + 50_000) }), T0)).toBe(17_000);
    expect(retryAfterMs(headers({ "retry-after": new Date(T0 + 30_000).toUTCString() }), T0)).toBe(30_000);
  });

  it("sem Retry-After usa o reset do limite que zerou", () => {
    expect(
      retryAfterMs(
        headers({
          "x-ratelimit-remaining-requests": "0",
          "x-ratelimit-reset-requests": String(T0 + 42_000),
          "x-ratelimit-remaining": "10",
          "x-ratelimit-resets": String(T0 + 5_000),
        }),
        T0,
      ),
    ).toBe(42_000);
    expect(retryAfterMs(headers({ "x-ratelimit-remaining": "0", "x-ratelimit-resets": String(T0 + 8_000) }), T0)).toBe(8_000);
  });

  it("sem pista nenhuma devolve undefined (quem chama usa backoff)", () => {
    expect(retryAfterMs(headers({}), T0)).toBeUndefined();
  });
});

describe("backoff e concorrência", () => {
  it("backoff exponencial: 4 s, 10 s, 20 s, 40 s, 60 s (teto), com jitter de ±20%", () => {
    expect([1, 2, 3, 4, 5, 6, 9].map((a) => backoffDelayMs(a, () => 0.5))).toEqual([4000, 10_000, 20_000, 40_000, 60_000, 60_000, 60_000]);
    expect(backoffDelayMs(1, () => 0)).toBe(3200);
    expect(backoffDelayMs(1, () => 1)).toBe(4800);
  });

  it("VENICE_TTS_CONCURRENCY: padrão 2, entre 1 e 4", () => {
    expect(ttsConcurrency(undefined)).toBe(2);
    expect(ttsConcurrency("")).toBe(2);
    expect(ttsConcurrency("abc")).toBe(2);
    expect(ttsConcurrency("0")).toBe(2);
    expect(ttsConcurrency("1")).toBe(1);
    expect(ttsConcurrency("10")).toBe(4);
  });
});

describe("speakWithRetry", () => {
  it("429 com Retry-After: espera o tempo indicado (e não menos) e tenta de novo", async () => {
    const clock = fakeClock();
    const gate = new RateGate(clock);
    let calls = 0;
    const result = await speakWithRetry(
      async () => {
        calls++;
        if (calls === 1) throw limited(30_000);
        return ok();
      },
      { clock, gate, hardDeadline: T0 + 240_000 },
    );
    expect(result.audio).toBeInstanceOf(Uint8Array);
    expect(calls).toBe(2);
    const waited = clock.t() - T0;
    expect(waited).toBeGreaterThanOrEqual(30_000);
    expect(waited).toBeLessThan(32_000);
  });

  it("5xx/rede sem pista: backoff exponencial até dar certo", async () => {
    const clock = fakeClock();
    let calls = 0;
    await speakWithRetry(
      async () => {
        calls++;
        if (calls === 1) throw new VeniceError("Modelo sem capacidade.", 503);
        if (calls === 2) throw new VeniceError("Sem conexão.", 0);
        if (calls === 3) throw new VeniceError("Erro interno.", 500);
        return ok();
      },
      { clock, gate: new RateGate(clock), hardDeadline: T0 + 240_000 },
    );
    expect(calls).toBe(4);
    expect(clock.sleeps).toEqual([4000, 10_000, 20_000]);
  });

  it("429 sem Retry-After também usa backoff (e segura o portão)", async () => {
    const clock = fakeClock();
    const gate = new RateGate(clock);
    let calls = 0;
    await speakWithRetry(
      async () => {
        calls++;
        if (calls === 1) throw limited();
        return ok();
      },
      { clock, gate, hardDeadline: T0 + 240_000 },
    );
    expect(calls).toBe(2);
    expect(clock.t() - T0).toBe(4000 + 500);
  });

  it("falha não passageira (400/402/422) sobe na hora, sem esperar", async () => {
    for (const status of [400, 401, 402, 422]) {
      const clock = fakeClock();
      let calls = 0;
      await expect(
        speakWithRetry(
          async () => {
            calls++;
            throw new VeniceError("recusado", status);
          },
          { clock, gate: new RateGate(clock), hardDeadline: T0 + 240_000 },
        ),
      ).rejects.toMatchObject({ status });
      expect(calls).toBe(1);
      expect(clock.sleeps).toEqual([]);
    }
  });

  it("esgota as tentativas e devolve o último erro", async () => {
    const clock = fakeClock();
    let calls = 0;
    await expect(
      speakWithRetry(
        async () => {
          calls++;
          throw new VeniceError("Erro interno.", 502);
        },
        { clock, gate: new RateGate(clock), hardDeadline: T0 + 10 * 60_000 },
      ),
    ).rejects.toMatchObject({ status: 502 });
    expect(calls).toBe(TTS_ATTEMPTS);
  });

  it("Retry-After longo demais (limite diário) falha na hora", async () => {
    const clock = fakeClock();
    let calls = 0;
    await expect(
      speakWithRetry(
        async () => {
          calls++;
          throw limited(3_600_000);
        },
        { clock, gate: new RateGate(clock), hardDeadline: T0 + 240_000 },
      ),
    ).rejects.toMatchObject({ status: 429 });
    expect(calls).toBe(1);
  });

  it("espera que passaria do prazo da chamada vira DeadlineReached (o trecho fica para a próxima)", async () => {
    const clock = fakeClock();
    await expect(
      speakWithRetry(
        async () => {
          throw limited(50_000);
        },
        { clock, gate: new RateGate(clock), hardDeadline: T0 + 20_000 },
      ),
    ).rejects.toBeInstanceOf(DeadlineReached);
  });
});

describe("RateGate", () => {
  it("quando a janela acaba, espera o reset antes do próximo pedido", async () => {
    const clock = fakeClock();
    const gate = new RateGate(clock);
    expect(await gate.acquire(T0 + 240_000)).toBe(true);
    gate.release({ limit: 60, remaining: 0, resetAt: T0 + 20_000 });
    expect(await gate.acquire(T0 + 240_000)).toBe(true);
    expect(clock.sleeps).toEqual([20_500]);
  });

  it("desconta os pedidos em voo do que a Venice diz que resta", async () => {
    const clock = fakeClock();
    const gate = new RateGate(clock);
    await gate.acquire(T0 + 1000);
    await gate.acquire(T0 + 1000);
    gate.release({ remaining: 1, resetAt: T0 + 60_000 }); // o outro pedido ainda está em voo
    expect(gate.snapshot()).toMatchObject({ remaining: 0, inFlight: 1 });
  });

  it("não espera além do prazo", async () => {
    const clock = fakeClock();
    const gate = new RateGate(clock);
    gate.block(T0 + 60_000);
    expect(await gate.acquire(T0 + 30_000)).toBe(false);
    expect(clock.sleeps).toEqual([]);
  });
});

describe("narratePending", () => {
  const plan: TtsRequest[] = Array.from({ length: 6 }, (_, i) => ({ voice: i % 2 ? "leo" : "ara", text: `Trecho ${i}.` }));
  const base = { concurrency: 2, softDeadline: T0 + 120_000, hardDeadline: T0 + 240_000 };

  it("pula os trechos já salvos e salva cada novo assim que fica pronto", async () => {
    const clock = fakeClock();
    const spoken: string[] = [];
    const saved: number[] = [];
    const outcome = await narratePending(plan, new Set([0, 2, 5]), { ...base, clock }, {
      speak: async (r) => {
        spoken.push(r.text);
        return ok();
      },
      save: async (i) => {
        saved.push(i);
      },
    });
    expect(spoken.sort()).toEqual(["Trecho 1.", "Trecho 3.", "Trecho 4."]);
    expect(saved.sort()).toEqual([1, 3, 4]);
    expect(outcome.completed).toEqual([1, 3, 4]);
    expect(outcome.spent).toHaveLength(3);
    expect(outcome.error).toBeUndefined();
  });

  it("429 no meio: só o trecho recusado é repetido; o custo conta cada trecho uma vez", async () => {
    const clock = fakeClock();
    const calls = new Map<number, number>();
    const outcome = await narratePending(plan, new Set(), { ...base, concurrency: 1, clock }, {
      speak: async (r) => {
        const i = plan.indexOf(r);
        calls.set(i, (calls.get(i) ?? 0) + 1);
        if (i === 3 && calls.get(i) === 1) throw limited(10_000);
        return ok();
      },
      save: async () => {},
    });
    expect(outcome.completed).toEqual([0, 1, 2, 3, 4, 5]);
    expect([...calls.values()].reduce((a, b) => a + b, 0)).toBe(7);
    expect(outcome.spent).toHaveLength(6);
  });

  it("falha definitiva: o que já foi salvo fica, o resto não é tentado, e a nova tentativa continua dali", async () => {
    const clock = fakeClock();
    const store = new Set<number>();
    const first = await narratePending(plan, store, { ...base, concurrency: 1, clock }, {
      speak: async (r) => {
        if (plan.indexOf(r) === 3) throw new VeniceError("Sem saldo na conta da Venice.", 402);
        return ok();
      },
      save: async (i) => {
        store.add(i);
      },
    });
    expect(first.error).toMatchObject({ status: 402 });
    expect(first.completed).toEqual([0, 1, 2]);
    expect(first.spent).toHaveLength(3);

    const spoken: number[] = [];
    const second = await narratePending(plan, new Set(store), { ...base, concurrency: 1, clock }, {
      speak: async (r) => {
        spoken.push(plan.indexOf(r));
        return ok();
      },
      save: async (i) => {
        store.add(i);
      },
    });
    expect(spoken).toEqual([3, 4, 5]);
    expect(second.completed).toEqual([3, 4, 5]);
    expect(store.size).toBe(plan.length);
  });

  it("erro ao salvar conta o custo do pedido (a Venice cobrou) mas não marca o trecho como pronto", async () => {
    const clock = fakeClock();
    const outcome = await narratePending(plan, new Set(), { ...base, concurrency: 1, clock }, {
      speak: async () => ok(),
      save: async (i) => {
        if (i === 1) throw new Error("Falha ao guardar um pedaço da narração.");
      },
    });
    expect(outcome.completed).toEqual([0]);
    expect(outcome.spent).toHaveLength(2);
    expect(outcome.error).toBeInstanceOf(Error);
  });

  it("respeita o máximo por chamada e o prazo macio", async () => {
    const clock = fakeClock();
    const capped = await narratePending(plan, new Set(), { ...base, maxRequests: 4, clock }, { speak: async () => ok(), save: async () => {} });
    expect(capped.completed).toEqual([0, 1, 2, 3]);

    const slow = fakeClock();
    const timed = await narratePending(plan, new Set(), { ...base, concurrency: 1, softDeadline: T0 + 25_000, clock: slow }, {
      speak: async () => {
        await slow.sleep(10_000); // cada trecho leva 10 s
        return ok();
      },
      save: async () => {},
    });
    expect(timed.completed).toEqual([0, 1, 2]);
    expect(timed.deadlineHit).toBe(true);
    expect(timed.error).toBeUndefined();
  });

  it("segue o ritmo do limite (60/min) sem levar 429", async () => {
    const clock = fakeClock();
    const many: TtsRequest[] = Array.from({ length: 130 }, (_, i) => ({ voice: "ara", text: `T${i}` }));
    // Venice falsa: 60 pedidos por janela de 60 s, cabeçalhos como os reais.
    let windowStart = clock.now();
    let used = 0;
    let rejected = 0;
    const outcome = await narratePending(many, new Set(), { concurrency: 2, softDeadline: T0 + 10 * 60_000, hardDeadline: T0 + 11 * 60_000, clock }, {
      speak: async () => {
        await clock.sleep(300);
        if (clock.now() >= windowStart + 60_000) {
          windowStart = clock.now();
          used = 0;
        }
        if (used >= 60) {
          rejected++;
          throw limited(windowStart + 60_000 - clock.now());
        }
        used++;
        return ok({ limit: 60, remaining: 60 - used, resetAt: windowStart + 60_000 });
      },
      save: async () => {},
    });
    expect(outcome.completed).toHaveLength(130);
    expect(rejected).toBe(0);
    // 130 pedidos a 60/min: pelo menos duas viradas de janela.
    expect(clock.t() - T0).toBeGreaterThanOrEqual(120_000);
  });
});
