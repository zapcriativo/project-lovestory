import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { actTimeScale, buildGuidedPlan, CATEGORY_ORDER, GUIDED_TIMING, seededRandom, type CatalogAct, type CatalogLine, type GuidedCatalog, type GuidedPlan } from "@/lib/guided/session";
import { DEFAULT_GUIDED_OPTIONS, GUIDED_CATEGORIES, RESTRICTION_IDS, type GuidedOptions } from "@/lib/guided/options";

// Tempo por ato proporcional à duração (15/30/45 min) e a categoria "masturbacao". Catálogo parecido com o seed:
// 6 passos de aquecimento, 23 atos (2 exibições, masturbação mútua, 4 orais, 8 posições e 3 anais), 3 finais, banco geral de falas.

let seq = 0;
const line = (o: Partial<CatalogLine> & Pick<CatalogLine, "kind" | "level">): CatalogLine => {
  seq++;
  return { id: `l${seq}`, actId: null, toy: null, text: `fala ${seq}`, audioPath: `linhas/l${seq}.mp3`, audioSeconds: 5, position: seq, ...o };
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

function catalog(instructionSeconds = 18): GuidedCatalog {
  seq = 0;
  const acts: CatalogAct[] = [
    ...[1, 2, 3, 4, 5, 6].map((n) => act({ id: `w${n}`, phase: "aquecimento", category: "aquecimento", minSeconds: 45, maxSeconds: 90, position: n * 10 })),
    act({ id: "exib1", phase: "ato", category: "exibicao", tags: ["exibicao"], furniture: ["cama", "sofa", "cadeira"], minSeconds: 150, maxSeconds: 240, position: 70 }),
    act({ id: "exib2", phase: "ato", category: "exibicao", tags: ["exibicao"], furniture: ["cama", "sofa", "cadeira"], minSeconds: 150, maxSeconds: 240, position: 80 }),
    act({ id: "mastur", phase: "ato", category: "masturbacao", tags: ["masturbacao_mutua"], furniture: ["cama", "sofa"], position: 100 }),
    act({ id: "oral1", phase: "ato", category: "oral", tags: ["oral_nela"], position: 110 }),
    act({ id: "oral2", phase: "ato", category: "oral", tags: ["oral_nela"], position: 120 }),
    act({ id: "oral3", phase: "ato", category: "oral", tags: ["oral_nele"], position: 130 }),
    act({ id: "oral69", phase: "ato", category: "oral", tags: ["69", "oral_nela", "oral_nele"], position: 140 }),
    ...Array.from({ length: 8 }, (_, i) => act({ id: `pos${i}`, phase: "ato", category: "posicao", tags: i === 4 ? ["de_quatro"] : i === 5 ? ["ela_por_cima"] : [], position: 210 + i * 10 })),
    act({ id: "anal", phase: "ato", category: "anal", tags: ["anal"], position: 400 }),
    act({ id: "prostata", phase: "ato", category: "anal", tags: ["anal", "anal_ele"], furniture: ["cama", "sofa"], position: 420 }),
    act({ id: "fio", phase: "ato", category: "anal", tags: ["anal", "anal_ele"], furniture: ["cama"], position: 430 }),
    act({ id: "f1", phase: "final", category: "final", minSeconds: 60, maxSeconds: 120, position: 310 }),
    act({ id: "f2", phase: "final", category: "final", tags: ["gozar_na_boca"], minSeconds: 60, maxSeconds: 120, position: 320 }),
  ];
  const lines: CatalogLine[] = [];
  for (const level of [1, 2] as const) {
    lines.push(line({ kind: "intro", level, audioSeconds: 12 }), line({ kind: "transicao", level, audioSeconds: 5 }), line({ kind: "transicao", level, audioSeconds: 6 }));
    for (let i = 0; i < 12; i++) lines.push(line({ kind: "continuar", level, audioSeconds: 3 + (i % 3) }));
    for (const a of acts) {
      lines.push(line({ kind: "instrucao", level, actId: a.id, audioSeconds: instructionSeconds }));
      for (let i = 0; i < 4; i++) lines.push(line({ kind: "incentivo", level, actId: a.id, audioSeconds: 5 }));
    }
  }
  return { acts, lines, music: [] };
}

const opts = (o: Partial<GuidedOptions> = {}): GuidedOptions => ({ ...DEFAULT_GUIDED_OPTIONS, ...o });
const SEEDS = Array.from({ length: 200 }, (_, i) => i + 1);
const actSegs = (p: GuidedPlan) => p.segments.filter((s) => s.kind === "ato");
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);

