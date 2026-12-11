import { describe, expect, it } from "vitest";
import {
  applyRenamesToBible,
  countNamesInUse,
  findNameConflicts,
  namesInUseBlock,
  normalizeFirstName,
  parseNameFix,
  renameInText,
  signatureConflicts,
} from "@/lib/ai/names";

describe("nomes das personagens", () => {
  it("normaliza primeiro nome sem acento e minúsculas", () => {
    expect(normalizeFirstName("Étienne Moreau")).toBe("etienne");
    expect(normalizeFirstName("  BRUNA  ")).toBe("bruna");
  });

  it("conta primeiros nomes e sobrenomes, juntando grafias", () => {
    const u = countNamesInUse([{ name: "Bruna Alves" }, { name: "Bruna Lima" }, { name: "Caio Alves" }], ["Bruna - Lisboa"]);
    expect(u.firsts[0]).toEqual({ name: "Bruna", count: 3 });
    expect(u.surnames[0]).toEqual({ name: "Alves", count: 2 });
  });

  it("bloco respeita o limite e lista os mais usados primeiro", () => {
    const rows = Array.from({ length: 200 }, (_, i) => ({ name: `Nome${String.fromCharCode(97 + (i % 26))}${i} Sob${i}` }));
    const block = namesInUseBlock(countNamesInUse(rows, []), { first: 5, surnames: 2 });
    expect(block).toContain("NOMES JÁ USADOS NO CATÁLOGO");
    const line = block.split("\n").find((l) => l.startsWith("Primeiros nomes"))!;
    expect(line.split(",").length).toBe(5);
    expect(namesInUseBlock({ firsts: [], surnames: [] })).not.toContain("NOMES JÁ USADOS");
    expect(namesInUseBlock({ firsts: [], surnames: [] })).toContain("ÉPOCA");
  });

  it("conflito com o catálogo (com acento) e entre novas, e mesma inicial", () => {
    const existing = [{ name: "Bruna Alves" }, { name: "Étienne Roux" }];
    const r = findNameConflicts([{ name: "Bruna Costa" }, { name: "Etienne Duval" }, { name: "Mathilde Ferraz" }, { name: "Marta Nunes" }, { name: "Giulia Rossi" }, { name: "Giulia Neri" }], existing);
    expect(r.map((c) => [c.name, c.reasons])).toEqual([
      ["Bruna Costa", ["existing"]],
      ["Etienne Duval", ["existing"]],
      ["Marta Nunes", ["initial"]],
      ["Giulia Neri", ["duplicate"]],
    ]);
  });

  it("elenco existente é isento mas reserva nome e inicial", () => {
    const cast = [{ name: "Helena Prado" }];
    const existing = [{ name: "Helena Prado" }];
    expect(findNameConflicts([{ name: "Constança Leal" }], existing, cast)).toEqual([]);
    expect(findNameConflicts([{ name: "Henrique Dias" }], existing, cast)[0].reasons).toEqual(["initial"]);
  });

  it("nomes de época distintos não geram conflito", () => {
    expect(findNameConflicts([{ name: "Mathilde Vasseur" }, { name: "Étienne Duclos" }, { name: "Giulia Bellandi" }], [{ name: "Bruna Alves" }])).toEqual([]);
  });

  it("assinatura repetida", () => {
    expect(signatureConflicts("Bruna", [{ name: "Bruna Alves" }])).toBe(true);
    expect(signatureConflicts("Ottilie", [{ name: "Bruna Alves" }])).toBe(false);
  });

  it("troca o nome em todo o texto da bíblia, só palavras inteiras", () => {
    expect(renameInText("Bruna Alves olhou. Bruna sorriu; Brunada não.", [{ from: "Bruna Alves", to: "Mathilde Ferraz" }])).toBe("Mathilde Ferraz olhou. Mathilde sorriu; Brunada não.");
    const bible = {
      title: "Bruna", synopsis: "Bruna e Caio.", parts: [{ outline: "Bruna chega." }], narrator: "Bruna Alves",
      characters: [{ name: "Bruna Alves", description: "Bruna, 30", visual: "woman" }, { name: "Caio Reis", description: "", visual: "" }],
    };
    applyRenamesToBible(bible, [{ from: "Bruna Alves", to: "Mathilde Ferraz" }]);
    expect(bible.title).toBe("Mathilde");
    expect(bible.parts[0].outline).toBe("Mathilde chega.");
    expect(bible.narrator).toBe("Mathilde Ferraz");
    expect(bible.characters[0].name).toBe("Mathilde Ferraz");
  });

  it("lê a correção e ignora pares inválidos", () => {
    const fix = parseNameFix({ names: [{ old: "bruna alves", new: "Mathilde Ferraz" }, { old: "Zé", new: "X" }, { old: "Bruna Alves", new: "Bruna Alves" }], signature: "Ottilie" }, ["Bruna Alves"]);
    expect(fix.renames).toEqual([{ from: "Bruna Alves", to: "Mathilde Ferraz" }]);
    expect(fix.signature).toBe("Ottilie");
  });
});

import { groupDuplicateFirstNames } from "@/lib/ai/names";
describe("relatório de duplicatas", () => {
  it("agrupa por primeiro nome normalizado, só 2+", () => {
    const r = groupDuplicateFirstNames([
      { id: "1", name: "Bruna Alves", slug: "a", status: "published", stories: 2 },
      { id: "2", name: "bruna Lima", slug: "b", status: "draft", stories: 0 },
      { id: "3", name: "Caio Reis", slug: "c", status: "draft", stories: 1 },
    ]);
    expect(r).toHaveLength(1);
    expect(r[0].count).toBe(2);
    expect(r[0].characters[0].id).toBe("1");
  });
});
