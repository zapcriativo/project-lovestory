import { describe, expect, it } from "vitest";
import { cleanCaption, GuidedTimeline, shortSessionNotice, HOLD_MAX_SECONDS, LATE_CUE_SECONDS, pickSkipLine, type MusicAction, type TimelineCue, type TimelineSegment } from "@/components/guided-timeline";

type Cue = TimelineCue & { id: string; seconds: number };
const cue = (id: string, at: number, seconds = 5, music: MusicAction | null = null, audio = true): Cue => ({ id, at, seconds, audioUrl: audio ? `https://x/${id}.mp3` : null, music });
const seg = (seconds: number, cues: Cue[]): TimelineSegment<Cue> => ({ seconds, cues });

type Log = { t: number; id: string; segment: number };

/** Simula o player: batida de 0,2 s; a voz fica ocupada pela duração do áudio da fala. */
function run(tl: GuidedTimeline<Cue>, { limit = 5000, onTick }: { limit?: number; onTick?: (t: number, i: number) => void } = {}) {
  const dt = 0.2;
  let wall = 0;
  let busyUntil = 0;
  const played: Log[] = [];
  const music: { wall: number; action: MusicAction }[] = [];
  const segmentsSeen: number[] = [];
  let finished = false;
  for (let i = 0; i < limit && !finished; i++) {
    wall += dt;
    onTick?.(wall, i);
    const r = tl.tick(dt, wall < busyUntil);
    if (r.music) music.push({ wall, action: r.music });
    if (r.play) {
      played.push({ t: r.elapsed, id: r.play.cue.id, segment: r.play.segment });
      busyUntil = wall + r.play.cue.seconds;
    }
    const si = tl.segmentIndexAt(r.elapsed);
    if (segmentsSeen.at(-1) !== si) segmentsSeen.push(si);
    finished = r.finished;
  }
  return { played, music, segmentsSeen, finished, wall };
}

// Plano de vários segmentos: introdução, 2 aquecimentos, 1 ato e final.
const plan = () => [
  seg(10, [cue("intro", 0, 6)]),
  seg(40, [cue("w1-i", 0, 6), cue("w1-c", 20, 4)]),
  seg(40, [cue("w2-i", 0, 6), cue("w2-c", 20, 4)]),
  seg(90, [cue("a-t", 0, 5), cue("a-i", 6, 6), cue("a-c", 40, 5)]),
  seg(25, [cue("final", 0, 8)]),
];

describe("linha do tempo: vários segmentos", () => {
  it("percorre todos os segmentos em ordem e só termina no total", () => {
    const tl = new GuidedTimeline(plan());
    expect(tl.total).toBe(205);
    expect(tl.starts).toEqual([0, 10, 50, 90, 180]);
    const r = run(tl);
    expect(r.finished).toBe(true);
    expect(r.segmentsSeen).toEqual([0, 1, 2, 3, 4]);
    expect(tl.elapsed).toBe(205);
    // Tempo de relógio ≈ total (sem esperas desnecessárias: nenhuma fala passa de 6 s).
    expect(r.wall).toBeGreaterThan(204);
    expect(r.wall).toBeLessThan(215);
  });

  it("toca todas as falas, na ordem e dentro do segmento certo", () => {
    const tl = new GuidedTimeline(plan());
    const { played } = run(tl);
    expect(played.map((p) => p.id)).toEqual(["intro", "w1-i", "w1-c", "w2-i", "w2-c", "a-t", "a-i", "a-c", "final"]);
    expect(played.map((p) => p.segment)).toEqual([0, 1, 1, 2, 2, 3, 3, 3, 4]);
  });

  it("não termina quando o segmento seguinte não tem falas nem áudio", () => {
    const tl = new GuidedTimeline([seg(10, [cue("intro", 0, 4)]), seg(30, []), seg(30, [cue("x", 0, 3)])]);
    const r = run(tl);
    expect(r.segmentsSeen).toEqual([0, 1, 2]);
    expect(r.played.map((p) => p.id)).toEqual(["intro", "x"]);
    expect(tl.elapsed).toBe(70);
  });

  it("o fim do áudio da fala não adianta nem encerra o segmento (só o tempo)", () => {
    const tl = new GuidedTimeline([seg(30, [cue("a", 0, 2)]), seg(30, [cue("b", 0, 2)])]);
    let wall = 0;
    // Voz sempre livre: o relógio não pula sozinho para o segmento seguinte antes dos 30 s.
    for (let i = 0; i < 100; i++) {
      wall += 0.2;
      tl.tick(0.2, false);
    }
    expect(wall).toBeCloseTo(20, 5);
    expect(tl.segmentIndexAt(tl.elapsed)).toBe(0);
  });

  it("aba em segundo plano (dt grande) anda no máximo 1 s por batida", () => {
    const tl = new GuidedTimeline([seg(60, [cue("a", 0, 2)])]);
    const r = tl.tick(30, false);
    expect(r.elapsed).toBe(1);
  });

  it("sem segmentos: já termina", () => {
    expect(new GuidedTimeline<Cue>([]).tick(0.2, false).finished).toBe(true);
  });
});

