import { describe, expect, it } from "vitest";
import {
  INTENSA_ARC,
  intensaArcWords,
  intensaPartWords,
  MAX_MINUTES,
  MAX_MINUTES_BY_INTENSITY,
  maxMinutesFor,
  MIN_MINUTES,
  planParts,
  sceneImageFraction,
  sceneImagePart,
} from "@/lib/ai/length";
import { INTIMATE_POSES } from "@/lib/ai/poses";
import { insertAssetMarker, paragraphBeforeAsset, sampleCut, storyParagraphs } from "@/lib/story-text";
import { biblePrompt, intimateScenePrompt, intimateSceneSchema, partPrompt, SAFETY_RULES, type Bible, type GenerationSettings } from "@/lib/ai/prompts";

describe("limite de minutos por intensidade", () => {
  it("intensa vai até 10 min; leve e média mantêm o teto geral", () => {
    expect(maxMinutesFor("intensa")).toBe(10);
    expect(maxMinutesFor("media")).toBe(MAX_MINUTES);
    expect(maxMinutesFor("leve")).toBe(MAX_MINUTES);
    expect(maxMinutesFor(undefined)).toBe(MAX_MINUTES);
    expect(maxMinutesFor("desconhecida")).toBe(MAX_MINUTES);
    expect(MAX_MINUTES_BY_INTENSITY).toEqual({ leve: 60, media: 60, intensa: 10 });
    expect(MIN_MINUTES).toBe(3);
  });

  it("planParts limita a intensa a 10 min e não mexe nas outras", () => {
    expect(planParts(30, "intensa")).toMatchObject({ minutes: 10, totalWords: 1500, parts: 1 });
    expect(planParts(10, "intensa").minutes).toBe(10);
    expect(planParts(30, "media").minutes).toBe(30);
    expect(planParts(30).minutes).toBe(30);
    expect(planParts(1, "intensa").minutes).toBe(MIN_MINUTES);
  });
});

describe("estrutura da intensa (20/65/15)", () => {
  it("proporção e palavras", () => {
    expect(INTENSA_ARC.opening + INTENSA_ARC.scene + INTENSA_ARC.ending).toBeCloseTo(1, 10);
    expect(intensaArcWords(1500)).toEqual({ opening: 300, scene: 975, ending: 225 });
  });

  it("por parte: 1 parte = tudo; 3 partes = a do meio é só cena", () => {
    expect(intensaPartWords(1, 1, 1500)).toEqual({ opening: 300, scene: 975, ending: 225 });
    expect(intensaPartWords(2, 3, 1500)).toEqual({ opening: 0, scene: 500, ending: 0 });
    expect(intensaPartWords(1, 3, 1500)).toEqual({ opening: 300, scene: 200, ending: 0 });
    expect(intensaPartWords(3, 3, 1500)).toEqual({ opening: 0, scene: 275, ending: 225 });
  });
});

const settings = (intensity: GenerationSettings["intensity"], parts = 1, wordsPerPart = 1500): GenerationSettings => ({
  targetMinutes: 10,
  parts,
  wordsPerPart,
  intensity,
  images: true,
  narration: true,
  ambient: false,
});

const bible: Bible = {
  title: "T",
  subtitle: "S",
  synopsis: "x",
  tags: [],
  setting: "Paraty",
  tone: "íntimo",
  characters: [
    { name: "Clara", age: 32, description: "d", visual: "woman" },
    { name: "Rafael", age: 34, description: "d", visual: "man" },
  ],
  cover_brief: "c",
  cover_alt: "a",
  parts: [{ number: 1, outline: "o" }],
};

