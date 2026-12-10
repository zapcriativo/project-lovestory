import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

type Fake = { url: string; duration: number | null; hasFailed: boolean; calls: unknown[][]; disposed: boolean };
const made: Fake[] = [];
const spec: Record<string, { duration: number | null; failed?: boolean }> = {};

vi.mock("@/components/scene-music", () => ({
  SceneMusic: class {
    f: Fake;
    constructor(url: string) {
      this.f = { url, duration: spec[url]?.duration ?? null, hasFailed: Boolean(spec[url]?.failed), calls: [], disposed: false };
      made.push(this.f);
    }
    unlock() {}
    set(...a: unknown[]) {
      this.f.calls.push(a);
    }
    dispose() {
      this.f.disposed = true;
    }
    get duration() {
      return this.f.duration;
    }
    get hasFailed() {
      return this.f.hasFailed;
    }
  },
}));

import { MusicPlaylist } from "@/components/music-playlist";
import { shouldAdvance, TrackQueue } from "@/components/music-queue";

const ctx = {} as AudioContext;
const tick = (s: number) => vi.advanceTimersByTime(s * 1000);
const urlsMade = () => made.map((m) => m.url);

beforeEach(() => {
  vi.useFakeTimers();
  made.length = 0;
  for (const k of Object.keys(spec)) delete spec[k];
});
afterEach(() => vi.useRealTimers());

describe("shouldAdvance", () => {
  it("termina o crossfade antes de o LoopTrack agendar a volta (d - 3 s)", () => {
    // faixa de 120 s: troca em <= 120 - 3 - 2 - 0.3 = 114.7
    expect(shouldAdvance(114.7, 120)).toBe(true);
    expect(shouldAdvance(114, 120)).toBe(false);
    expect(114.7 + 2).toBeLessThanOrEqual(120 - 3);
  });
  it("nunca com played 0 e nunca antes da metade (faixa curtíssima)", () => {
    expect(shouldAdvance(0, 2)).toBe(false);
    expect(shouldAdvance(0.5, 2)).toBe(false);
    expect(shouldAdvance(1, 2)).toBe(true);
  });
});

describe("TrackQueue.failNext", () => {
  it("pula a pré-carregada que falhou sem sair da atual", () => {
    const q = new TrackQueue(["a", "b", "c"]);
    q.failNext();
    expect(q.current).toBe("a");
    expect(q.peek()).toBe("c");
  });
});

describe("MusicPlaylist", () => {
  it("não conta tempo antes de a faixa carregar (duração null)", () => {
    spec.a = { duration: null };
    spec.b = { duration: 10 };
    const p = new MusicPlaylist(["a", "b"], ctx);
    p.unlock();
    p.set(0.4, 1);
    tick(60);
    expect(urlsMade()).toEqual(["a"]); // nada de troca adiantada
    p.dispose();
  });

  it("com volume 0 não troca, mesmo com faixa curtíssima (só pré-carrega)", () => {
    spec.a = { duration: 2 };
    spec.b = { duration: 2 };
    const p = new MusicPlaylist(["a", "b"], ctx);
    p.unlock();
    tick(10);
    p.set(0, 1);
    tick(10);
    expect(made[0].calls.every((c) => c[0] === 0)).toBe(true);
    expect(made.filter((m) => m.url === "a")).toHaveLength(1);
    expect(made.every((m) => m.calls.length === (m.url === "a" ? 1 : 0))).toBe(true); // só o set(0) de a
    expect(made[0].disposed).toBe(false);
    p.dispose();
  });

  it("troca na hora certa, com crossfade, e a que sai é descartada", () => {
    spec.a = { duration: 30 };
    spec.b = { duration: 30 };
    const p = new MusicPlaylist(["a", "b"], ctx);
    p.unlock();
    p.set(0.4, 1);
    tick(20);
    expect(urlsMade()).toEqual(["a", "b"]); // pré-carregou b
    tick(5); // 25 s: antes de 30-3-2-0.3
    expect(made[0].disposed).toBe(false);
    tick(3);
    const a = made[0];
    expect(a.calls.at(-1)).toEqual([0, 2, { rewind: true }]);
    expect(made[1].calls.at(-1)).toEqual([0.4, 2]);
    tick(3);
    expect(a.disposed).toBe(true);
    p.dispose();
  });

  it("pré-carregada que falhou é pulada antes da troca", () => {
    spec.a = { duration: 30 };
    spec.b = { duration: 30, failed: true };
    spec.c = { duration: 30 };
    const p = new MusicPlaylist(["a", "b", "c"], ctx);
    p.unlock();
    p.set(0.4, 1);
    tick(31);
    expect(urlsMade()).toContain("c");
    const c = made.find((m) => m.url === "c")!;
    expect(c.calls.at(-1)).toEqual([0.4, 2]);
    p.dispose();
  });

  it("faixa atual que falha é pulada; única faixa não troca", () => {
    spec.a = { duration: 30, failed: true };
    spec.b = { duration: 30 };
    const p = new MusicPlaylist(["a", "b"], ctx);
    p.unlock();
    p.set(0.4, 1);
    tick(1);
    expect(urlsMade()).toEqual(["a", "b"]);
    p.dispose();
    made.length = 0;
    const solo = new MusicPlaylist(["b"], ctx);
    solo.unlock();
    solo.set(0.4, 1);
    tick(100);
    expect(urlsMade()).toEqual(["b"]);
    solo.dispose();
  });
});
