import { describe, expect, it } from "vitest";
import { countryFlag, countryLabel, countryOptions } from "@/lib/format";
import { buildPortraitPrompt } from "@/lib/venice/portrait-prompt";
import { COVER_NEGATIVE_PROMPT } from "@/lib/venice/cover-prompt";
import { SAFETY_RULES, bibleSchema, biblePrompt, type GenerationSettings } from "@/lib/ai/prompts";
import { UNDERAGE_ERROR, formatExistingCast, nextFreeSlug, reconcileCast, slugify, type CastCharacter } from "@/lib/ai/cast";

const settings: GenerationSettings = { targetMinutes: 15, parts: 2, wordsPerPart: 1125, intensity: "media", images: false, narration: false, ambient: false };

const helena: CastCharacter = {
  id: "a", slug: "helena", name: "Helena", age: 34, origin: "BR",
  personality: "Controlada e orgulhosa.", visual: "Woman, red curly hair, round glasses",
  stories: [{ title: "A mesma chuva", synopsis: "Dez anos depois,\n duas ex-namoradas." }],
  coupleName: "Helena & Marina",
};
const marina: CastCharacter = { ...helena, id: "b", slug: "marina", name: "Marina", age: 33, visual: "Woman, long black hair", stories: [] };

const ai = (over: Record<string, unknown> = {}) => ({ name: "Paula", age: 30, description: "Dona da pousada.", visual: "woman, brown bob", existing_slug: null, ...over });

describe("países", () => {
  it("rótulo em português e bandeira por ISO-2", () => {
    expect(countryLabel("BR")).toBe("Brasil");
    expect(countryFlag("BR")).toBe("🇧🇷");
    expect(countryFlag("FR")).toBe("🇫🇷");
  });
  it("códigos fora da lista mantêm o código; inválidos viram vazio", () => {
    expect(countryLabel("LU")).toBe("LU");
    expect(countryFlag("LU")).toBe("🇱🇺");
    expect(countryLabel(null)).toBe("");
    expect(countryLabel("brasil")).toBe("");
    expect(countryFlag("")).toBe("");
  });
  it("opções ordenadas por nome", () => {
    const labels = countryOptions().map((o) => o.label);
    expect(labels).toEqual([...labels].sort((a, b) => a.localeCompare(b, "pt-BR")));
    expect(countryOptions().find((o) => o.code === "PT")?.flag).toBe("🇵🇹");
  });
});

describe("retrato (portrait prompt)", () => {
  it("individual: busto 1:1, adulta, sem nudez", () => {
    const p = buildPortraitPrompt({ kind: "individual", name: "Lia", age: 29, visual: "Black woman, curly hair" });
    expect(p).toContain("1:1");
    expect(p).toContain("29-year-old adult");
    expect(p).toContain("Black woman, curly hair");
    expect(p).toMatch(/no nudity/i);
    expect(p).toMatch(/No text/);
    expect(p).not.toContain("Vertical book cover");
  });
  it("casal: as duas pessoas juntas", () => {
    const p = buildPortraitPrompt({
      kind: "couple", name: "Helena & Marina",
      members: [{ name: "Helena", age: 34, visual: "red hair" }, { name: "Marina", age: 33, visual: "black hair" }],
    });
    expect(p).toContain("two adults together");
    expect(p).toContain("Helena");
    expect(p).toContain("black hair");
  });
  it("reaproveita o negativo das capas (bloqueia nudez e menores)", () => {
    expect(COVER_NEGATIVE_PROMPT).toMatch(/nudity/);
    expect(COVER_NEGATIVE_PROMPT).toMatch(/minors/);
  });
});