function simulate(minutes: 15 | 30 | 45, o: Partial<GuidedOptions> = {}, cat = catalog()) {
  const plans = SEEDS.map((seed) => buildGuidedPlan(cat, opts({ minutes, ...o }), seededRandom(seed)));
  const counts = plans.map((p) => actSegs(p).length);
  const secs = plans.flatMap((p) => actSegs(p).map((s) => s.seconds));
  return { plans, counts, secs, report: { acts: [Math.min(...counts), mean(counts), Math.max(...counts)], seconds: [Math.min(...secs), Math.round(mean(secs)), Math.max(...secs)] } };
}

describe("escala do tempo por duração", () => {
  it("15 min < 30 min < 45 min (=1), com interpolação e pontas fixas", () => {
    expect(actTimeScale(45)).toBe(1);
    expect(actTimeScale(15)).toBeLessThan(actTimeScale(30));
    expect(actTimeScale(30)).toBeLessThan(actTimeScale(45));
    expect(actTimeScale(60)).toBe(1);
    expect(actTimeScale(5)).toBe(actTimeScale(15));
    expect(actTimeScale(22.5)).toBeGreaterThan(actTimeScale(15));
    expect(actTimeScale(22.5)).toBeLessThan(actTimeScale(30));
  });

  it("15 min: 4 ou mais atos de ~1-2 min, com masturbação mútua, 1 oral e 1 posição", () => {
    const { plans, counts, secs, report } = simulate(15);
    if (process.env.GUIDED_SIM) console.log("15 min", JSON.stringify(report));
    expect(Math.min(...counts)).toBeGreaterThanOrEqual(4);
    expect(Math.min(...secs)).toBeGreaterThanOrEqual(GUIDED_TIMING.minActSeconds);
    expect(mean(secs)).toBeLessThanOrEqual(130);
    for (const p of plans) {
      const cats = actSegs(p).map((s) => cat().find((a) => a.id === s.actId)!.category);
      expect(cats).toContain("exibicao");
      expect(cats).toContain("masturbacao");
      expect(cats).toContain("oral");
      expect(cats).toContain("posicao");
      expect(cats).not.toContain("anal");
    }
  });

  it("30 min: 5 a 8 atos de ~2-3 min; 45 min: tempos próximos dos do ato", () => {
    const m30 = simulate(30);
    const m45 = simulate(45);
    if (process.env.GUIDED_SIM) console.log("30 min", JSON.stringify(m30.report), "45 min", JSON.stringify(m45.report));
    expect(Math.min(...m30.counts)).toBeGreaterThanOrEqual(5);
    expect(Math.max(...m30.counts)).toBeLessThanOrEqual(8);
    expect(mean(m30.secs)).toBeGreaterThanOrEqual(120);
    expect(mean(m30.secs)).toBeLessThanOrEqual(230);
    expect(mean(m45.secs)).toBeGreaterThanOrEqual(190);
    expect(mean(m45.secs)).toBeLessThanOrEqual(300);
    expect(mean(m45.counts)).toBeGreaterThan(mean(m30.counts));
    expect(mean(m30.counts)).toBeGreaterThan(mean(simulate(15).counts));
  });

  it("nenhum ato passa do teto escalado (o 'esticar' não recria o ato longo) e a soma cabe na duração", () => {
    for (const minutes of [15, 30, 45] as const) {
      const { plans } = simulate(minutes);
      const cap = Math.round(300 * actTimeScale(minutes)) + GUIDED_TIMING.afterTransition + 10;
      for (const p of plans) {
        // + folga da transição (lead) que entra no segmento do ato.
        for (const s of actSegs(p)) expect(s.seconds, `${minutes} min ato ${s.actId}`).toBeLessThanOrEqual(cap + 10);
        expect(p.totalSeconds, `${minutes} min total`).toBeLessThanOrEqual(minutes * 60);
      }
    }
  });

  it("ordem exibição -> masturbação -> oral -> posições -> anal, final por último, sem repetir ato", () => {
    const rank = (c: string) => CATEGORY_ORDER.indexOf(c);
    const acts = catalog().acts;
    for (const minutes of [15, 30, 45] as const) {
      for (const p of simulate(minutes, { exclude: [] }).plans) {
        const ids = actSegs(p).map((s) => s.actId!);
        expect(new Set(ids).size).toBe(ids.length);
        const ranks = ids.map((id) => rank(acts.find((a) => a.id === id)!.category));
        expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
        expect(ranks.every((r) => r >= 0)).toBe(true);
        expect(p.segments.at(-1)!.kind).toBe("final");
      }
    }
  });

  it("cues sem sobreposição, instrução dentro do segmento e determinismo por semente", () => {
    for (const minutes of [15, 30, 45] as const) {
      for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
        const p = buildGuidedPlan(catalog(), opts({ minutes }), seededRandom(seed));
        expect(JSON.stringify(buildGuidedPlan(catalog(), opts({ minutes }), seededRandom(seed)))).toBe(JSON.stringify(p));
        for (const s of actSegs(p)) {
          const instr = s.cues.find((c) => c.kind === "instrucao");
          expect(instr, `instrução ${s.actId}`).toBeTruthy();
          expect(instr!.at + instr!.seconds).toBeLessThanOrEqual(s.seconds - GUIDED_TIMING.tailQuiet + 0.01);
          const audible = s.cues.filter((c) => c.audioPath);
          for (let i = 1; i < audible.length; i++) expect(audible[i].at).toBeGreaterThanOrEqual(audible[i - 1].at + audible[i - 1].seconds - 0.01);
        }
      }
    }
  });

  it("instrução longa: o ato nunca fica menor que instrução + respiro, mesmo em 15 min", () => {
    const cat = catalog(40);
    for (const seed of SEEDS.slice(0, 50)) {
      const p = buildGuidedPlan(cat, opts({ minutes: 15 }), seededRandom(seed));
      for (const s of actSegs(p)) expect(s.seconds).toBeGreaterThanOrEqual(40 + GUIDED_TIMING.afterLine + GUIDED_TIMING.tailQuiet);
      expect(p.totalSeconds).toBeLessThanOrEqual(900);
    }
  });

  it("restrição masturbacao_mutua tira o ato; sem ela a masturbação entra em 15 min", () => {
    const withIt = simulate(15, { exclude: [] }).plans;
    const without = simulate(15, { exclude: ["masturbacao_mutua"] }).plans;
    expect(withIt.every((p) => actSegs(p).some((s) => s.actId === "mastur"))).toBe(true);
    expect(without.every((p) => !actSegs(p).some((s) => s.actId === "mastur"))).toBe(true);
    expect(Math.min(...without.map((p) => actSegs(p).length))).toBeGreaterThanOrEqual(4);
  });
});