describe("linha do tempo: fala em andamento e fila", () => {
  it("segura o relógio na divisa até a fala em curso acabar (não corta a fala)", () => {
    // Fala de 12 s começando em 25 s num segmento de 30 s: termina em 37 s, já no segmento seguinte.
    const tl = new GuidedTimeline([seg(30, [cue("longa", 25, 12)]), seg(30, [cue("prox", 0, 3)])]);
    const r = run(tl);
    expect(r.played.map((p) => p.id)).toEqual(["longa", "prox"]);
    const prox = r.played[1];
    // A fala seguinte só começa depois que a longa acabou (wall ≥ 25 + 12), e com o relógio já no segmento 2.
    expect(prox.segment).toBe(1);
    expect(r.wall).toBeGreaterThan(60 + 7 - 1); // 60 s de roteiro + ~7 s esperados na divisa
  });

  it("a fala de segmento novo não atropela a que ainda fecha o anterior", () => {
    const tl = new GuidedTimeline([seg(10, [cue("a", 6, 8)]), seg(10, [cue("b", 0, 3)])]);
    let wall = 0;
    let busyUntil = 0;
    const order: string[] = [];
    let overlap = false;
    for (let i = 0; i < 400; i++) {
      wall += 0.2;
      const busy = wall < busyUntil;
      const r = tl.tick(0.2, busy);
      if (r.play) {
        if (busy) overlap = true;
        order.push(r.play.cue.id);
        busyUntil = wall + r.play.cue.seconds;
      }
      if (r.finished) break;
    }
    expect(overlap).toBe(false);
    expect(order).toEqual(["a", "b"]);
  });

  it("enfileira falas próximas e toca a seguinte assim que a voz livra", () => {
    const tl = new GuidedTimeline([seg(60, [cue("a", 10, 5), cue("b", 12, 3)])]);
    const r = run(tl);
    expect(r.played.map((p) => p.id)).toEqual(["a", "b"]);
    // b estava marcada para 12 s mas só toca depois de a (10 + 5 = 15 s).
    expect(r.played[1].t).toBeGreaterThanOrEqual(15);
    expect(r.played[1].t).toBeLessThan(15.6);
  });

  it("descarta fala atrasada mais que o limite", () => {
    const tl = new GuidedTimeline([seg(120, [cue("a", 10, 20), cue("b", 12, 3), cue("c", 40, 3)])]);
    const r = run(tl);
    // a ocupa de 10 a 30 s; b (12 s) passaria de 4 s de atraso → descartada; c toca normalmente.
    expect(r.played.map((p) => p.id)).toEqual(["a", "c"]);
    expect(LATE_CUE_SECONDS).toBe(4);
  });

  it("áudio travado não prende a sessão para sempre", () => {
    const tl = new GuidedTimeline([seg(10, [cue("a", 0, 2)]), seg(10, [cue("b", 0, 2)])]);
    let held = 0;
    for (let i = 0; i < 1000; i++) {
      tl.tick(0.2, true); // voz "ocupada" sem fim
      held = i * 0.2;
      if (tl.segmentIndexAt(tl.elapsed) === 1) break;
    }
    expect(tl.segmentIndexAt(tl.elapsed)).toBe(1);
    expect(held).toBeLessThan(10 + HOLD_MAX_SECONDS + 2);
  });
});

