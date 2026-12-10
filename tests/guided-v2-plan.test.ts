import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { actReadiness, buildGuidedPlan, GUIDED_TIMING, planMediaPaths, seededRandom, type CatalogAct, type CatalogLine, type GuidedCatalog } from "@/lib/guided/session";
import { DEFAULT_GUIDED_OPTIONS, type GuidedOptions } from "@/lib/guided/options";

// Melhorias do Prazer Guiado (dez/2026): bug do roteiro curto, preenchimento `continuar`, falas em partes com música,
// regra de início da música e falas `pular`.

let seq = 0;
const line = (o: Partial<CatalogLine> & Pick<CatalogLine, "kind">): CatalogLine => {
  seq++;
  return { id: `l${seq}`, actId: null, level: 1, toy: null, text: `fala ${seq}`, audioPath: `linhas/l${seq}.mp3`, audioSeconds: 4, position: seq, ...o };
};
const act = (o: Partial<CatalogAct> & Pick<CatalogAct, "id" | "phase" | "category">): CatalogAct => ({
  slug: o.id, name: `Passo ${o.id}`, furniture: [], tags: [], toys: [], requiredToy: null, minSeconds: 45, maxSeconds: 90, imagePath: `atos/${o.id}.webp`, position: 0, ...o,
});
const opts = (o: Partial<GuidedOptions> = {}): GuidedOptions => ({ ...DEFAULT_GUIDED_OPTIONS, furniture: [], ...o });

// Seed da migration: 6 passos de aquecimento (45–90 s) e atos de 180–300 s.
const seedWarmups = [...readFileSync("supabase/migrations/20261225000000_guided_pleasure.sql", "utf8").matchAll(/'6d000000-0000-4000-8000-0000000001(\d\d)', '([a-z0-9-]+)', '([^']+)', 'aquecimento'/g)].map((m) => ({ id: `w${m[1]}`, name: m[3] }));

function seedLike(o: { warmupsReady: number; withImages?: boolean; actsReady?: number; pool?: boolean; fillers?: number }): GuidedCatalog {
  seq = 0;
  const acts: CatalogAct[] = seedWarmups.map((w, i) => act({ id: w.id, name: w.name, phase: "aquecimento", category: "aquecimento", position: (i + 1) * 10, imagePath: o.withImages === false ? null : `atos/${w.id}.webp` }));
  const lines: CatalogLine[] = [];
  if (o.pool !== false) lines.push(line({ kind: "intro" }), line({ kind: "transicao" }));
  seedWarmups.slice(0, o.warmupsReady).forEach((w) => lines.push(line({ kind: "instrucao", actId: w.id, audioSeconds: 15 })));
  for (let i = 0; i < (o.actsReady ?? 0); i++) {
    const a = act({ id: `a${i}`, phase: "ato", category: i % 2 ? "posicao" : "oral", minSeconds: 180, maxSeconds: 300 });
    acts.push(a);
    lines.push(line({ kind: "instrucao", actId: a.id, audioSeconds: 14 }), line({ kind: "incentivo", actId: a.id }), line({ kind: "incentivo", actId: a.id }));
  }
  for (let i = 0; i < (o.fillers ?? 0); i++) lines.push(line({ kind: "continuar", audioSeconds: 2 + (i % 3) }));
  return { acts, lines, music: [{ id: "m1", title: "Soul", audioPath: "musicas/m1.m4a" }] };
}