describe("biblePrompt com elenco existente", () => {
  it("sem elenco, segue pedindo 2 a 4 personagens e mantém as regras de segurança", () => {
    const [system, user] = biblePrompt("tema qualquer", "", settings, ["safico"]);
    expect(system.content).toContain(SAFETY_RULES);
    expect(user.content).not.toContain("Elenco existente");
    expect(user.content).toContain("2 a 4 personagens");
  });
  it("com elenco, envia slug, personalidade, visual e novelinhas anteriores", () => {
    const [system, user] = biblePrompt("continuação", "", settings, ["safico"], [helena, marina]);
    expect(system.content).toContain(SAFETY_RULES);
    expect(user.content).toContain('slug="helena"');
    expect(user.content).toContain("Controlada e orgulhosa.");
    expect(user.content).toContain("Woman, red curly hair, round glasses");
    expect(user.content).toContain('"A mesma chuva" — Dez anos depois, duas ex-namoradas.');
    expect(user.content).toContain('casal "Helena & Marina"');
    expect(user.content).toContain("origem: Brasil");
    expect(user.content).toContain("existing_slug");
  });
  it("elenco maior que 4 amplia o teto de personagens", () => {
    const cast = ["a", "b", "c", "d", "e"].map((s) => ({ ...helena, slug: s, id: s }));
    expect(biblePrompt("x", "", settings, [], cast)[1].content).toContain("2 a 5 personagens");
  });
  it("o esquema exige existing_slug (string ou null)", () => {
    const item = (bibleSchema.schema.properties.characters as { items: { required: string[]; properties: Record<string, { type: unknown }> } }).items;
    expect(item.required).toContain("existing_slug");
    expect(item.properties.existing_slug.type).toEqual(["string", "null"]);
  });
  it("formatExistingCast avisa quando não há novelinhas", () => {
    expect(formatExistingCast([{ ...marina, coupleName: null }])).toContain("ainda sem novelinhas publicadas");
  });
});

describe("reconcileCast", () => {
  it("vincula a existente com o visual do banco e marca as novas como new", () => {
    const { assignments, characters } = reconcileCast(
      [ai({ name: "Helen", age: 40, visual: "invented look", existing_slug: "helena" }), ai({ name: "Marina", existing_slug: "marina" }), ai()],
      [helena, marina],
    );
    expect(assignments.map((a) => a.type)).toEqual(["existing", "existing", "new"]);
    expect(characters[0]).toMatchObject({ name: "Helena", age: 34, visual: "Woman, red curly hair, round glasses", existing_slug: "helena" });
    expect(assignments[2].role).toBe("supporting");
  });
  it("existing_slug fora do elenco vira personagem nova", () => {
    const { assignments } = reconcileCast([ai({ existing_slug: "fantasma" }), ai({ name: "Rita" })], []);
    expect(assignments.every((a) => a.type === "new")).toBe(true);
    expect(assignments.map((a) => a.role)).toEqual(["protagonist", "protagonist"]);
  });
  it("erra se alguém do elenco escolhido ficou de fora", () => {
    expect(() => reconcileCast([ai({ existing_slug: "helena" }), ai()], [helena, marina])).toThrow(/Marina/);
  });
  it("rejeita menor de idade e idade inválida, inclusive em nova personagem", () => {
    expect(() => reconcileCast([ai({ age: 17 })], [])).toThrow(UNDERAGE_ERROR);
    expect(() => reconcileCast([ai({ age: 15, existing_slug: "helena" })], [helena])).toThrow(UNDERAGE_ERROR);
    expect(() => reconcileCast([ai({ age: undefined })], [])).toThrow(UNDERAGE_ERROR);
  });
  it("aceita 18 anos", () => {
    expect(() => reconcileCast([ai({ age: 18 }), ai({ name: "Rita", age: 18 })], [])).not.toThrow();
  });
});

describe("slugs", () => {
  it("slugify tira acentos e símbolos", () => {
    expect(slugify("Júlia & Zoé!")).toBe("julia-zoe");
    expect(slugify("???", "personagem")).toBe("personagem");
  });
  it("nextFreeSlug sufixa até achar livre", () => {
    expect(nextFreeSlug("lia", new Set())).toBe("lia");
    expect(nextFreeSlug("lia", new Set(["lia", "lia-2"]))).toBe("lia-3");
  });
});