describe("linha do tempo: música por cue", () => {
  it("cue só com ação de música executa no instante e não toca áudio", () => {
    const tl = new GuidedTimeline([seg(30, [cue("m", 5, 0, "play", false), cue("f", 12, 3), cue("p", 20, 0, "pause", false)])]);
    const r = run(tl);
    expect(r.played.map((p) => p.id)).toEqual(["f"]);
    expect(r.music.map((m) => m.action)).toEqual(["play", "pause"]);
    expect(r.music[0].wall).toBeCloseTo(5, 0);
    expect(r.music[1].wall).toBeCloseTo(20, 0);
  });

  it("cue com áudio e música executa a ação quando o áudio começa", () => {
    const tl = new GuidedTimeline([seg(30, [cue("a", 3, 6), cue("b", 5, 3, "play")])]);
    const r = run(tl);
    // b entra na fila e começa só quando a acaba (9 s): é nesse instante que a música liga.
    expect(r.played.map((p) => p.id)).toEqual(["a", "b"]);
    expect(r.music).toHaveLength(1);
    expect(r.music[0].wall).toBeGreaterThanOrEqual(9);
    expect(r.music[0].wall).toBeLessThan(9.6);
  });

  it("fala descartada por atraso ainda aplica a ação de música", () => {
    const tl = new GuidedTimeline([seg(120, [cue("a", 10, 30), cue("b", 12, 3, "play")])]);
    const r = run(tl);
    expect(r.played.map((p) => p.id)).toEqual(["a"]);
    expect(r.music.map((m) => m.action)).toEqual(["play"]);
  });

  it("antes do primeiro play a música fica parada; roteiro sem marcas toca desde o começo", () => {
    const withTags = new GuidedTimeline([seg(10, [cue("i", 0, 3)]), seg(30, [cue("w", 0, 3, "play")])]);
    expect(withTags.hasMusicTags).toBe(true);
    expect(withTags.initialMusic()).toBeNull();
    const legacy = new GuidedTimeline(plan());
    expect(legacy.hasMusicTags).toBe(false);
    expect(legacy.initialMusic()).toBe("play");
  });

  it("pular um segmento aplica a última ação de música dos cues pulados", () => {
    const tl = new GuidedTimeline([
      seg(40, [cue("i", 0, 3), cue("m1", 10, 0, "play", false), cue("m2", 20, 0, "pause", false), cue("m3", 30, 0, "play", false)]),
      seg(40, [cue("x", 0, 3)]),
    ]);
    tl.tick(0.2, false); // só o início
    expect(tl.skipTo(1)).toBe("play");
    expect(tl.elapsed).toBe(40);
    // As falas puladas não tocam depois.
    const r = tl.tick(0.2, false);
    expect(r.play?.cue.id).toBe("x");
  });

  it("pular não repete ação de música que já tinha disparado", () => {
    const tl = new GuidedTimeline([seg(40, [cue("m1", 5, 0, "play", false), cue("m2", 30, 0, "pause", false)]), seg(40, [])]);
    for (let i = 0; i < 60; i++) tl.tick(0.2, false); // passa dos 5 s (play já disparou)
    expect(tl.skipTo(1)).toBe("pause");
  });

  it("pular sem ações pendentes devolve null; pular o último vai ao fim", () => {
    const tl = new GuidedTimeline([seg(10, [cue("a", 0, 2)]), seg(10, [cue("b", 0, 2)])]);
    expect(tl.skipTo(1)).toBeNull();
    expect(tl.elapsed).toBe(10);
    tl.skipTo(2);
    expect(tl.elapsed).toBe(20);
    expect(tl.tick(0.2, false).finished).toBe(true);
  });

  it("pular leva a ação de música de uma fala que estava na fila", () => {
    const tl = new GuidedTimeline([seg(60, [cue("a", 1, 30), cue("b", 3, 3, "pause")]), seg(30, [])]);
    for (let i = 0; i < 30; i++) {
      tl.tick(0.2, i > 5); // a toca (voz ocupada), b fica na fila
    }
    expect(tl.pending).toBe(1);
    expect(tl.skipTo(1)).toBe("pause");
    expect(tl.pending).toBe(0);
  });
});

describe("falas de pular e legenda", () => {
  const lines = [{ lineId: "a" }, { lineId: "b" }, { lineId: "c" }];
  it("sorteia sem repetir a última", () => {
    for (let i = 0; i < 50; i++) expect(pickSkipLine(lines, "b", () => i / 50)?.lineId).not.toBe("b");
  });
  it("com uma só fala, repete; sem falas, null", () => {
    expect(pickSkipLine([{ lineId: "z" }], "z")?.lineId).toBe("z");
    expect(pickSkipLine([], null)).toBeNull();
  });
  it("legenda sem as marcas conhecidas", () => {
    expect(cleanCaption("Vem cá… [breath] devagar [moan_loud] assim. [pause] [playmusic] Isso.[pausemusic]")).toBe("Vem cá… devagar assim. Isso.");
    expect(cleanCaption("[moan_whisper] hum [sigh] [moan]")).toBe("hum");
    expect(cleanCaption("[PLAYMUSIC] oi")).toBe("oi");
  });
});

describe("aviso de sessão curta", () => {
  const base = { locked: false, totalSeconds: 300, targetSeconds: 900 };
  it("mostra quantos passos e atos ficaram de fora", () => {
    expect(shortSessionNotice({ ...base, skipped: { warmups: 1, acts: 3, short: true } })).toBe(
      "Esta sessão ficou mais curta que os 15 min pedidos. 1 passo e 3 atos ficaram de fora por falta de imagem ou fala pronta.",
    );
    expect(shortSessionNotice({ ...base, skipped: { warmups: 0, acts: 1, short: true } })).toContain("1 ato ficou de fora");
  });
  it("sem contagem, cai na regra dos 70% e não expõe detalhe técnico", () => {
    expect(shortSessionNotice({ ...base, skipped: { warmups: 0, acts: 0, short: false } })).toContain("pouco conteúdo pronto");
    expect(shortSessionNotice({ ...base })).toContain("15 min");
  });
  it("sem aviso quando a sessão está perto do pedido, ou na conta grátis", () => {
    expect(shortSessionNotice({ ...base, totalSeconds: 880, skipped: { warmups: 0, acts: 0, short: false } })).toBeNull();
    expect(shortSessionNotice({ ...base, locked: true, skipped: { warmups: 0, acts: 0, short: true } })).toBeNull();
  });
});
