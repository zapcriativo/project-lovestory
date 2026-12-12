import { describe, expect, it } from "vitest";
import { startGenerationSchema } from "@/lib/ai/generation-form";
import {
  APPEARANCE_FIDELITY,
  ETHNICITY_GROUPS,
  ETHNICITY_IDS,
  appearanceVarietyBlock,
  ethnicitiesForJob,
  ethnicityBlock,
  normalizeEthnicities,
} from "@/lib/ai/ethnicity";
import { biblePrompt, SAFETY_RULES, type GenerationSettings } from "@/lib/ai/prompts";
import { coverPromptFor } from "@/lib/ai/pipeline";
import { buildPortraitPrompt } from "@/lib/venice/portrait-prompt";

const settings: GenerationSettings = { targetMinutes: 10, parts: 1, wordsPerPart: 1500, intensity: "media", images: false, narration: false, ambient: false, textModel: "m" };
const form = { theme: "Um reencontro em Paraty, dez anos depois.", minutes: "10", intensity: "media" };
const bible = (s: GenerationSettings) => biblePrompt("t", "", s, ["hetero", "media"])[1].content;

describe("catálogo de etnia e cabelo", () => {
  it("tem os grupos ethnicity e hair, com ids únicos e textos preenchidos", () => {
    expect(ETHNICITY_GROUPS.map((g) => g.id)).toEqual(["ethnicity", "hair"]);
    const ids = ETHNICITY_GROUPS.flatMap((g) => g.options.map((o) => o.id));
    expect(new Set(ids).size).toBe(ids.length);
    expect(ETHNICITY_IDS.size).toBe(ids.length);
    for (const g of ETHNICITY_GROUPS) {
      expect(g.label).toBeTruthy();
      for (const o of g.options) {
        expect(o.id).toMatch(/^[a-z]+(-[a-z]+)*$/);
        expect(o.label.length).toBeGreaterThan(2);
        expect(o.prompt.length).toBeGreaterThan(5);
      }
    }
  });

  it("normalizeEthnicities remove duplicados e desconhecidos e segue a ordem do catálogo", () => {
    expect(normalizeEthnicities(["loiro", "negra", "negra", "xyz", " asiatica "])).toEqual(["negra", "asiatica", "loiro"]);
    expect(normalizeEthnicities([])).toEqual([]);
    expect(normalizeEthnicities(undefined)).toEqual([]);
  });

  it("ethnicitiesForJob ignora tudo com elenco existente", () => {
    expect(ethnicitiesForJob(["negra", "loiro"], [])).toEqual(["negra", "loiro"]);
    expect(ethnicitiesForJob(["negra", "loiro"], ["00000000-0000-4000-8000-000000000000"])).toEqual([]);
    expect(ethnicitiesForJob(["xyz"], [])).toEqual([]);
  });
});

describe("campo ethnicities no formulário", () => {
  it("normaliza, descarta desconhecidos em silêncio e assume vazio", () => {
    expect(startGenerationSchema.parse({ ...form, ethnicities: ["cacheado", "latina", "xyz"] }).ethnicities).toEqual(["latina", "cacheado"]);
    expect(startGenerationSchema.parse(form).ethnicities).toEqual([]);
    expect(startGenerationSchema.safeParse({ ...form, ethnicities: ["xyz"] }).success).toBe(true);
  });
});

describe("ethnicityBlock", () => {
  it("é vazio sem ids válidos", () => {
    expect(ethnicityBlock([])).toBe("");
    expect(ethnicityBlock(["xyz"])).toBe("");
    expect(ethnicityBlock(undefined)).toBe("");
  });
  it("com uma etnia, vale para todas as novas; deixa claro que é só aparência", () => {
    const b = ethnicityBlock(["negra", "loiro"]);
    expect(b).toMatch(/todas as personagens novas são pessoas negras/);
    expect(b).toMatch(/cabelo loiro/);
    expect(b).toMatch(/estereótipos de comportamento, profissão, classe social ou papel sexual/);
    expect(b).toMatch(/elenco existente mantêm/);
  });
  it("com várias etnias, distribui e proíbe que todas tenham a mesma", () => {
    const b = ethnicityBlock(["negra", "asiatica", "ruivo", "grisalho"]);
    expect(b).toMatch(/distribua entre as personagens novas estas opções, sem que todas tenham a mesma/);
    expect(b).toContain("pessoas negras");
    expect(b).toContain("pessoas asiáticas");
    expect(b).toMatch(/cabelo ruivo/);
    expect(b).toMatch(/cabelo grisalho/);
  });
});

describe("prompt da bíblia", () => {
  it("inclui o bloco de etnia/cabelo só com settings.ethnicities, sem concatenar ao contexto", () => {
    const [, user] = biblePrompt("t", "contexto do editor", { ...settings, ethnicities: ["negra", "cacheado"] }, ["media"]);
    expect(user.content).toContain("Aparência das personagens NOVAS (escolhida pelo editor; obrigatória)");
    expect(user.content).toContain("pessoas negras");
    expect(user.content).toContain("Contexto e orientações do editor: contexto do editor\n");
    expect(bible(settings)).not.toContain("escolhida pelo editor; obrigatória");
  });
  it("ignora ethnicities se houver elenco existente (defesa extra) e na reescrita de texto", () => {
    expect(bible({ ...settings, castIds: ["00000000-0000-4000-8000-000000000000"], ethnicities: ["negra"] })).not.toContain("escolhida pelo editor; obrigatória");
    expect(bible({ ...settings, regenerateText: { instruction: "" }, ethnicities: ["negra"] })).not.toContain("escolhida pelo editor; obrigatória");
  });
  it("a regra de variedade de aparência vale por padrão (sem tags) e some na reescrita de texto", () => {
    expect(bible(settings)).toContain(appearanceVarietyBlock());
    expect(bible(settings)).toMatch(/cabelo sempre preso/);
    expect(bible({ ...settings, regenerateText: { instruction: "" } })).not.toContain("Variedade de aparência");
  });
  it("o campo visual pede tom de pele/etnia e cabelo (cor, textura, comprimento, penteado); SAFETY_RULES intactas", () => {
    const [system, user] = biblePrompt("t", "", settings, ["media"]);
    expect(user.content).toMatch(/tom de pele\/etnia, cabelo \(cor, textura, comprimento e penteado\)/);
    expect(system.content).toContain(SAFETY_RULES);
  });
});

describe("prompts de imagem do avatar e da capa", () => {
  it("o avatar segue o tom de pele e o cabelo do visual, sem cabelo preso por padrão", () => {
    const p = buildPortraitPrompt({ kind: "individual", name: "Zuri", age: 31, visual: "Black woman, deep brown skin, short natural curls" });
    expect(p).toContain(APPEARANCE_FIDELITY);
    expect(p).toContain("short natural curls");
    expect(p).toMatch(/never pulled back or tied up unless described/);
  });
  it("a capa (sensual ou não) leva a mesma instrução junto das aparências", () => {
    const b = { title: "T", setting: "Lisboa", tags: [], art_direction: "", characters: [{ name: "A", age: 30, visual: "East Asian woman, long straight black hair worn loose", description: "", existing_slug: null }] };
    for (const style of ["sensual", "romantic"] as const) {
      const { prompt } = coverPromptFor({ bible: b, concept: "a window at dusk", style, era: null, intensity: "media" });
      expect(prompt).toContain("exactly as described");
      expect(prompt).toContain("long straight black hair worn loose");
    }
  });
});