describe("bug do roteiro curto (intro + 1 aquecimento e acabou)", () => {
  it("reproduz: só o 1º passo pronto e nenhum ato elegível = ~100 s de 15 min, sem aviso", () => {
    const c = seedLike({ warmupsReady: 1 });
    const plan = buildGuidedPlan(c, opts({ minutes: 15 }), seededRandom(1));
    expect(plan.segments.map((s) => s.kind)).toEqual(["intro", "aquecimento"]); // sem ato final pronto, termina sem final
    expect(plan.totalSeconds).toBeLessThan(plan.targetSeconds * 0.2);
    // A causa agora aparece no plano: 5 passos sem instrução com áudio ficaram de fora.
    expect(plan.skipped.warmups).toHaveLength(5);
    expect(plan.skipped.warmups.every((s) => s.reason === "no_instruction")).toBe(true);
  });

  it("passo sem imagem ou sem fala fica de fora, os outros seguem, e o relatório diz quantos", () => {
    const c = seedLike({ warmupsReady: 6, actsReady: 3 });
    c.acts.find((a) => a.id === "w03")!.imagePath = null;
    c.lines = c.lines.filter((l) => l.actId !== "w04"); // sem falas
    const plan = buildGuidedPlan(c, opts({ minutes: 30 }), seededRandom(2));
    const warm = plan.segments.filter((s) => s.kind === "aquecimento").map((s) => s.actId);
    expect(warm).toEqual(["w01", "w02", "w05", "w06"]);
    expect(plan.skipped.warmups.map((s) => [s.actId, s.reason])).toEqual([["w03", "no_image"], ["w04", "no_instruction"]]);
    expect(plan.segments.some((s) => s.kind === "ato")).toBe(true);
  });

  it("ato sem incentivo próprio entra quando há preenchimento `continuar`; sem ele, fica de fora (no_incentive)", () => {
    const base = seedLike({ warmupsReady: 2, actsReady: 2 });
    base.lines = base.lines.filter((l) => l.kind !== "incentivo");
    const without = buildGuidedPlan(base, opts({ minutes: 30 }), seededRandom(3));
    expect(without.segments.some((s) => s.kind === "ato")).toBe(false);
    expect(without.skipped.acts.map((s) => s.reason)).toEqual(["no_incentive", "no_incentive"]);
    const withFill = seedLike({ warmupsReady: 2, actsReady: 2, fillers: 6 });
    withFill.lines = withFill.lines.filter((l) => l.kind !== "incentivo");
    const plan = buildGuidedPlan(withFill, opts({ minutes: 30 }), seededRandom(3));
    expect(plan.segments.filter((s) => s.kind === "ato")).toHaveLength(2);
    expect(plan.skipped.acts).toHaveLength(0);
    expect(actReadiness(act({ id: "a0", phase: "ato", category: "oral" }), withFill.lines, 1).ready).toBe(true);
    expect(actReadiness(act({ id: "a0", phase: "ato", category: "oral" }), base.lines, 1).ready).toBe(false);
  });

  it("o catálogo completo enche a duração pedida", () => {
    const c = seedLike({ warmupsReady: 6, actsReady: 10, fillers: 12 });
    for (const minutes of [15, 30, 45] as const) {
      const plan = buildGuidedPlan(c, opts({ minutes }), seededRandom(minutes));
      expect(plan.totalSeconds).toBeGreaterThan(plan.targetSeconds * 0.85);
      expect(plan.skipped).toEqual({ warmups: [], acts: [] });
    }
  });
});

describe("preenchimento com falas `continuar`", () => {
  const c = seedLike({ warmupsReady: 6, actsReady: 6, fillers: 12 });
  const fillerIds = new Set(c.lines.filter((l) => l.kind === "continuar").map((l) => l.id));

  it("cues espaçados 10–22 s, cobrindo o segmento até o fim, e o segmento nunca acaba antes da última fala + folga", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const plan = buildGuidedPlan(c, opts({ minutes: 30 }), seededRandom(seed));
      for (const seg of plan.segments.filter((s) => s.kind === "aquecimento" || s.kind === "ato")) {
        const cues = seg.cues.filter((q) => q.kind !== "transicao");
        for (let i = 1; i < cues.length; i++) {
          const gap = cues[i].at - cues[i - 1].at;
          const silenceAfter = cues[i].at - (cues[i - 1].at + cues[i - 1].seconds);
          // 10–22 s entre inícios, ou o mínimo de silêncio depois de uma fala longa
          expect(gap >= GUIDED_TIMING.fillGapMin || silenceAfter >= GUIDED_TIMING.afterLine - 0.01).toBe(true);
          expect(gap <= Math.max(GUIDED_TIMING.fillGapMax, cues[i - 1].seconds + GUIDED_TIMING.afterLine) + 0.01).toBe(true);
        }
        const last = cues.at(-1)!;
        expect(seg.seconds).toBeGreaterThanOrEqual(Math.ceil(last.at + last.seconds + GUIDED_TIMING.tailQuiet));
        // cobre até perto do fim: o silêncio final cabe numa folga + um intervalo
        expect(seg.seconds - (last.at + last.seconds)).toBeLessThanOrEqual(GUIDED_TIMING.tailQuiet + GUIDED_TIMING.fillGapMax + 8);
      }
    }
  });

  it("nunca repete a fala anterior nem uma das últimas (continuar ao longo de toda a sessão)", () => {
    for (let seed = 1; seed <= 40; seed++) {
      const plan = buildGuidedPlan(c, opts({ minutes: 45 }), seededRandom(seed));
      const fills: string[] = [];
      for (const seg of plan.segments) for (const q of seg.cues) if (fillerIds.has(q.lineId)) fills.push(q.lineId);
      expect(fills.length).toBeGreaterThan(5);
      for (let i = 1; i < fills.length; i++) expect(fills[i]).not.toBe(fills[i - 1]);
      // nunca uma das 3 últimas (a janela é de 5)
      for (let i = 4; i < fills.length; i++) expect(fills.slice(i - 3, i), `seed ${seed}: ${fills.join(' ')}`).not.toContain(fills[i]);
    }
  });

  it("mistura incentivos do ato e `continuar`; sem `continuar` mantém só incentivos a cada 35–60 s", () => {
    const plan = buildGuidedPlan(c, opts({ minutes: 45 }), seededRandom(5));
    const act = plan.segments.find((s) => s.kind === "ato")!;
    expect(act.cues.some((q) => q.kind === "continuar")).toBe(true);
    expect(act.cues.some((q) => q.kind === "incentivo")).toBe(true);
    const legacy = seedLike({ warmupsReady: 2, actsReady: 3 });
    const old = buildGuidedPlan(legacy, opts({ minutes: 30 }), seededRandom(5));
    for (const seg of old.segments.filter((s) => s.kind === "ato")) {
      expect(seg.cues.every((q) => q.kind !== "continuar")).toBe(true);
      const cues = seg.cues.filter((q) => q.kind !== "transicao");
      for (let i = 1; i < cues.length; i++) expect(cues[i].at - cues[i - 1].at).toBeGreaterThanOrEqual(GUIDED_TIMING.cueGapMin);
    }
  });

  it("fala longa de instrução nunca estoura o segmento", () => {
    const long = seedLike({ warmupsReady: 1 });
    long.lines.find((l) => l.kind === "instrucao")!.audioSeconds = 70;
    const plan = buildGuidedPlan(long, opts(), seededRandom(1));
    const seg = plan.segments.find((s) => s.kind === "aquecimento")!;
    expect(seg.seconds).toBeGreaterThanOrEqual(70 + GUIDED_TIMING.tailQuiet);
  });
});

