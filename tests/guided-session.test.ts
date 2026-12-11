import { describe, expect, it } from "vitest";
import { actFits, buildGuidedPlan, GUIDED_TIMING, linePicker, planMediaPaths, seededRandom, type CatalogAct, type CatalogLine, type GuidedCatalog } from "@/lib/guided/session";
import { DEFAULT_GUIDED_OPTIONS, type GuidedOptions } from "@/lib/guided/options";

// Catálogo de teste: 2 passos de aquecimento, 6 atos (oral, posições, anal, um que exige brinquedo) e o banco geral.
let seq = 0;
const line = (o: Partial<CatalogLine> & Pick<CatalogLine, "kind" | "level">): CatalogLine => {
  seq++;
  return { id: `l${seq}`, actId: null, toy: null, text: `fala ${seq}`, audioPath: `linhas/l${seq}.mp3`, audioSeconds: 6, position: seq, ...o };
};
const act = (o: Partial<CatalogAct> & Pick<CatalogAct, "id" | "phase" | "category">): CatalogAct => ({
  slug: o.id,
  name: `Ato ${o.id}`,
  furniture: [],
  tags: [],
  toys: [],
  requiredToy: null,
  minSeconds: 180,
  maxSeconds: 300,
  imagePath: `atos/${o.id}.webp`,
  position: 0,
  ...o,
});

function catalog(): GuidedCatalog {
  seq = 0;
  const acts: CatalogAct[] = [
    act({ id: "beijo", phase: "aquecimento", category: "aquecimento", minSeconds: 45, maxSeconds: 90, position: 10 }),
    act({ id: "roupa", phase: "aquecimento", category: "aquecimento", minSeconds: 45, maxSeconds: 90, position: 20 }),
    act({ id: "oral-cama", phase: "ato", category: "oral", furniture: ["cama"], tags: ["oral_nela"], toys: ["vibrador"] }),
    act({ id: "oral-cadeira", phase: "ato", category: "oral", furniture: ["cadeira"], tags: ["oral_nela"] }),
    act({ id: "papai", phase: "ato", category: "posicao", furniture: ["cama", "sofa"], toys: ["vibrador_casal"] }),
    act({ id: "quatro", phase: "ato", category: "posicao", furniture: ["cama"], tags: ["de_quatro"] }),
    act({ id: "anal", phase: "ato", category: "anal", furniture: ["cama"], tags: ["anal"] }),
    act({ id: "so-com-brinquedo", phase: "ato", category: "posicao", requiredToy: "sugador" }),
    act({ id: "sem-imagem", phase: "ato", category: "posicao", imagePath: null }),
    // Finais: "juntos" não tem restrição (é o fallback); boca e peitos podem ser recusados.
    act({ id: "juntos", phase: "final", category: "final", minSeconds: 60, maxSeconds: 120, position: 310 }),
    act({ id: "boca", phase: "final", category: "final", tags: ["gozar_na_boca"], minSeconds: 60, maxSeconds: 120, position: 320 }),
    act({ id: "peitos", phase: "final", category: "final", tags: ["gozar_nos_peitos"], minSeconds: 60, maxSeconds: 120, position: 330 }),
  ];
  const lines: CatalogLine[] = [];
  for (const level of [1, 2] as const) {
    lines.push(line({ kind: "intro", level }), line({ kind: "intro", level }));
    lines.push(line({ kind: "transicao", level }), line({ kind: "transicao", level }));
    // Fala geral `final` antiga: o plano não a usa mais (o final é um ato).
    lines.push(line({ kind: "final", level, text: "despedida antiga" }));
    lines.push(line({ kind: "brinquedo", level, toy: "vibrador" }), line({ kind: "brinquedo", level, toy: "vibrador_casal" }));
    for (const a of acts) {
      lines.push(line({ kind: "instrucao", level, actId: a.id, audioSeconds: 12 }));
      for (let i = 0; i < 3; i++) lines.push(line({ kind: "incentivo", level, actId: a.id, audioSeconds: 5 }));
    }
  }
  // Fala sem áudio nunca entra.
  lines.push(line({ kind: "intro", level: 1, audioPath: null, audioSeconds: null, text: "sem áudio" }));
  return { acts, lines, music: [{ id: "m1", title: "Soul", audioPath: "musicas/m1.m4a" }, { id: "m2", title: "Sem áudio", audioPath: null }] };
}

