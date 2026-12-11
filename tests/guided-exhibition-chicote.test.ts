import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { guidedActImagePrompt } from "@/lib/guided/image";
import { CHICOTE_RULES, buildGuidedPoolLinesPrompt, GUIDED_SAFETY } from "@/lib/guided/prompts";
import { actFits, buildGuidedPlan, CATEGORY_ORDER, seededRandom, type CatalogAct, type CatalogLine, type GuidedCatalog, type GuidedPlan } from "@/lib/guided/session";
import { DEFAULT_GUIDED_OPTIONS, GUIDED_CATEGORIES, GUIDED_RESTRICTIONS, GUIDED_TOYS, RESTRICTION_IDS, TOY_IDS, type GuidedOptions } from "@/lib/guided/options";

// Migration 20270103000000: atos de exibição, anal nele e brinquedos "chicote". Lê o SQL (sem banco) e simula o plano.
const sql = readFileSync("supabase/migrations/20270103000000_guided_exhibition_anal_chicote.sql", "utf8");
const rows = [...sql.matchAll(/\('(6d000000-[0-9a-f-]+)', '([a-z0-9-]+)', '([^']+)', 'ato', '([a-z]+)',\s*'((?:[^']|'')*)',\s*'\{([^}]*)\}', '\{([^}]*)\}', '\{([^}]*)\}', (\d+), (\d+),\s*'((?:[^']|'')*)',\s*(\d+)\)/g)].map((m) => ({
  id: m[1],
  slug: m[2],
  name: m[3],
  category: m[4],
  description: m[5],
  furniture: m[6].split(",").filter(Boolean),
  tags: m[7].split(",").filter(Boolean),
  toys: m[8].split(",").filter(Boolean),
  min: Number(m[9]),
  max: Number(m[10]),
  imagePrompt: m[11],
  position: Number(m[12]),
}));
const by = Object.fromEntries(rows.map((r) => [r.slug, r]));