describe("prompts da intensa", () => {
  it("bíblia pede abertura curta, cena longa no meio e desfecho curto, com palavras", () => {
    const content = biblePrompt("tema", "", settings("intensa"), ["intensa"])[1].content;
    expect(content).toMatch(/Abertura curta \(~20%, ~300 palavras\)/);
    expect(content).toMatch(/Cena de sexo longa no meio \(~65%, ~975 palavras\)/);
    expect(content).toMatch(/Desfecho curto \(~15%, ~225 palavras\)/);
    expect(content).toMatch(/outline" da parte 1 descreve os três movimentos/);
    // Com mais partes, a(s) do meio são a cena.
    const three = biblePrompt("tema", "", settings("intensa", 3, 500), ["intensa"])[1].content;
    expect(three).toMatch(/parte 2: cena de sexo \(~500 palavras\)/);
    expect(three).toMatch(/A\(s\) parte\(s\) do meio são a cena de sexo/);
  });

  it("leve e média não ganham a estrutura da intensa", () => {
    expect(biblePrompt("tema", "", settings("media"), [])[1].content).not.toMatch(/Estrutura obrigatória/);
    expect(biblePrompt("tema", "", settings("leve"), [])[1].content).not.toMatch(/Estrutura obrigatória/);
  });

  it("escrita da parte repete a proporção; as regras de segurança continuam", () => {
    const [system, user] = partPrompt(bible, settings("intensa"), 1, [], "");
    expect(user.content).toMatch(/abertura \(~300 palavras\) \+ cena de sexo \(~975 palavras\) \+ desfecho \(~225 palavras\)/);
    expect(system.content).toContain(SAFETY_RULES);
    expect(partPrompt(bible, settings("media"), 1, [], "")[1].content).not.toMatch(/abertura \(~/);
  });
});

describe("análise da cena íntima", () => {
  const input = { paragraphs: ["a", "b"], characters: [{ name: "Clara", age: 32, visual: "woman" }], setting: "Paraty", maxEffects: 5 };

  it("intensa pede 2 momentos diferentes (1º e 2º terço) e permite gemido de prazer", () => {
    const [system, user] = intimateScenePrompt({ ...input, intensity: "intensa", imageCount: 2 });
    expect(user.content).toMatch(/EXATAMENTE 2 momentos DIFERENTES/);
    expect(user.content).toMatch(/primeiro terço/);
    expect(user.content).toMatch(/"moan" \(gemido de prazer/);
    expect(user.content).toMatch(/nunca cansaço, dor, esforço/);
    expect(user.content).toMatch(/SEM close-up dos genitais, sem penetração em primeiro plano e sem fluidos/);
    expect(system.content).toContain(SAFETY_RULES);
  });

  it("leve pede 1 momento e só sons suaves de prazer (gemido suave, nunca o pleno)", () => {
    const user = intimateScenePrompt({ ...input, intensity: "leve", imageCount: 1 })[1].content;
    expect(user).toMatch(/lista com 1 momento/);
    expect(user).toMatch(/"moan_soft" \(gemido baixinho e contido de prazer\)/);
    expect(user).toMatch(/nada de gemido alto/);
    expect(user).not.toMatch(/"moan" \(gemido/);
  });

  it("schema exige `moments` com parágrafo e descrição", () => {
    const schema = intimateSceneSchema.schema;
    expect(schema.required).toContain("moments");
    expect(schema.properties.moments.items.required).toEqual(["paragraph", "image_prompt", "act", "pose", "mood_light"]);
    // pose: só ids do catálogo
    expect(schema.properties.moments.items.properties.pose.enum).toEqual(INTIMATE_POSES.map((p) => p.id));
  });
});

describe("validação do formulário (server action startGeneration)", () => {
  const form = (minutes: number, intensity: string) => ({ theme: "Um reencontro em Paraty, dez anos depois.", minutes: String(minutes), intensity, castIds: [] });

  it("intensa até 10 min passa; 11 min ou mais falha com mensagem clara", async () => {
    const { startGenerationSchema } = await import("@/lib/ai/generation-form");
    expect(startGenerationSchema.safeParse(form(10, "intensa")).success).toBe(true);
    const over = startGenerationSchema.safeParse(form(11, "intensa"));
    expect(over.success).toBe(false);
    expect(over.error?.issues[0]).toMatchObject({ path: ["minutes"], message: "Intensidade intensa: no máximo 10 minutos." });
  });

  it("leve e média continuam até 60 min", async () => {
    const { startGenerationSchema } = await import("@/lib/ai/generation-form");
    expect(startGenerationSchema.safeParse(form(30, "media")).success).toBe(true);
    expect(startGenerationSchema.safeParse(form(60, "leve")).success).toBe(true);
    expect(startGenerationSchema.safeParse(form(61, "leve")).success).toBe(false);
  });
});

describe("imagem de cena da intensa na abertura", () => {
  const SID = "1a2b3c4d-5d7a-4c55-9a3e-2b1d6a0c9e11";
  it("intensa: ~12% (dentro dos 20% da abertura); leve/média seguem em 40%", () => {
    expect(sceneImageFraction("intensa")).toBeLessThan(INTENSA_ARC.opening);
    expect(sceneImageFraction("media")).toBe(0.4);
    expect(sceneImageFraction("leve")).toBe(0.4);
    expect(sceneImagePart(1, "intensa")).toBe(1);
    expect(sceneImagePart(3, "intensa")).toBe(1);
    expect(sceneImagePart(3, "media")).toBe(2);
    expect(sceneImagePart(3)).toBe(2);
  });

  it("no texto, cai antes do fim da abertura; a amostra continua sem marcador", () => {
    const body = Array.from({ length: 62 }, (_, i) => `Parágrafo ${i} com algum texto para pesar igual.`).join("\n\n");
    const out = insertAssetMarker(body, SID, sceneImageFraction("intensa"));
    const after = paragraphBeforeAsset(out, SID);
    expect(after).toBeLessThan(Math.floor(storyParagraphs(body).length * INTENSA_ARC.opening));
    expect(sampleCut(out).sample).not.toContain("asset:");
  });

  it("prompt da parte pede a imagem de um momento da abertura, sem intimidade física (só intensa)", () => {
    expect(partPrompt(bible, settings("intensa"), 1, [], "")[1].content).toMatch(/momento da ABERTURA da história \(antes da cena de sexo\), ainda sem intimidade física/);
    expect(partPrompt(bible, settings("media"), 1, [], "")[1].content).not.toMatch(/ABERTURA/);
    // Com 3 partes, só a parte 1 (abertura) pede isso.
    const b3 = { ...bible, parts: [1, 2, 3].map((n) => ({ number: n, outline: "o" })) };
    expect(partPrompt(b3, settings("intensa", 3, 500), 2, [], "")[1].content).not.toMatch(/ABERTURA/);
  });
});
