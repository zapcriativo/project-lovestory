import { describe, expect, it } from "vitest";
import { shouldAdvance, shouldPreload, TrackQueue } from "@/components/music-queue";
import { buildGuidedPlan, MAX_MUSIC_TRACKS, pickMusicTracks, planMediaPaths, seededRandom } from "@/lib/guided/session";
import { DEFAULT_GUIDED_OPTIONS } from "@/lib/guided/options";

describe("TrackQueue", () => {
  it("avança em sequência e volta à primeira no fim", () => {
    const q = new TrackQueue(["a", "b", "c"]);
    expect(q.current).toBe("a");
    expect(q.peek()).toBe("b");
    q.advance();
    q.advance();
    expect(q.current).toBe("c");
    expect(q.advance()).toBe(true);
    expect(q.current).toBe("a");
  });
  it("uma faixa só: não troca (loop)", () => {
    const q = new TrackQueue(["a"]);
    expect(q.peek()).toBeNull();
    expect(q.advance()).toBe(false);
    expect(q.current).toBe("a");
  });
  it("pula faixa com erro; sem nenhuma tocável, current é null", () => {
    const q = new TrackQueue(["a", "b", "c"]);
    expect(q.fail()).toBe(true); // a falhou -> b
    expect(q.current).toBe("b");
    q.advance(); // c
    q.advance(); // volta, pulando a
    expect(q.current).toBe("b");
    q.fail(); // b falhou -> c
    expect(q.current).toBe("c");
    expect(q.fail()).toBe(false);
    expect(q.current).toBeNull();
  });
  it("lista vazia", () => {
    expect(new TrackQueue<string>([]).current).toBeNull();
  });
  it("quando avançar e quando pré-carregar", () => {
    expect(shouldAdvance(10, null)).toBe(false);
    expect(shouldAdvance(100, 120)).toBe(false);
    expect(shouldAdvance(117.8, 120)).toBe(true);
    expect(shouldPreload(99, 120)).toBe(false);
    expect(shouldPreload(100, 120)).toBe(true);
  });
});

const m = (id: string, audioPath: string | null = `m/${id}.m4a`) => ({ id, title: id, audioPath });
const many = [m("a"), m("b"), m("c"), m("d", null), m("e")];

describe("lista de músicas da sessão", () => {
  it("aleatória: todas as prontas embaralhadas, determinístico por semente", () => {
    const one = pickMusicTracks(many, "random", seededRandom(5)).map((t) => t.id);
    const two = pickMusicTracks(many, "random", seededRandom(5)).map((t) => t.id);
    expect(one).toEqual(two);
    expect([...one].sort()).toEqual(["a", "b", "c", "e"]);
    const orders = new Set(Array.from({ length: 30 }, (_, i) => pickMusicTracks(many, "random", seededRandom(i)).map((t) => t.id).join()));
    expect(orders.size).toBeGreaterThan(3);
  });
  it("específica: só ela; indisponível cai na aleatória; none/sem áudio: vazio", () => {
    expect(pickMusicTracks(many, "b", seededRandom(1)).map((t) => t.id)).toEqual(["b"]);
    expect(pickMusicTracks(many, "d", seededRandom(1))).toHaveLength(4);
    expect(pickMusicTracks(many, "none", seededRandom(1))).toEqual([]);
    expect(pickMusicTracks([m("x", null)], "random", seededRandom(1))).toEqual([]);
  });
  it("uma só publicada: lista de 1", () => {
    expect(pickMusicTracks([m("a")], "random", seededRandom(1)).map((t) => t.id)).toEqual(["a"]);
  });
  it("limita a 8 faixas e consome um único sorteio", () => {
    const lots = Array.from({ length: 20 }, (_, i) => m(`t${i}`));
    expect(pickMusicTracks(lots, "random", seededRandom(2))).toHaveLength(MAX_MUSIC_TRACKS);
    let calls = 0;
    pickMusicTracks(lots, "random", () => (calls++, 0.3));
    expect(calls).toBe(1);
  });
  it("plano: music = 1ª faixa; assina todas; sem acesso (introOnly) não assina nenhuma", () => {
    const cat = { acts: [], lines: [], music: many };
    const opts = { ...DEFAULT_GUIDED_OPTIONS, music: "random" as const };
    const plan = buildGuidedPlan(cat, opts, seededRandom(3));
    expect(plan.music?.id).toBe(plan.musicTracks[0].id);
    expect(plan.musicTracks).toHaveLength(4);
    expect(planMediaPaths(plan).filter((p) => p.startsWith("m/"))).toHaveLength(4);
    const locked = buildGuidedPlan(cat, opts, seededRandom(3), { introOnly: true });
    expect(locked.musicTracks).toEqual([]);
    expect(locked.music).toBeNull();
    expect(planMediaPaths(locked).filter((p) => p.startsWith("m/"))).toHaveLength(0);
    expect(buildGuidedPlan(cat, { ...opts, music: "none" }, seededRandom(3)).musicTracks).toEqual([]);
  });
});