describe("migration: exibição, anal nele e chicote", () => {
  it("semeia 4 atos em rascunho (sem published/image_path), sem sobrescrever, com ids fixos livres", () => {
    expect(rows.map((r) => r.slug)).toEqual(["ela-se-exibe", "ele-se-exibe", "masturba-e-massageia-a-prostata", "fio-terra"]);
    expect(rows.map((r) => r.id)).toEqual(["231", "232", "233", "234"].map((n) => `6d000000-0000-4000-8000-000000000${n}`));
    expect(sql).toMatch(/on conflict do nothing/);
    expect(sql).not.toMatch(/insert into public\.guided_acts \([^)]*\b(published|image_path)\b/);
    // Check de categoria com a lista nova; a regra da fase final fica em outro constraint, intocado.
    expect(sql).toMatch(/category in \('aquecimento', 'exibicao', 'masturbacao', 'oral', 'posicao', 'anal', 'final'\)/);
    expect(sql).not.toMatch(/drop constraint[^;]*final_phase_category/);
  });

  it("categorias, marcas de restrição conhecidas e ordem (exibição depois do aquecimento e antes da masturbação)", () => {
    for (const slug of ["ela-se-exibe", "ele-se-exibe"]) {
      expect(by[slug].category).toBe("exibicao");
      expect(by[slug].tags).toEqual(["exibicao"]);
      expect(by[slug].position).toBeGreaterThan(60);
      expect(by[slug].position).toBeLessThan(100);
    }
    for (const slug of ["masturba-e-massageia-a-prostata", "fio-terra"]) {
      expect(by[slug].category).toBe("anal");
      // Excluir "Anal" tira os dois; excluir só "Anal nele" também.
      expect(by[slug].tags).toEqual(["anal", "anal_ele"]);
      expect(by[slug].position).toBeGreaterThan(410);
    }
    for (const r of rows) {
      for (const t of r.tags) expect(RESTRICTION_IDS).toContain(t);
      for (const t of r.toys) expect(TOY_IDS).toContain(t);
      expect(GUIDED_CATEGORIES).toContain(r.category);
      expect(r.min).toBeLessThanOrEqual(r.max);
      expect(r.description.length).toBeGreaterThan(80);
    }
    expect(CATEGORY_ORDER).toEqual(["exibicao", "masturbacao", "oral", "posicao", "anal"]);
  });

  it("image_prompt é só pose em inglês: sem termo explícito, sem violência, sem o brinquedo; passa pelo estilo de linha", () => {
    for (const r of rows) {
      expect(r.imagePrompt).toMatch(/woman/);
      expect(r.imagePrompt).toMatch(/faces (turned away|hidden)|turned away or hidden/);
      expect(r.imagePrompt).not.toMatch(/\b(cum|semen|sperm|ejaculat|penis|genital|vagina|orgasm|climax|nude|naked|fluid|sex|anal|anus|prostate|masturbat|erect|breast|nipple|butt|ass)\w*/i);
      expect(r.imagePrompt).not.toMatch(/whip|spank|slap|hit|strik|pain|tied|rope|bound|restrain|force|choke/i);
      const full = guidedActImagePrompt({ name: r.name, image_prompt: r.imagePrompt, furniture: r.furniture });
      expect(full.toLowerCase()).toContain("woman");
      expect(full).not.toMatch(/whip|spank/i);
    }
    expect(by["ela-se-exibe"].imagePrompt).toMatch(/back to the man who is sitting on the edge of a bed watching her/);
  });

  it("chicote: só acrescenta (idempotente) nos atos certos, um sentido por ato", () => {
    expect(sql).toMatch(/set toys = array_append\(toys, 'chicote_ele_nela'\)[^;]*not \('chicote_ele_nela' = any\(toys\)\)/);
    expect(sql).toMatch(/set toys = array_append\(toys, 'chicote_ela_nele'\)[^;]*not \('chicote_ela_nele' = any\(toys\)\)/);
    const slugs = (id: string) => [...sql.matchAll(new RegExp(`'${id}'\\)\\s*where slug in \\(([^)]*)\\)`, "g"))].flatMap((m) => m[1].match(/'([a-z-]+)'/g)!.map((x) => x.replaceAll("'", "")));
    const eleNela = slugs("chicote_ele_nela");
    const elaNele = slugs("chicote_ela_nele");
    expect(eleNela).toEqual(["de-quatro", "de-brucos", "em-pe-por-tras", "beira-da-cama"]);
    expect(elaNele).toEqual(["cavalgada", "cavalgada-invertida", "sentada-no-colo"]);
    expect(eleNela.filter((s) => elaNele.includes(s))).toEqual([]);
    // Os atos existentes da lista estão no seed original.
    const seed = readFileSync("supabase/migrations/20261225000000_guided_pleasure.sql", "utf8");
    for (const s of [...eleNela, ...elaNele]) expect(seed).toContain(`'${s}'`);
  });
});

describe("opções: restrições e brinquedos novos", () => {
  it("exibicao e anal_ele existem; chicote tem um id por sentido; anal nele é opt-in como o anal", () => {
    expect(RESTRICTION_IDS).toEqual(expect.arrayContaining(["exibicao", "anal", "anal_ele"]));
    expect(TOY_IDS).toEqual(expect.arrayContaining(["chicote_ele_nela", "chicote_ela_nele"]));
    expect(GUIDED_RESTRICTIONS.find((r) => r.id === "anal_ele")!.label).toMatch(/nele/i);
    expect(GUIDED_TOYS.find((t) => t.id === "chicote_ele_nela")!.label).toMatch(/ele nela/i);
    expect(GUIDED_TOYS.find((t) => t.id === "chicote_ela_nele")!.label).toMatch(/ela nele/i);
    expect(DEFAULT_GUIDED_OPTIONS.exclude).toEqual(expect.arrayContaining(["anal", "anal_ele"]));
    expect(DEFAULT_GUIDED_OPTIONS.exclude).not.toContain("exibicao");
    expect(DEFAULT_GUIDED_OPTIONS.toys).toEqual([]);
  });

  it("restrições excluem os atos certos (actFits)", () => {
    const o = (exclude: string[]) => ({ furniture: [], exclude: exclude as never, toys: [] });
    const exib = { furniture: [], tags: ["exibicao"], requiredToy: null };
    const prostata = { furniture: [], tags: ["anal", "anal_ele"], requiredToy: null };
    const anal = { furniture: [], tags: ["anal"], requiredToy: null };
    expect(actFits(exib, o(["exibicao"]))).toBe(false);
    expect(actFits(exib, o(["anal", "anal_ele"]))).toBe(true);
    expect(actFits(prostata, o(["anal"]))).toBe(false);
    expect(actFits(prostata, o(["anal_ele"]))).toBe(false);
    expect(actFits(prostata, o([]))).toBe(true);
    expect(actFits(anal, o(["anal_ele"]))).toBe(true); // anal nela segue valendo
  });
});

