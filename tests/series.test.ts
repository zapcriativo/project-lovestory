import { describe, expect, it } from "vitest";
import { locateInSeries, numberVisibleParts, positionsFor } from "@/lib/series";
import { startGenerationSchema } from "@/lib/ai/generation-form";

const ids = ["a", "b", "c", "d"];

describe("locateInSeries (Parte X de N só com histórias lançadas)", () => {
  it("série toda lançada: posição, total e vizinhas", () => {
    const all = new Set(ids);
    expect(locateInSeries(ids, all, "a")).toEqual({ part: 1, total: 4, previousId: null, nextId: "b", previousPart: null, nextPart: 2 });
    expect(locateInSeries(ids, all, "c")).toEqual({ part: 3, total: 4, previousId: "b", nextId: "d", previousPart: 2, nextPart: 4 });
    expect(locateInSeries(ids, all, "d")).toEqual({ part: 4, total: 4, previousId: "c", nextId: null, previousPart: 3, nextPart: null });
  });

  it("histórias não lançadas não contam nem viram vizinhas", () => {
    // b em rascunho e d agendada: só a e c são liberadas
    const visible = new Set(["a", "c"]);
    expect(locateInSeries(ids, visible, "a")).toEqual({ part: 1, total: 2, previousId: null, nextId: "c", previousPart: null, nextPart: 2 });
    expect(locateInSeries(ids, visible, "c")).toEqual({ part: 2, total: 2, previousId: "a", nextId: null, previousPart: 1, nextPart: null });
  });

  it("a história atual sempre conta, mesmo ainda não lançada (admin abrindo um rascunho)", () => {
    const visible = new Set(["a", "c"]);
    expect(locateInSeries(ids, visible, "b")).toEqual({ part: 2, total: 3, previousId: "a", nextId: "c", previousPart: 1, nextPart: 3 });
  });

  it("história fora da série: null; série de uma só história: sem vizinhas", () => {
    expect(locateInSeries(ids, new Set(ids), "x")).toBeNull();
    expect(locateInSeries(["a"], new Set(["a"]), "a")).toEqual({ part: 1, total: 1, previousId: null, nextId: null, previousPart: null, nextPart: null });
  });
});

describe("numberVisibleParts", () => {
  it("numera só as visíveis, na ordem recebida (as posições gravadas podem ter lacunas)", () => {
    const parts = numberVisibleParts(ids.map((id) => ({ id })), new Set(["b", "d"]));
    expect(parts.map((p) => [p.part, p.item.id])).toEqual([
      [1, "b"],
      [2, "d"],
    ]);
  });
});

describe("positionsFor", () => {
  it("posições consecutivas a partir de 1 e sem repetidos", () => {
    expect(positionsFor(["x", "y", "z"])).toEqual([
      { story_id: "x", position: 1 },
      { story_id: "y", position: 2 },
      { story_id: "z", position: 3 },
    ]);
    expect(positionsFor(["x", "y", "x"]).map((p) => p.story_id)).toEqual(["x", "y"]);
    expect(positionsFor([])).toEqual([]);
  });
});

describe("categoryIds no formulário de geração", () => {
  const base = { theme: "Um reencontro em Paraty, dez anos depois.", minutes: "10", intensity: "media", castIds: [] };
  const id = "8c3b1a6e-5f55-4f0e-9a43-0d1f1d3b9a10";

  it("aceita uuids e assume vazio quando ausente", () => {
    expect(startGenerationSchema.parse({ ...base, categoryIds: [id] }).categoryIds).toEqual([id]);
    expect(startGenerationSchema.parse(base).categoryIds).toEqual([]);
  });

  it("rejeita id malformado e excesso", () => {
    expect(startGenerationSchema.safeParse({ ...base, categoryIds: ["não-é-uuid"] }).success).toBe(false);
    const many = Array.from({ length: 11 }, (_, i) => `8c3b1a6e-5f55-4f0e-9a43-0d1f1d3b9a${String(i).padStart(2, "0")}`);
    expect(startGenerationSchema.safeParse({ ...base, categoryIds: many }).success).toBe(false);
  });
});
