import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildGuidedPlan, seededRandom, type CatalogAct, type CatalogLine, type GuidedCatalog } from "@/lib/guided/session";
import { DEFAULT_GUIDED_OPTIONS, type GuidedOptions } from "@/lib/guided/options";
import { GUIDED_ACT_NEGATIVE, GUIDED_ACT_STYLE, guidedActImagePrompt } from "@/lib/guided/image";

// QA do Prazer Guiado: lacunas de borda e invariantes por varredura de sementes. Usa o catálogo REAL do seed
// (supabase/migrations/20261225000000_guided_pleasure.sql) para as imagens e um catálogo sintético para o plano.

const sql = readFileSync("supabase/migrations/20261225000000_guided_pleasure.sql", "utf8");

let seq = 0;
const line = (o: Partial<CatalogLine> & Pick<CatalogLine, "kind" | "level">): CatalogLine => {
  seq++;
  return { id: `l${seq}`, actId: null, toy: null, text: `t${seq}`, audioPath: `linhas/l${seq}.mp3`, audioSeconds: 6, position: seq, ...o };
};
const act = (o: Partial<CatalogAct> & Pick<CatalogAct, "id" | "phase" | "category">): CatalogAct => ({
  slug: o.id, name: o.id, furniture: [], tags: [], toys: [], requiredToy: null, minSeconds: 180, maxSeconds: 300, imagePath: `atos/${o.id}.webp`, position: 0, ...o,
});
function full(): GuidedCatalog {
  seq = 0;
  const acts = [
    // 6 passos de aquecimento, como no seed (o aquecimento ocupa ~30% de uma sessão de 15 min).
    ...[1, 2, 3, 4, 5, 6].map((n) => act({ id: `w${n}`, phase: "aquecimento", category: "aquecimento", minSeconds: 45, maxSeconds: 90, position: n * 10 })),
    act({ id: "o1", phase: "ato", category: "oral", tags: ["oral_nela"] }),
    act({ id: "o2", phase: "ato", category: "oral", tags: ["oral_nele"] }),
    act({ id: "o3", phase: "ato", category: "oral", tags: ["oral_nela"] }),
    act({ id: "p1", phase: "ato", category: "posicao" }),
    act({ id: "p2", phase: "ato", category: "posicao" }),
    act({ id: "a1", phase: "ato", category: "anal", tags: ["anal"] }),
  ];
  const lines: CatalogLine[] = [];
  for (const level of [1, 2] as const) {
    lines.push(line({ kind: "intro", level }), line({ kind: "transicao", level }), line({ kind: "final", level }));
    for (const a of acts) {
      lines.push(line({ kind: "instrucao", level, actId: a.id, audioSeconds: 10 }));
      for (let i = 0; i < 4; i++) lines.push(line({ kind: "incentivo", level, actId: a.id, audioSeconds: 5 }));
    }
  }
  return { acts, lines, music: [] };
}
const opts = (o: Partial<GuidedOptions> = {}): GuidedOptions => ({ ...DEFAULT_GUIDED_OPTIONS, furniture: [], ...o });
const actIds = (c: GuidedCatalog, o: GuidedOptions, seed: number) =>
  buildGuidedPlan(c, o, seededRandom(seed)).segments.filter((s) => s.kind === "ato").map((s) => s.actId!);