describe("prompts: o chicote é consensual, leve e em um sentido por brinquedo", () => {
  it("regras do chicote e GUIDED_SAFETY mantêm consentimento e proibição de dor/marcas; as SAFETY_RULES seguem no sistema", () => {
    expect(CHICOTE_RULES).toMatch(/chicote_ele_nela[^.]*ELE/);
    expect(CHICOTE_RULES).toMatch(/chicote_ela_nele[^.]*ELA/);
    expect(CHICOTE_RULES).toMatch(/LEVES/);
    expect(CHICOTE_RULES).toMatch(/para na hora se um pedir/);
    expect(CHICOTE_RULES).toMatch(/Sem dor como objetivo/);
    expect(CHICOTE_RULES).toMatch(/sem humilhação de verdade/);
    expect(CHICOTE_RULES).toMatch(/sem marcas/);
    expect(CHICOTE_RULES).toMatch(/sem amarrar/);
    expect(GUIDED_SAFETY).toMatch(/tapas fortes/); // a proibição original continua
    expect(GUIDED_SAFETY).toMatch(/Bater só existe no brinquedo "chicote \/ palmada"/);
    const p = buildGuidedPoolLinesPrompt({ level: 2, kinds: ["brinquedo"] });
    const text = p.messages.map((m) => m.content).join("\n");
    expect(text).toContain("chicote_ele_nela");
    expect(text).toContain("chicote_ela_nele");
    expect(text).toMatch(/consentimento|adultos/i);
    const schema = p.jsonSchema.schema as { properties: { toys: { required: string[] } } };
    expect(schema.properties.toys.required).toEqual(expect.arrayContaining(["chicote_ele_nela", "chicote_ela_nele"]));
  });
});

// Plano ---------------------------------------------------------------------------------------------------
let seq = 0;
const line = (o: Partial<CatalogLine> & Pick<CatalogLine, "kind" | "level">): CatalogLine => {
  seq++;
  return { id: `l${seq}`, actId: null, toy: null, text: `fala ${seq}`, audioPath: `linhas/l${seq}.mp3`, audioSeconds: 5, position: seq, ...o };
};
const act = (o: Partial<CatalogAct> & Pick<CatalogAct, "id" | "phase" | "category">): CatalogAct => ({
  slug: o.id, name: `Ato ${o.id}`, furniture: [], tags: [], toys: [], requiredToy: null, minSeconds: 180, maxSeconds: 300, imagePath: `atos/${o.id}.webp`, position: 0, ...o,
});