const cat = () => catalog().acts;

describe("categoria masturbacao (opções e migration)", () => {
  const sql = readFileSync("supabase/migrations/20270102000000_guided_mutual_masturbation.sql", "utf8");

  it("está nas listas do app, antes do oral na ordem da sessão", () => {
    expect(GUIDED_CATEGORIES).toContain("masturbacao");
    expect(RESTRICTION_IDS).toContain("masturbacao_mutua");
    expect(CATEGORY_ORDER).toEqual(["exibicao", "masturbacao", "oral", "posicao", "anal"]);
  });

  it("migration nova: check com a categoria, ato em rascunho (sem imagem nem publicação), prompt de imagem só da pose", () => {
    expect(sql).toMatch(/category in \('aquecimento', 'masturbacao', 'oral', 'posicao', 'anal', 'final'\)/);
    expect(sql).toMatch(/'masturbacao-mutua', 'Masturbação mútua', 'ato', 'masturbacao'/);
    expect(sql).toMatch(/on conflict do nothing/);
    expect(sql).not.toMatch(/insert into public\.guided_acts \([^)]*\b(published|image_path)\b/);
    expect(sql).toMatch(/'\{masturbacao_mutua\}'/);
    const prompt = /facing each other on a bed[^']*/.exec(sql)![0];
    expect(prompt).not.toMatch(/genital|penis|vagina|sperm|cum\b|nude|naked|penetrat|oral|masturbat/i);
    // O check de final (fase final <=> categoria final) não é mexido aqui.
    expect(sql).not.toMatch(/drop constraint[^;]*final_phase_category/);
  });
});
