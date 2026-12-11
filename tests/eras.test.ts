import { describe, expect, it } from "vitest";
import {
  AUDIENCE_MIN_AGES,
  ERAS,
  ERA_MESSAGE_KEYS,
  eraBlock,
  eraImageClause,
  normalizeAgeRange,
  normalizeEra,
  parseAgeBound,
  parseAudienceMinAge,
  parseEras,
  parsePeriodFilters,
  setPeriodFilterParams,
  settingWithEra,
} from "@/lib/eras";
import { startGenerationSchema } from "@/lib/ai/generation-form";
import { biblePrompt, partPrompt, sceneImagePrompt, SAFETY_RULES, type Bible, type GenerationSettings } from "@/lib/ai/prompts";
import { buildCoverPrompt } from "@/lib/venice/cover-prompt";
import { buildPortraitPrompt } from "@/lib/venice/portrait-prompt";
import { buildIntimatePrompt, buildIntimateEditPrompt } from "@/lib/venice/intimate-prompt";

const base: GenerationSettings = { targetMinutes: 10, parts: 3, wordsPerPart: 800, intensity: "media", images: false, narration: false, ambient: false, textModel: "m" };
const bible: Bible = {
  title: "T",
  subtitle: "S",
  synopsis: "Sin",
  tags: [],
  setting: "Versalhes, salão do palácio",
  tone: "íntimo",
  characters: [
    { name: "Ana", age: 38, description: "d", visual: "v" },
    { name: "Beto", age: 42, description: "d", visual: "v" },
  ],
  cover_brief: "c",
  cover_alt: "a",
  parts: [1, 2, 3].map((number) => ({ number, outline: `o${number}` })),
};
const text = (m: { content: string }[]) => m.map((x) => x.content).join("\n");

describe("lista de épocas", () => {
  it("tem os 7 códigos e uma chave de mensagem por época", () => {
    expect(ERAS).toEqual(["contemporary", "twentieth", "nineteenth", "eighteenth", "renaissance", "medieval", "ancient"]);
    for (const e of ERAS) expect(ERA_MESSAGE_KEYS[e]).toBe(`eras.${e}`);
  });
  it("normaliza: desconhecido vira contemporary", () => {
    expect(normalizeEra("medieval")).toBe("medieval");
    expect(normalizeEra("futuro")).toBe("contemporary");
    expect(normalizeEra(undefined)).toBe("contemporary");
  });
});

describe("parse dos filtros", () => {
  it("idade: inteiros de 18 a 99; o resto é ignorado", () => {
    expect(parseAgeBound("18")).toBe(18);
    expect(parseAgeBound("99")).toBe(99);
    expect(parseAgeBound(" 40 ")).toBe(40);
    for (const bad of ["17", "100", "abc", "", "4.5", "-30", "1e2", undefined, null, NaN, 40.5]) expect(parseAgeBound(bad)).toBeUndefined();
  });
  it("faixa invertida troca os limites; um limite só vale", () => {
    expect(normalizeAgeRange("50", "30")).toEqual({ ageMin: 30, ageMax: 50 });
    expect(normalizeAgeRange("35", "x")).toEqual({ ageMin: 35 });
    expect(normalizeAgeRange(undefined, "60")).toEqual({ ageMax: 60 });
    expect(normalizeAgeRange("5", "200")).toEqual({});
  });
  it("público-alvo: só 30, 40 ou 50", () => {
    expect(AUDIENCE_MIN_AGES).toEqual([30, 40, 50]);
    expect(parseAudienceMinAge("40")).toBe(40);
    expect(parseAudienceMinAge(50)).toBe(50);
    for (const bad of ["35", "18", "", "abc", 60, null, undefined]) expect(parseAudienceMinAge(bad)).toBeNull();
  });
  it("épocas: lista ou vírgulas, sem repetir, só as válidas, na ordem de ERAS", () => {
    expect(parseEras("medieval,eighteenth,medieval,xx")).toEqual(["eighteenth", "medieval"]);
    expect(parseEras(["ancient", "contemporary", 3])).toEqual(["contemporary", "ancient"]);
    expect(parseEras(undefined)).toEqual([]);
  });
  it("parsePeriodFilters lê idade_min, idade_max, publico e epocas de searchParams", () => {
    expect(parsePeriodFilters({ idade_min: "40", idade_max: "60", publico: "40", epocas: "eighteenth,medieval" })).toEqual({
      ageMin: 40,
      ageMax: 60,
      audience: 40,
      eras: ["eighteenth", "medieval"],
    });
    expect(parsePeriodFilters({ idade_min: ["30", "40"], epocas: ["ancient", "xx"] })).toEqual({ ageMin: 30, eras: ["ancient"] });
    expect(parsePeriodFilters({ idade_min: "10", publico: "35", epocas: "xx" })).toEqual({});
    expect(parsePeriodFilters({})).toEqual({});
  });
  it("setPeriodFilterParams escreve só o que está ativo", () => {
    const p = new URLSearchParams();
    setPeriodFilterParams(p, { ageMin: 30, audience: 50, eras: ["renaissance", "ancient"] });
    expect(p.toString()).toBe("idade_min=30&publico=50&epocas=renaissance%2Cancient");
    expect(setPeriodFilterParams(new URLSearchParams(), {})).toBeUndefined();
  });
});