function catalog(): GuidedCatalog {
  seq = 0;
  const acts: CatalogAct[] = [
    ...[1, 2, 3, 4, 5, 6].map((n) => act({ id: `w${n}`, phase: "aquecimento", category: "aquecimento", minSeconds: 45, maxSeconds: 90, position: n * 10 })),
    ...rows.filter((r) => r.category === "exibicao").map((r) => act({ id: r.slug, phase: "ato", category: "exibicao", tags: r.tags, toys: r.toys, minSeconds: r.min, maxSeconds: r.max, position: r.position })),
    act({ id: "mastur", phase: "ato", category: "masturbacao", tags: ["masturbacao_mutua"], position: 100 }),
    act({ id: "oral1", phase: "ato", category: "oral", tags: ["oral_nela"], position: 110 }),
    act({ id: "oral3", phase: "ato", category: "oral", tags: ["oral_nele"], position: 130 }),
    act({ id: "oral69", phase: "ato", category: "oral", tags: ["69", "oral_nela", "oral_nele"], position: 140 }),
    act({ id: "de-quatro", phase: "ato", category: "posicao", tags: ["de_quatro"], toys: ["vibrador", "chicote_ele_nela"], position: 250 }),
    act({ id: "cavalgada", phase: "ato", category: "posicao", tags: ["ela_por_cima"], toys: ["vibrador", "chicote_ela_nele"], position: 230 }),
    ...[0, 1, 2, 3, 4].map((i) => act({ id: `pos${i}`, phase: "ato", category: "posicao", position: 300 + i * 10 })),
    act({ id: "anal", phase: "ato", category: "anal", tags: ["anal"], position: 410 }),
    ...rows.filter((r) => r.category === "anal").map((r) => act({ id: r.slug, phase: "ato", category: "anal", tags: r.tags, toys: r.toys, minSeconds: r.min, maxSeconds: r.max, position: r.position })),
    act({ id: "f1", phase: "final", category: "final", minSeconds: 60, maxSeconds: 120, position: 310 }),
  ];
  const lines: CatalogLine[] = [];
  for (const level of [1, 2] as const) {
    lines.push(line({ kind: "intro", level, audioSeconds: 12 }), line({ kind: "transicao", level, audioSeconds: 5 }), line({ kind: "transicao", level, audioSeconds: 6 }));
    for (let i = 0; i < 12; i++) lines.push(line({ kind: "continuar", level, audioSeconds: 3 + (i % 3) }));
    for (const toy of ["chicote_ele_nela", "chicote_ela_nele", "vibrador"]) for (let i = 0; i < 2; i++) lines.push(line({ kind: "brinquedo", level, toy, text: `toy ${toy} ${i}`, audioSeconds: 4 }));
    for (const a of acts) {
      lines.push(line({ kind: "instrucao", level, actId: a.id, audioSeconds: 18 }));
      for (let i = 0; i < 4; i++) lines.push(line({ kind: "incentivo", level, actId: a.id, audioSeconds: 5 }));
    }
  }
  return { acts, lines, music: [] };
}

const opts = (o: Partial<GuidedOptions> = {}): GuidedOptions => ({ ...DEFAULT_GUIDED_OPTIONS, ...o });
const SEEDS = Array.from({ length: 150 }, (_, i) => i + 1);
const actSegs = (p: GuidedPlan) => p.segments.filter((s) => s.kind === "ato");
const ids = (p: GuidedPlan) => actSegs(p).map((s) => s.actId!);
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / (xs.length || 1);
const plansFor = (minutes: 15 | 30 | 45, o: Partial<GuidedOptions> = {}) => SEEDS.map((seed) => buildGuidedPlan(catalog(), opts({ minutes, ...o }), seededRandom(seed)));