describe("QA: bordas do plano", () => {
  it("catálogo vazio e restrições que eliminam tudo não quebram", () => {
    const empty = buildGuidedPlan({ acts: [], lines: [], music: [] }, opts(), seededRandom(1));
    expect(empty.segments).toEqual([]);
    expect(empty.totalSeconds).toBe(0);
    const c = full();
    const plan = buildGuidedPlan(c, opts({ exclude: ["oral_nela", "oral_nele", "anal"], furniture: ["chuveiro"] as never }), seededRandom(2));
    expect(plan.segments.every((s) => s.kind !== "ato" || !["o1", "o2", "o3", "a1"].includes(s.actId!))).toBe(true);
  });

  it("falas sem áudio ou com 0 s nunca entram; ato cujas instruções não têm áudio fica de fora", () => {
    const c = full();
    c.lines.filter((l) => l.actId === "p1" && l.kind === "instrucao").forEach((l) => ((l as { audioPath: string | null }).audioPath = null));
    for (let s = 1; s < 40; s++) {
      const plan = buildGuidedPlan(c, opts({ minutes: 45 }), seededRandom(s));
      expect(plan.segments.some((x) => x.actId === "p1")).toBe(false);
      for (const seg of plan.segments) for (const cue of seg.cues) expect(cue.audioPath).toBeTruthy();
    }
  });

  it("varredura: nunca repete ato, cues dentro do segmento, ordem das fases e do grupo, total <= pedido (salvo aquecimento mínimo)", () => {
    const c = full();
    for (const minutes of [15, 30, 45] as const) {
      for (let s = 1; s <= 60; s++) {
        const plan = buildGuidedPlan(c, opts({ minutes, level: s % 2 ? 1 : 2 }), seededRandom(s));
        const ids = plan.segments.filter((x) => x.actId).map((x) => x.actId);
        expect(new Set(ids).size).toBe(ids.length);
        const rank = { intro: 0, aquecimento: 1, ato: 2, final: 3 } as const;
        const ranks = plan.segments.map((x) => rank[x.kind]);
        expect([...ranks].sort()).toEqual(ranks);
        const groups = plan.segments.filter((x) => x.kind === "ato").map((x) => c.acts.find((a) => a.id === x.actId)!.category);
        const order = ["oral", "posicao", "anal"];
        expect(groups.map((g) => order.indexOf(g))).toEqual([...groups.map((g) => order.indexOf(g))].sort());
        for (const seg of plan.segments) for (const cue of seg.cues) expect(cue.at + cue.seconds).toBeLessThanOrEqual(seg.seconds + 0.01);
        expect(plan.totalSeconds).toBeLessThanOrEqual(minutes * 60 + 1);
      }
    }
  });

  it("duração maior que o catálogo: usa tudo que existe e não falha", () => {
    const c = full();
    c.acts = c.acts.filter((a) => a.id === "w1" || a.id === "p1");
    const plan = buildGuidedPlan(c, opts({ minutes: 45 }), seededRandom(3));
    expect(plan.segments.filter((s) => s.kind === "ato").map((s) => s.actId)).toEqual(["p1"]);
    expect(plan.totalSeconds).toBeLessThan(45 * 60);
  });

  // Corrigido: a escolha é feita entre os grupos e só depois ordenada; sessões curtas têm oral E posição.
  it("toda sessão (15/30/45 min, qualquer semente) com orais e posições elegíveis inclui pelo menos 1 de cada", () => {
    const c = full();
    for (const minutes of [15, 30, 45] as const) {
      for (let s = 1; s <= 80; s++) {
        const cats = actIds(c, opts({ minutes }), s).map((id) => c.acts.find((a) => a.id === id)!.category);
        expect(cats).toContain("oral");
        expect(cats).toContain("posicao");
      }
    }
  });

  it("nível 1 sem introdução própria NÃO usa a do nível 2: segue sem introdução", () => {
    const c = full();
    c.lines = c.lines.filter((l) => !(l.kind === "intro" && l.level === 1));
    const plan = buildGuidedPlan(c, opts({ level: 1 }), seededRandom(1));
    expect(plan.segments.some((s) => s.kind === "intro")).toBe(false);
    expect(plan.segments[0].kind).toBe("aquecimento");
    expect(plan.segments.flatMap((s) => s.cues).every((q) => c.lines.find((l) => l.id === q.lineId)!.level === 1)).toBe(true);
    // Sem Premium (só introdução) e sem intro do nível: sessão vazia.
    expect(buildGuidedPlan(c, opts({ level: 1 }), seededRandom(1), { introOnly: true }).segments).toEqual([]);
    // Nível 2 escolhido: normal, com a introdução do nível 2.
    expect(buildGuidedPlan(c, opts({ level: 2 }), seededRandom(1)).segments[0].kind).toBe("intro");
  });

  it("anal é opt-in: o padrão exclui; com exclude vazio explícito ele entra", () => {
    expect(DEFAULT_GUIDED_OPTIONS.exclude).toContain("anal");
    const c = full();
    const byDefault = new Set<string>();
    const optIn = new Set<string>();
    for (let s = 1; s <= 200; s++) {
      for (const id of actIds(c, { ...DEFAULT_GUIDED_OPTIONS, furniture: [], minutes: 45 }, s)) byDefault.add(id);
      for (const id of actIds(c, opts({ minutes: 45, exclude: [] }), s)) optIn.add(id);
    }
    expect(byDefault.has("a1")).toBe(false);
    expect(optIn.has("a1")).toBe(true);
  });
});

describe("QA: seed e imagens", () => {
  it("o seed tem prompts de pose e todos passam pelo sanitizador sem termo explícito/menor/coerção", () => {
    const poses = [...sql.matchAll(/^\s+'((?:woman|man) [^']*(?:''[^']*)*)'(?:,|\))/gm)].map((m) => m[1].replace(/''/g, "'"));
    expect(poses.length).toBeGreaterThanOrEqual(20);
    for (const pose of poses) {
      const p = guidedActImagePrompt({ name: "x", image_prompt: pose });
      expect(p).toContain(GUIDED_ACT_STYLE);
      expect(p).not.toMatch(/\b(penis|vagina|cock|pussy|cum|semen|schoolgirl|rape)\b/i);
    }
    expect(GUIDED_ACT_NEGATIVE).toMatch(/genitals/);
    expect(GUIDED_ACT_NEGATIVE).toMatch(/child, minor, teen/);
  });
  it("texto explícito colado na pose não chega ao prompt", () => {
    const p = guidedActImagePrompt({ name: "x", image_prompt: "woman and man, he penetrates her deeply, cum on her face, vagina close-up" });
    expect(p).not.toMatch(/penetrat|cum on|vagina/i);
  });
});