describe("eraBlock (texto)", () => {
  it("contemporânea e sem público-alvo: vazio (prompts de sempre não mudam)", () => {
    expect(eraBlock(undefined)).toBe("");
    expect(eraBlock("contemporary")).toBe("");
    expect(eraBlock("contemporary", null)).toBe("");
  });
  it("em época: anacronismo, tratamento formal, cidade real da época e regras de segurança reforçadas", () => {
    for (const era of ERAS.filter((e) => e !== "contemporary")) {
      const b = eraBlock(era);
      expect(b).toMatch(/SEM anacronismo/);
      expect(b).toMatch(/tratamento formal/);
      expect(b).toMatch(/REAL e reconhecível DA ÉPOCA/);
      expect(b).toMatch(/NUNCA use reis, rainhas, nobres ou figuras históricas reais/);
      expect(b).toMatch(/21 anos ou mais/);
      expect(b).toMatch(/consentimento é explícito/);
      expect(b).toMatch(/NUNCA erotize casamento forçado/);
      expect(b).toMatch(/NUNCA romantize escravidão/);
    }
    expect(eraBlock("eighteenth")).toMatch(/300 anos/);
  });
  it("público-alvo 40+/50+ muda personagens e ritmo, não a intensidade", () => {
    const b = eraBlock("contemporary", 50);
    expect(b).toMatch(/50 anos ou mais/);
    expect(b).toMatch(/desejo sem pressa/);
    expect(b).toMatch(/a intensidade, os atos e as regras de segurança continuam iguais/);
    expect(eraBlock("contemporary", 35)).toBe("");
  });
});

describe("prompts de texto", () => {
  const withEra: GenerationSettings = { ...base, era: "eighteenth", audienceMinAge: 40 };
  it("a bíblia leva o bloco de época e as SAFETY_RULES intactas", () => {
    const t = text(biblePrompt("Tema qualquer longo", "", withEra, ["media"]));
    expect(t).toContain("Época: século XVIII");
    expect(t).toContain("Público-alvo: leitoras e leitores de 40");
    expect(t).toContain(SAFETY_RULES);
    expect(t).toContain("cidade real");
  });
  it("TODA parte leva o bloco de época", () => {
    for (const n of [1, 2, 3]) expect(text(partPrompt(bible, withEra, n, [], ""))).toContain("Época: século XVIII");
  });
  it("sem época nem público-alvo, o prompt de sempre não ganha o bloco", () => {
    expect(text(biblePrompt("Tema qualquer longo", "", base, ["media"]))).not.toMatch(/Época:|Público-alvo:/);
    expect(text(partPrompt(bible, base, 1, [], ""))).not.toMatch(/Época:|Público-alvo:/);
  });
});

describe("prompts de imagem (inglês, sem texto explícito)", () => {
  it("contemporânea: nada muda", () => {
    expect(eraImageClause("contemporary")).toBe("");
    expect(settingWithEra("Paris, a flat", "contemporary")).toBe("Paris, a flat");
    expect(buildCoverPrompt({ title: "T", brief: "b", tags: [] })).toBe(buildCoverPrompt({ title: "T", brief: "b", tags: [], era: "contemporary" }));
  });
  it("capa, cena, avatar e íntimas levam a época sem objetos modernos", () => {
    expect(buildCoverPrompt({ title: "T", brief: "b", tags: [], era: "eighteenth" })).toMatch(/18th century[\s\S]*candle[\s\S]*no modern objects/);
    const scene = sceneImagePrompt("a ballroom", { characters: [{ name: "Ana", visual: "dark hair" }], setting: "Versailles", era: "eighteenth" });
    expect(scene).toMatch(/Period: 18th century/);
    expect(scene).toMatch(/no modern objects/);
    expect(buildPortraitPrompt({ kind: "individual", name: "Ana", visual: "dark hair", age: 35, era: "medieval" })).toMatch(/medieval/);
    const setting = settingWithEra("Venice, a palazzo", "renaissance");
    expect(setting).toMatch(/^15th-17th century setting/);
    expect(buildIntimatePrompt({ scene: "two lovers by candlelight", setting, subjects: [] })).toMatch(/15th-17th century/);
    expect(buildIntimateEditPrompt({ scene: "two lovers by candlelight", setting, subjects: [], format: "wide" })).toMatch(/15th-17th century/);
  });
  it("nenhuma frase de imagem traz termo explícito", () => {
    for (const era of ERAS) {
      const t = `${eraImageClause(era)} ${settingWithEra("x", era)}`;
      expect(t).not.toMatch(/sex|nude|naked|genital|penetrat|explicit|fluid/i);
    }
  });
  it("estilo gouache e regras de segurança seguem nas imagens de época", () => {
    const scene = sceneImagePrompt("a ballroom", { characters: [{ name: "Ana", visual: "dark hair" }], setting: "Versailles", era: "nineteenth" });
    expect(scene).toMatch(/Gouache illustration/);
    expect(scene).toMatch(/clearly adults/);
  });
});

describe("formulário Gerar com IA", () => {
  const form = { theme: "Um baile na corte de Versalhes", minutes: 10, intensity: "media" };
  it("época padrão contemporary e público-alvo opcional", () => {
    const d = startGenerationSchema.parse(form);
    expect(d.era).toBe("contemporary");
    expect(d.audience_min_age).toBeUndefined();
    const e = startGenerationSchema.parse({ ...form, era: "eighteenth", audience_min_age: "50" });
    expect(e.era).toBe("eighteenth");
    expect(e.audience_min_age).toBe(50);
    expect(startGenerationSchema.parse({ ...form, era: "", audience_min_age: "" })).toMatchObject({ era: "contemporary" });
  });
  it("recusa época e público-alvo inválidos", () => {
    expect(startGenerationSchema.safeParse({ ...form, era: "futuro" }).success).toBe(false);
    expect(startGenerationSchema.safeParse({ ...form, audience_min_age: "35" }).success).toBe(false);
  });
});
