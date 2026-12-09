import { describe, expect, it } from "vitest";
import { startGenerationSchema } from "@/lib/ai/generation-form";
import { biblePrompt, partPrompt, type GenerationSettings } from "@/lib/ai/prompts";
import { MAX_CHOSEN_TAGS, mergeStoryTagIds } from "@/lib/ai/tags";

const base = { theme: "Um reencontro em Paraty, dez anos depois.", minutes: "10", intensity: "media", castIds: [] };
const settings: GenerationSettings = { targetMinutes: 10, parts: 1, wordsPerPart: 1500, intensity: "media", images: false, narration: false, ambient: false, textModel: "m" };
const all = ["hetero", "safico", "reencontro", "media"];

describe("tagSlugs no formulário", () => {
  it("aceita slugs válidos e assume vazio quando ausente", () => {
    expect(startGenerationSchema.parse({ ...base, tagSlugs: ["hetero", "reencontro"] }).tagSlugs).toEqual(["hetero", "reencontro"]);
    expect(startGenerationSchema.parse(base).tagSlugs).toEqual([]);
  });
  it("rejeita slug malformado e excesso", () => {
    expect(startGenerationSchema.safeParse({ ...base, tagSlugs: ["Hétero!"] }).success).toBe(false);
    expect(startGenerationSchema.safeParse({ ...base, tagSlugs: Array.from({ length: MAX_CHOSEN_TAGS + 1 }, (_, i) => `t${i}`) }).success).toBe(false);
  });
});

describe("biblePrompt com tags escolhidas", () => {
  it("sem tags escolhidas não inclui o bloco", () => {
    expect(biblePrompt("t", "", settings, all)[1].content).not.toContain("Tags escolhidas pelo editor");
  });
  it("com tags, exige refletir e manter; ignora slug fora da lista", () => {
    const c = biblePrompt("t", "", { ...settings, tagSlugs: ["hetero", "reencontro", "fantasma"] }, all)[1].content;
    expect(c).toContain("Tags escolhidas pelo editor — a história deve refletir: hetero, reencontro.");
    expect(c).not.toContain("fantasma");
    expect(c).toContain("nunca remover");
  });
  it("mantém as regras de segurança", () => {
    expect(biblePrompt("t", "", { ...settings, tagSlugs: ["hetero"] }, all)[0].content).toContain("18");
  });
});

describe("mergeStoryTagIds", () => {
  const tags = [
    { id: "1", slug: "hetero", kind: "representation" },
    { id: "2", slug: "safico", kind: "representation" },
    { id: "3", slug: "reencontro", kind: "style" },
    { id: "4", slug: "leve", kind: "intensity" },
    { id: "5", slug: "media", kind: "intensity" },
  ];
  it("une escolhidas, IA e intensidade do formulário", () => {
    expect(mergeStoryTagIds(tags, { intensity: "media", chosen: ["hetero"], fromAi: ["reencontro", "leve"] })).toEqual(["1", "3", "5"]);
  });
  it("mantém as escolhidas mesmo que a IA não devolva nada", () => {
    expect(mergeStoryTagIds(tags, { intensity: "leve", chosen: ["safico"], fromAi: [] })).toEqual(["2", "4"]);
  });
  it("sem escolhidas: comportamento antigo", () => {
    expect(mergeStoryTagIds(tags, { intensity: "media", fromAi: ["hetero"] })).toEqual(["1", "5"]);
  });
});

describe("regra de cidade real famosa", () => {
  it("a bíblia exige cidade real nomeada, respeita a do editor e mantém as regras de segurança", () => {
    const [sys, user] = biblePrompt("t", "Em Paraty.", settings, all);
    expect(user.content).toContain("CIDADE REAL, de fama internacional");
    expect(user.content).toContain("RESPEITE a do editor");
    expect(user.content).toContain("gírias regionais");
    expect(user.content).toContain("pessoas reais");
    expect(sys.content).toContain("adultos");
  });
  it("a escrita das partes repete a regra", () => {
    const bible = { title: "T", subtitle: "", synopsis: "", tags: [], setting: "Lisboa", tone: "x", art_direction: "", characters: [], cover_brief: "", cover_alt: "", parts: [{ number: 1, outline: "o" }] };
    const c = partPrompt(bible as never, settings, 1, [], "")[1].content;
    expect(c).toContain("CIDADE REAL");
  });
});