const opts = (o: Partial<GuidedOptions> = {}): GuidedOptions => ({ ...DEFAULT_GUIDED_OPTIONS, ...o });
const actsOf = (plan: ReturnType<typeof buildGuidedPlan>) => plan.segments.filter((s) => s.kind === "ato").map((s) => s.actId);
const linesById = (c: GuidedCatalog) => new Map(c.lines.map((l) => [l.id, l]));

describe("buildGuidedPlan", () => {
  it("é determinístico com a mesma semente", () => {
    const c = catalog();
    expect(buildGuidedPlan(c, opts(), seededRandom(7))).toEqual(buildGuidedPlan(c, opts(), seededRandom(7)));
  });

  it("segue a ordem intro → aquecimento (em ordem) → atos → final", () => {
    const plan = buildGuidedPlan(catalog(), opts({ furniture: ["cama"], minutes: 30 }), seededRandom(1));
    const kinds = plan.segments.map((s) => s.kind);
    expect(kinds[0]).toBe("intro");
    expect(kinds.at(-1)).toBe("final");
    expect(plan.segments.filter((s) => s.kind === "aquecimento").map((s) => s.actId)).toEqual(["beijo", "roupa"]);
    const firstAct = kinds.indexOf("ato");
    expect(kinds.slice(1, firstAct).every((k) => k === "aquecimento")).toBe(true);
  });

  it("o final é um ato final, sempre o último, com imagem e instrução; nunca a fala geral `final`", () => {
    const c = catalog();
    const finals = new Set(c.acts.filter((a) => a.phase === "final").map((a) => a.id));
    const seen = new Set<string>();
    for (let seed = 1; seed < 60; seed++) {
      for (const level of [1, 2] as const) {
        const plan = buildGuidedPlan(c, opts({ furniture: ["cama"], minutes: [15, 30, 45][seed % 3] as 15, level, exclude: [] }), seededRandom(seed));
        const last = plan.segments.at(-1)!;
        expect(last.kind).toBe("final");
        expect(plan.segments.filter((s) => s.kind === "final")).toHaveLength(1);
        expect(finals.has(last.actId!)).toBe(true);
        seen.add(last.actId!);
        expect(last.imagePath).toBe(`atos/${last.actId}.webp`);
        const cues = last.cues.filter((q) => q.kind !== "transicao");
        expect(cues[0].kind).toBe("instrucao");
        expect(plan.segments.flatMap((s) => s.cues).some((q) => q.kind === "final")).toBe(false);
        expect(plan.segments.flatMap((s) => s.cues).every((q) => !q.text.includes("despedida antiga"))).toBe(true);
      }
    }
    expect([...seen].sort()).toEqual(["boca", "juntos", "peitos"]); // o sorteio alcança os três
  });

  it("final: respeita as restrições (gozar na boca / nos peitos); sobra o 'juntos'", () => {
    for (let seed = 1; seed < 40; seed++) {
      const noMouth = buildGuidedPlan(catalog(), opts({ exclude: ["gozar_na_boca"], minutes: 15 }), seededRandom(seed));
      expect(noMouth.segments.at(-1)!.actId).not.toBe("boca");
      const onlyTogether = buildGuidedPlan(catalog(), opts({ exclude: ["gozar_na_boca", "gozar_nos_peitos"], minutes: 15 }), seededRandom(seed));
      expect(onlyTogether.segments.at(-1)!.actId).toBe("juntos");
      const noBreasts = buildGuidedPlan(catalog(), opts({ exclude: ["gozar_nos_peitos"], minutes: 15 }), seededRandom(seed));
      expect(noBreasts.segments.at(-1)!.actId).not.toBe("peitos");
    }
  });

  it("final: sem nenhum apto a sessão termina sem final, sem erro; o que não está pronto vai para `skipped`", () => {
    const c = catalog();
    c.acts = c.acts.filter((a) => a.id !== "juntos");
    const none = buildGuidedPlan(c, opts({ exclude: ["gozar_na_boca", "gozar_nos_peitos"], minutes: 15 }), seededRandom(3));
    expect(none.segments.some((s) => s.kind === "final")).toBe(false);
    expect(none.segments.at(-1)!.kind).toBe("ato");
    expect(none.segments.length).toBeGreaterThan(2);
    // Final sem imagem: fora, registrado em skipped.acts, e o outro assume.
    const c2 = catalog();
    c2.acts.find((a) => a.id === "boca")!.imagePath = null;
    c2.lines = c2.lines.filter((l) => l.actId !== "peitos");
    const plan = buildGuidedPlan(c2, opts({ minutes: 15 }), seededRandom(5));
    expect(plan.segments.at(-1)!.actId).toBe("juntos");
    expect(plan.skipped.acts.map((x) => [x.actId, x.reason])).toEqual(expect.arrayContaining([["boca", "no_image"], ["peitos", "no_instruction"]]));
    // Com a restrição aplicada, o final recusado nem aparece em skipped (como os demais atos recusados).
    const recused = buildGuidedPlan(c2, opts({ minutes: 15, exclude: ["gozar_na_boca"] }), seededRandom(5));
    expect(recused.skipped.acts.map((x) => x.actId)).not.toContain("boca");
  });

  it("final: segmento fecha com o respiro depois da última fala, sem sobrepor cues, e a soma cabe na duração", () => {
    for (let seed = 1; seed < 40; seed++) {
      for (const minutes of [15, 30, 45] as const) {
        const plan = buildGuidedPlan(catalog(), opts({ furniture: [], toys: ["sugador"], minutes }), seededRandom(seed));
        const last = plan.segments.at(-1)!;
        expect(last.kind).toBe("final");
        const end = Math.max(...last.cues.map((q) => q.at + q.seconds));
        expect(last.seconds).toBeGreaterThanOrEqual(Math.ceil(end + GUIDED_TIMING.finalPad));
        for (let i = 1; i < last.cues.length; i++) expect(last.cues[i].at).toBeGreaterThanOrEqual(last.cues[i - 1].at + last.cues[i - 1].seconds);
        expect(plan.totalSeconds).toBeLessThanOrEqual(minutes * 60 + 60);
      }
    }
  });

  it("introOnly (conta grátis): só a introdução, sem final", () => {
    const plan = buildGuidedPlan(catalog(), opts(), seededRandom(1), { introOnly: true });
    expect(plan.segments.map((s) => s.kind)).toEqual(["intro"]);
  });

  it("respeita móveis, restrições e brinquedo exigido; ignora ato sem imagem", () => {
    for (let seed = 1; seed < 30; seed++) {
      const plan = buildGuidedPlan(catalog(), opts({ furniture: ["cama"], exclude: ["anal"], minutes: 45 }), seededRandom(seed));
      const acts = actsOf(plan);
      expect(acts).not.toContain("oral-cadeira"); // só cadeira
      expect(acts).not.toContain("anal"); // excluído
      expect(acts).not.toContain("so-com-brinquedo"); // exige sugador
      expect(acts).not.toContain("sem-imagem");
    }
    const withToy = buildGuidedPlan(catalog(), opts({ furniture: [], toys: ["sugador"], minutes: 45 }), seededRandom(3));
    expect(actsOf(withToy)).toContain("so-com-brinquedo");
    const cadeira = buildGuidedPlan(catalog(), opts({ furniture: ["cadeira"], minutes: 15 }), seededRandom(4));
    expect(actsOf(cadeira)).toContain("oral-cadeira");
    expect(actsOf(cadeira)).not.toContain("papai");
  });

  it("não repete atos e põe oral antes das posições e anal por último", () => {
    for (let seed = 1; seed < 30; seed++) {
      // exclude vazio: aceita anal (opt-in), para conferir que ele vem por último.
      const plan = buildGuidedPlan(catalog(), opts({ furniture: [], toys: ["sugador"], exclude: [], minutes: 45 }), seededRandom(seed));
      const acts = actsOf(plan);
      expect(new Set(acts).size).toBe(acts.length);
      const cat = (id: string | null) => catalog().acts.find((a) => a.id === id)!.category;
      const rank = acts.map((id) => ["oral", "posicao", "anal"].indexOf(cat(id)));
      expect([...rank].sort((a, b) => a - b)).toEqual(rank);
    }
  });

  it("usa só falas do nível escolhido e com áudio", () => {
    const c = catalog();
    const byId = linesById(c);
    for (const level of [1, 2] as const) {
      const plan = buildGuidedPlan(c, opts({ level, minutes: 30 }), seededRandom(level));
      const cues = plan.segments.flatMap((s) => s.cues);
      expect(cues.length).toBeGreaterThan(0);
      expect(cues.every((q) => byId.get(q.lineId)!.level === level)).toBe(true);
      expect(cues.every((q) => q.audioPath)).toBe(true);
    }
  });

  it("chega perto da duração pedida sem passar dela", () => {
    for (const minutes of [15, 30, 45] as const) {
      const plan = buildGuidedPlan(catalog(), opts({ furniture: [], toys: ["sugador"], minutes }), seededRandom(minutes));
      expect(plan.targetSeconds).toBe(minutes * 60);
      expect(plan.totalSeconds).toBeLessThanOrEqual(minutes * 60 + 60);
      if (minutes === 15) expect(plan.totalSeconds).toBeGreaterThan(minutes * 60 * 0.8);
    }
  });

  it("aquecimento ocupa no máximo ~30% numa sessão curta", () => {
    const plan = buildGuidedPlan(catalog(), opts({ minutes: 15 }), seededRandom(9));
    const warm = plan.segments.filter((s) => s.kind === "aquecimento").reduce((s, x) => s + x.seconds, 0);
    expect(warm).toBeLessThanOrEqual(Math.max(15 * 60 * GUIDED_TIMING.warmupShare, 2 * GUIDED_TIMING.warmupMinStep) + 1);
  });

  it("instrução no início, incentivos espaçados 35–60 s, sem repetir o anterior, nada perto do fim", () => {
    const c = catalog();
    const byId = linesById(c);
    const plan = buildGuidedPlan(c, opts({ furniture: ["cama"], minutes: 45 }), seededRandom(5));
    for (const seg of plan.segments.filter((s) => s.kind === "ato")) {
      const cues = seg.cues.filter((q) => q.kind !== "transicao");
      expect(cues[0].kind).toBe("instrucao");
      if (seg.cues[0].kind === "transicao") expect(cues[0].at).toBeGreaterThan(seg.cues[0].seconds);
      else expect(cues[0].at).toBe(0);
      for (let i = 1; i < cues.length; i++) {
        expect(cues[i].at - cues[i - 1].at).toBeGreaterThanOrEqual(GUIDED_TIMING.cueGapMin);
        expect(cues[i].lineId).not.toBe(cues[i - 1].lineId);
        expect(byId.get(cues[i].lineId)!.actId ?? seg.actId).toBe(seg.actId);
      }
      const last = cues.at(-1)!;
      expect(last.at + last.seconds).toBeLessThanOrEqual(seg.seconds - GUIDED_TIMING.tailQuiet);
    }
  });

  it("transição antes de cada ato depois do aquecimento", () => {
    const plan = buildGuidedPlan(catalog(), opts({ minutes: 30 }), seededRandom(11));
    for (const seg of plan.segments.filter((s) => s.kind === "ato")) expect(seg.cues[0].kind).toBe("transicao");
  });

  it("fala de brinquedo só quando o casal tem um brinquedo compatível, no máximo uma por ato", () => {
    const c = catalog();
    const without = buildGuidedPlan(c, opts({ furniture: ["cama"], toys: [], minutes: 45 }), seededRandom(2));
    expect(without.segments.flatMap((s) => s.cues).some((q) => q.kind === "brinquedo")).toBe(false);
    const withVib = buildGuidedPlan(c, opts({ furniture: ["cama"], toys: ["vibrador"], minutes: 45 }), seededRandom(2));
    const oral = withVib.segments.find((s) => s.actId === "oral-cama")!;
    const toyCues = oral.cues.filter((q) => q.kind === "brinquedo");
    expect(toyCues.length).toBe(1);
    expect(linesById(c).get(toyCues[0].lineId)!.toy).toBe("vibrador");
    // Ato que não combina com o vibrador não ganha fala de brinquedo.
    for (const seg of withVib.segments.filter((s) => s.actId !== "oral-cama")) expect(seg.cues.some((q) => q.kind === "brinquedo")).toBe(false);
  });

  it("conta sem Premium: só a introdução, sem música", () => {
    const plan = buildGuidedPlan(catalog(), opts({ minutes: 45 }), seededRandom(1), { introOnly: true });
    expect(plan.segments.map((s) => s.kind)).toEqual(["intro"]);
    expect(plan.music).toBeNull();
    expect(plan.segments[0].cues).toHaveLength(1);
  });

  it("catálogo só com introduções (o que o RLS devolve sem Premium) não inventa atos", () => {
    const c = catalog();
    const onlyIntro: GuidedCatalog = { ...c, lines: c.lines.filter((l) => l.kind === "intro") };
    const plan = buildGuidedPlan(onlyIntro, opts(), seededRandom(1));
    expect(plan.segments.map((s) => s.kind)).toEqual(["intro"]);
  });

  it("música: aleatória entre as prontas, escolhida, ou nenhuma", () => {
    expect(buildGuidedPlan(catalog(), opts({ music: "random" }), seededRandom(1)).music?.id).toBe("m1");
    expect(buildGuidedPlan(catalog(), opts({ music: "none" }), seededRandom(1)).music).toBeNull();
    expect(buildGuidedPlan(catalog(), opts({ music: "m2" }), seededRandom(1)).music?.id).toBe("m1"); // m2 sem áudio
  });

  it("planMediaPaths junta imagens, áudios e música sem repetir", () => {
    const plan = buildGuidedPlan(catalog(), opts({ minutes: 15 }), seededRandom(1));
    const paths = planMediaPaths(plan);
    expect(new Set(paths).size).toBe(paths.length);
    expect(paths).toContain("musicas/m1.m4a");
    expect(paths.some((p) => p.startsWith("atos/"))).toBe(true);
  });
});