describe("falas em partes e música", () => {
  const parts = (n: number) => Array.from({ length: n }, (_, i) => ({ path: `linhas/p${i}.mp3`, seconds: 3, music: (i === 1 ? "play" : null) as "play" | null, text: `parte ${i}` }));

  it("um cue por parte, em sequência (+0,3 s), e o cue depois da marca leva a ação", () => {
    seq = 0;
    const intro = line({ kind: "intro", audioPath: "linhas/p0.mp3", audioSeconds: 6, audioParts: parts(2), text: "Vou colocar uma música [playmusic] Pronto!" });
    const c: GuidedCatalog = { acts: [], lines: [intro], music: [] };
    const plan = buildGuidedPlan(c, opts(), seededRandom(1));
    const cues = plan.segments[0].cues;
    expect(cues.map((q) => [q.at, q.audioPath, q.music, q.text])).toEqual([
      [0, "linhas/p0.mp3", null, "parte 0"],
      [3.3, "linhas/p1.mp3", "play", "parte 1"],
    ]);
    expect(plan.segments[0].seconds).toBe(Math.ceil(3 + 0.3 + 3 + GUIDED_TIMING.introPad));
    expect(planMediaPaths(plan)).toEqual(expect.arrayContaining(["linhas/p0.mp3", "linhas/p1.mp3"]));
  });

  it("tag no começo: ação no primeiro cue; tag no fim: cue extra sem áudio e sem segundos", () => {
    seq = 0;
    const start = line({ kind: "intro", audioPath: "linhas/a.mp3", audioSeconds: 3, audioParts: [{ path: "linhas/a.mp3", seconds: 3, music: "play", text: "Pronto" }], text: "[playmusic] Pronto" });
    expect(buildGuidedPlan({ acts: [], lines: [start], music: [] }, opts(), seededRandom(1)).segments[0].cues.map((q) => q.music)).toEqual(["play"]);
    const end = line({
      kind: "intro",
      audioPath: "linhas/a.mp3",
      audioSeconds: 3,
      audioParts: [{ path: "linhas/a.mp3", seconds: 3, music: null, text: "Até já" }, { path: null, seconds: 0, music: "pause", text: "" }],
      text: "Até já [pausemusic]",
    });
    const cues = buildGuidedPlan({ acts: [], lines: [end], music: [] }, opts(), seededRandom(1)).segments[0].cues;
    expect(cues).toHaveLength(2);
    expect(cues[1]).toMatchObject({ audioPath: null, seconds: 0, music: "pause", text: "" });
    expect(cues[1].at).toBeCloseTo(3.3);
  });

  it("sessão grátis: a intro mantém `music` nos cues e nenhuma faixa nem `pular`", () => {
    seq = 0;
    const intro = line({ kind: "intro", audioParts: parts(2), audioSeconds: 6 });
    const skip = line({ kind: "pular" });
    const c: GuidedCatalog = { acts: [], lines: [intro, skip], music: [{ id: "m", title: "t", audioPath: "m.m4a" }] };
    const plan = buildGuidedPlan(c, opts(), seededRandom(1), { introOnly: true });
    expect(plan.music).toBeNull();
    expect(plan.skipLines).toEqual([]);
    expect(plan.segments[0].cues[1].music).toBe("play");
  });
});