describe("plano com o catálogo novo", () => {
  it("restrição exibicao tira os dois atos; sem ela, uma exibição entra já em 15 min, antes da masturbação", () => {
    for (const p of plansFor(15, { exclude: ["exibicao"] })) expect(ids(p).some((id) => id.endsWith("se-exibe"))).toBe(false);
    for (const p of plansFor(15, { exclude: [] })) {
      const list = ids(p);
      const exib = list.filter((id) => id.endsWith("se-exibe"));
      expect(exib.length).toBeGreaterThanOrEqual(1);
      expect(list.indexOf(exib[0])).toBeLessThan(list.indexOf("mastur"));
    }
  });

  it("anal e anal_ele: por padrão nenhum ato anal; só anal_ele desmarcado mantém só o anal nela; só anal desmarcado... não libera o dele", () => {
    const anyAnal = (p: GuidedPlan) => ids(p).filter((id) => ["anal", "masturba-e-massageia-a-prostata", "fio-terra"].includes(id));
    for (const p of plansFor(45)) expect(anyAnal(p)).toEqual([]);
    for (const p of plansFor(45, { exclude: ["anal_ele"] })) expect(anyAnal(p).every((id) => id === "anal")).toBe(true);
    // Exclui "anal" (qualquer): nada anal, mesmo com anal_ele liberado.
    for (const p of plansFor(45, { exclude: ["anal"] })) expect(anyAnal(p)).toEqual([]);
    const free = plansFor(45, { exclude: [] });
    for (const p of free) {
      const a = anyAnal(p);
      expect(a.length).toBeGreaterThanOrEqual(1);
      // Anais por último, depois das posições.
      const cats = ids(p).map((id) => catalog().acts.find((x) => x.id === id)!.category);
      expect(cats.join(",")).toMatch(/(posicao,)+anal(,anal)*$|anal(,anal)*$/);
    }
    expect(free.some((p) => ids(p).includes("fio-terra"))).toBe(true);
    expect(free.some((p) => ids(p).includes("masturba-e-massageia-a-prostata"))).toBe(true);
  });

  it("ordem das categorias exibição -> masturbação -> oral -> posição -> anal, final por último, sem repetir ato", () => {
    const acts = catalog().acts;
    for (const minutes of [15, 30, 45] as const) {
      for (const p of plansFor(minutes, { exclude: [] })) {
        const list = ids(p);
        expect(new Set(list).size).toBe(list.length);
        const ranks = list.map((id) => CATEGORY_ORDER.indexOf(acts.find((a) => a.id === id)!.category));
        expect(ranks.every((r) => r >= 0)).toBe(true);
        expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
        expect(p.segments.at(-1)!.kind).toBe("final");
      }
    }
  });

  it("chicote: a fala do brinquedo aparece só nos atos do sentido escolhido; sem escolher, nunca", () => {
    const toyTexts = (p: GuidedPlan) => actSegs(p).flatMap((s) => s.cues.filter((c) => c.kind === "brinquedo").map((c) => ({ actId: s.actId!, text: c.text })));
    for (const p of plansFor(45, { exclude: [], toys: [] })) expect(toyTexts(p)).toEqual([]);
    let seenEle = 0;
    for (const p of plansFor(45, { exclude: [], toys: ["chicote_ele_nela"] })) {
      for (const t of toyTexts(p)) {
        expect(t.text).toContain("chicote_ele_nela");
        expect(t.actId).toBe("de-quatro");
        seenEle++;
      }
    }
    expect(seenEle).toBeGreaterThan(0);
    let seenEla = 0;
    for (const p of plansFor(45, { exclude: [], toys: ["chicote_ela_nele"] })) {
      for (const t of toyTexts(p)) {
        expect(t.text).toContain("chicote_ela_nele");
        expect(t.actId).toBe("cavalgada");
        seenEla++;
      }
    }
    expect(seenEla).toBeGreaterThan(0);
    // Os dois escolhidos: cada ato usa só o do seu sentido.
    for (const p of plansFor(45, { exclude: [], toys: ["chicote_ele_nela", "chicote_ela_nele"] })) {
      for (const t of toyTexts(p)) expect(t.text).toContain(t.actId === "de-quatro" ? "chicote_ele_nela" : "chicote_ela_nele");
    }
  });

  it("determinismo e soma dos segmentos nunca passa da duração (15/30/45 min, catálogo novo)", () => {
    const report: Record<string, unknown> = {};
    for (const minutes of [15, 30, 45] as const) {
      const plans = plansFor(minutes, { exclude: [], toys: ["chicote_ele_nela", "chicote_ela_nele"] });
      for (const p of plans) expect(p.totalSeconds).toBeLessThanOrEqual(minutes * 60);
      const again = buildGuidedPlan(catalog(), opts({ minutes, exclude: [], toys: ["chicote_ele_nela", "chicote_ela_nele"] }), seededRandom(7));
      expect(JSON.stringify(again)).toBe(JSON.stringify(plans[6]));
      const counts = plans.map((p) => actSegs(p).length);
      const secs = plans.flatMap((p) => actSegs(p).map((s) => s.seconds));
      const totals = plans.map((p) => p.totalSeconds);
      report[`${minutes}min`] = { atos: [Math.min(...counts), +mean(counts).toFixed(1), Math.max(...counts)], segAto: [Math.min(...secs), Math.round(mean(secs)), Math.max(...secs)], total: [Math.min(...totals), Math.round(mean(totals)), Math.max(...totals)] };
    }
    if (process.env.GUIDED_SIM) process.stderr.write(`SIM ${JSON.stringify(report)}\n`);
    expect(Math.min(...plansFor(15, { exclude: [] }).map((p) => actSegs(p).length))).toBeGreaterThanOrEqual(4);
  });

  it("padrão (anal excluído) em 15 min: 4 ou mais atos, com exibição, masturbação, oral e posição", () => {
    for (const p of plansFor(15)) {
      const cats = ids(p).map((id) => catalog().acts.find((a) => a.id === id)!.category);
      expect(cats.length).toBeGreaterThanOrEqual(4);
      for (const c of ["exibicao", "masturbacao", "oral", "posicao"]) expect(cats).toContain(c);
    }
  });
});