describe("actFits", () => {
  const base = { furniture: [] as string[], tags: [] as string[], requiredToy: null as string | null };
  it("ato sem móvel cabe em qualquer lugar; sem móvel escolhido, tudo cabe", () => {
    expect(actFits(base, { furniture: ["cama"], exclude: [], toys: [] })).toBe(true);
    expect(actFits({ ...base, furniture: ["mesa"] }, { furniture: [], exclude: [], toys: [] })).toBe(true);
    expect(actFits({ ...base, furniture: ["mesa"] }, { furniture: ["cama"], exclude: [], toys: [] })).toBe(false);
  });
  it("restrição e brinquedo exigido", () => {
    expect(actFits({ ...base, tags: ["anal"] }, { furniture: [], exclude: ["anal"], toys: [] })).toBe(false);
    expect(actFits({ ...base, requiredToy: "sugador" }, { furniture: [], exclude: [], toys: [] })).toBe(false);
    expect(actFits({ ...base, requiredToy: "sugador" }, { furniture: [], exclude: [], toys: ["sugador"] })).toBe(true);
  });
});

describe("linePicker", () => {
  it("nunca repete a fala anterior quando há mais de uma", () => {
    seq = 0;
    const pool = [line({ kind: "incentivo", level: 1 }), line({ kind: "incentivo", level: 1 }), line({ kind: "incentivo", level: 1 })];
    const next = linePicker(pool, seededRandom(42));
    let prev = next()!;
    for (let i = 0; i < 50; i++) {
      const cur = next()!;
      expect(cur.id).not.toBe(prev.id);
      prev = cur;
    }
  });
  it("lista vazia devolve null", () => {
    expect(linePicker([], Math.random)()).toBeNull();
  });
});