describe("regra da música", () => {
  const firstBodyCue = (c: GuidedCatalog, o = opts()) => {
    const plan = buildGuidedPlan(c, o, seededRandom(1));
    const body = plan.segments.find((s) => s.kind === "aquecimento")!;
    return { plan, cue: body.cues[0] };
  };
  it("sem [playmusic] em nenhuma fala até o 1º aquecimento, o plano põe `play` no 1º cue do 1º aquecimento", () => {
    const { plan, cue } = firstBodyCue(seedLike({ warmupsReady: 3 }));
    expect(cue.music).toBe("play");
    const all = plan.segments.flatMap((s) => s.cues).filter((q) => q.music === "play");
    expect(all).toHaveLength(1);
  });
  it("com [playmusic] na introdução, não insere outro", () => {
    const c = seedLike({ warmupsReady: 3 });
    const intro = c.lines.find((l) => l.kind === "intro")!;
    intro.audioParts = [{ path: intro.audioPath, seconds: 2, music: null, text: "a" }, { path: "linhas/x.mp3", seconds: 2, music: "play", text: "b" }];
    const { cue } = firstBodyCue(c);
    expect(cue.music).toBeNull();
  });
  it("um `pause` antes de qualquer `play` não conta: o play entra no 1º cue do aquecimento", () => {
    const c = seedLike({ warmupsReady: 3 });
    const intro = c.lines.find((l) => l.kind === "intro")!;
    intro.audioParts = [{ path: intro.audioPath, seconds: 2, music: "pause", text: "a" }];
    const { plan, cue } = firstBodyCue(c);
    expect(cue.music).toBe("play");
    expect(plan.segments.flatMap((s) => s.cues).filter((q) => q.music === "play")).toHaveLength(1);
  });
  it("se o 1º cue do aquecimento já tinha `pause`, vira `play` e o pause segue num cue extra depois dele", () => {
    const c = seedLike({ warmupsReady: 3 });
    const first = c.lines.find((l) => l.kind === "instrucao" && l.actId === "w01")!;
    first.audioParts = [{ path: first.audioPath, seconds: 3, music: "pause", text: "a" }];
    const { plan } = firstBodyCue(c);
    const cues = plan.segments.find((s) => s.kind === "aquecimento")!.cues;
    expect(cues[0].music).toBe("play");
    expect(cues[1]).toMatchObject({ music: "pause", audioPath: null, seconds: 0, text: "" });
    expect(cues[1].at).toBeGreaterThan(cues[0].at);
  });
  it("sem faixa de música (nenhuma pronta ou escolha 'none') não insere nada", () => {
    const c = seedLike({ warmupsReady: 3 });
    expect(firstBodyCue(c, opts({ music: "none" })).cue.music).toBeNull();
  });
  it("sem aquecimento, vale o 1º ato", () => {
    const c = seedLike({ warmupsReady: 0, actsReady: 2 });
    const plan = buildGuidedPlan(c, opts({ minutes: 15 }), seededRandom(1));
    const firstAct = plan.segments.find((s) => s.kind === "ato")!;
    expect(firstAct.cues[0].music).toBe("play");
  });
});

describe("falas `pular`", () => {
  it("todas as `pular` do nível com áudio vão em skipLines; de outro nível ou sem áudio, não", () => {
    const c = seedLike({ warmupsReady: 2 });
    c.lines = [...c.lines, line({ kind: "pular", text: "Ok, vamos seguir [playmusic] na brincadeira…" }), line({ kind: "pular" }), line({ kind: "pular", level: 2 }), line({ kind: "pular", audioPath: null, audioSeconds: null })];
    const plan = buildGuidedPlan(c, opts({ level: 1 }), seededRandom(1));
    expect(plan.skipLines).toHaveLength(2);
    expect(plan.skipLines[0].text).toBe("Ok, vamos seguir na brincadeira…");
    expect(plan.skipLines.every((s) => s.audioPath && s.seconds > 0)).toBe(true);
    expect(planMediaPaths(plan)).toContain(plan.skipLines[0].audioPath);
    // `pular` nunca entra como cue da sessão.
    expect(plan.segments.flatMap((s) => s.cues).some((q) => q.kind === "pular")).toBe(false);
  });
});
