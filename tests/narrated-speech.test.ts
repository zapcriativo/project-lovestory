import { describe, expect, it } from "vitest";
import {
  biblePrompt,
  intensityGuide,
  narratedSpeechBlock,
  partPrompt,
  sceneStyleFor,
  translateParagraphsPrompt,
  SAFETY_RULES,
  type Bible,
  type GenerationSettings,
} from "@/lib/ai/prompts";
import { LANGUAGE_PROFILES, languageProfile } from "@/lib/ai/languages";
import { sanitizeIntimateScene } from "@/lib/venice/intimate-prompt";

const base: GenerationSettings = { targetMinutes: 10, parts: 2, wordsPerPart: 800, intensity: "media", images: false, narration: false, ambient: false, textModel: "m" };
const bible: Bible = {
  title: "T",
  subtitle: "S",
  synopsis: "Sin",
  tags: [],
  setting: "Lisboa",
  tone: "íntimo",
  narrator: "Ana",
  characters: [
    { name: "Ana", age: 30, description: "d", visual: "v" },
    { name: "Beto", age: 32, description: "d", visual: "v" },
  ],
  cover_brief: "c",
  cover_alt: "a",
  parts: [1, 2].map((number) => ({ number, outline: `o${number}` })),
};
const all = (m: { content: string }[]) => m.map((x) => x.content).join("\n");

describe("falas narradas (narradora única)", () => {
  it.each(["pt-BR", "en", "es", "fr"])("%s: bíblia e partes levam o bloco, sem pedir linhas de diálogo", (language) => {
    const s = { ...base, language };
    const block = narratedSpeechBlock(s);
    expect(block).toMatch(/NARRADAS/);
    expect(block).toMatch(/NÃO escreva linhas de diálogo/);
    expect(block).toMatch(/onomatopeia/);
    expect(all(biblePrompt("Tema qualquer longo", "", s, ["media"]))).toContain(block);
    for (const n of [1, 2]) expect(all(partPrompt(bible, s, n, [], ""))).toContain(block);
  });

  it("3ª pessoa: exemplo narrado em 3ª; 1ª pessoa: exemplo em 1ª", () => {
    expect(narratedSpeechBlock(base)).toContain("Larissa chegou e disse oi ao João, que respondeu que sentia saudade");
    const first = narratedSpeechBlock({ ...base, pointOfView: "first" });
    expect(first).toContain("Cheguei e disse oi pra ele, que me respondeu");
    expect(first).toMatch(/1ª pessoa/);
  });

  it("gemidos e sons são narrados, nunca onomatopeia (exemplos em cada idioma)", () => {
    expect(narratedSpeechBlock(base)).toContain("Larissa gemia bem alto");
    expect(narratedSpeechBlock(base)).toContain("tremendo de tesão");
    expect(narratedSpeechBlock({ ...base, language: "en" })).toContain("Larissa moaned loudly");
    expect(narratedSpeechBlock({ ...base, language: "es" })).toContain("Larissa gemía muy fuerte");
    expect(narratedSpeechBlock({ ...base, language: "fr" })).toContain("Larissa gémissait très fort");
  });

  it("idioma sem perfil: usa os exemplos em inglês e o nome cadastrado", () => {
    const b = narratedSpeechBlock({ ...base, language: "it", languageName: "italiano" });
    expect(b).toContain("italiano");
    expect(b).toContain("Larissa moaned loudly");
  });

  it("o bloco não enfraquece as SAFETY_RULES (continuam nos prompts)", () => {
    expect(all(biblePrompt("Tema qualquer longo", "", base, ["media"]))).toContain(SAFETY_RULES);
    expect(all(partPrompt(bible, base, 1, [], ""))).toContain(SAFETY_RULES);
  });

  it("dialogueRule dos 4 idiomas pede fala narrada; a convenção antiga fica só para converter textos velhos", () => {
    for (const code of ["pt-BR", "en", "es", "fr"]) {
      const p = LANGUAGE_PROFILES[code];
      expect(p.dialogueRule, code).toMatch(/NARRADAS/);
      expect(p.dialogueRule, code).toMatch(/sem linhas de diálogo/);
      expect(p.legacyDialogueRule.length, code).toBeGreaterThan(10);
    }
    expect(languageProfile("it").dialogueRule).toMatch(/NARRADAS/);
  });

  it("tradução: mesma regra no destino (narradas, sem onomatopeia) e conversão só de texto antigo", () => {
    const text = all(
      translateParagraphsPrompt({ paragraphs: ["a"], from: languageProfile("pt-BR"), to: languageProfile("en"), names: ["Ana"], chunk: [1, 1], intensity: "media" } as never),
    );
    expect(text).toContain(languageProfile("en").dialogueRule);
    expect(text).toMatch(/onomatopeia/);
    expect(text).toContain(languageProfile("en").legacyDialogueRule);
  });
});

describe("vocabulário por intensidade", () => {
  it("todos os perfis têm leve/média/intensa; idioma desconhecido pede o equivalente natural", () => {
    for (const code of ["pt-BR", "en", "es", "fr"]) {
      const v = LANGUAGE_PROFILES[code].vocabulary;
      expect(v.leve, code).toBeTruthy();
      expect(v.media, code).toBeTruthy();
      expect(v.intensa, code).toBeTruthy();
    }
    expect(languageProfile("it").vocabulary).toEqual({ leve: null, media: null, intensa: null });
    expect(sceneStyleFor("intensa", languageProfile("it"))).toMatch(/equivalente natural e direto/);
  });

  it("pt-BR leve: pode dizer penetrou, sem baixo calão nem termo anatômico cru", () => {
    const v = LANGUAGE_PROFILES["pt-BR"].vocabulary;
    expect(v.leve).toMatch(/penetrou/);
    expect(v.leve).toMatch(/me penetrou/);
    expect(v.leve).not.toMatch(/foder|pau|rola|pica|buceta/);
    const leve = sceneStyleFor("leve");
    expect(leve).toMatch(/penetrou/);
    expect(leve).toMatch(/Sem baixo calão/);
    expect(intensityGuide("leve")).toMatch(/penetrou/);
  });

  it("pt-BR média: polida, com penetrou e sem palavrão", () => {
    const v = LANGUAGE_PROFILES["pt-BR"].vocabulary;
    expect(v.media).toMatch(/penetrou/);
    expect(v.media).not.toMatch(/foder|pau|rola|pica|buceta/);
    expect(sceneStyleFor("media")).toMatch(/sem palavrões pesados/);
  });

  it("pt-BR intensa: crua, meteu/foder, pênis alternando rola, pau e pica (varia, não repete em sequência)", () => {
    const v = LANGUAGE_PROFILES["pt-BR"].vocabulary.intensa!;
    for (const w of ["rola", "pau", "pica", "meter", "foder"]) expect(v).toContain(w);
    const s = sceneStyleFor("intensa");
    expect(s).toMatch(/ALTERNE/);
    expect(s).toMatch(/"rola", "pau" e "pica"/);
    expect(s).toMatch(/nunca repita o mesmo termo/);
    expect(s).toMatch(/ele meteu nela/);
    expect(s).toMatch(/ele me fodeu/);
    expect(s).toMatch(/sem xingamento humilhante/);
    expect(intensityGuide("intensa")).toMatch(/meteu/);
  });

  it("concorda com o ponto de vista (3ª e 1ª) nas três intensidades", () => {
    expect(sceneStyleFor("leve")).toMatch(/ele me penetrou/);
    expect(sceneStyleFor("media")).toMatch(/ele me penetrou/);
    expect(sceneStyleFor("intensa")).toMatch(/ele meteu em mim/);
  });

  it("outros idiomas: mesma gradação, com exemplos no idioma", () => {
    expect(sceneStyleFor("leve", languageProfile("en"))).toMatch(/penetrated her/);
    expect(sceneStyleFor("intensa", languageProfile("es"))).toMatch(/verga/);
    expect(sceneStyleFor("intensa", languageProfile("fr"))).toMatch(/bite/);
    expect(sceneStyleFor("intensa", languageProfile("en"))).toMatch(/exemplos em português/);
  });

  it("o vocabulário cru nunca vai ao prompt de imagem (sanitizeIntimateScene)", () => {
    for (const w of ["rola", "pau", "pica", "meteu", "foder", "fodeu", "buceta", "penetrou"]) {
      const out = sanitizeIntimateScene(`warm lamplight ${w} soft sheets`);
      expect(out, w).not.toMatch(new RegExp(w, "i"));
    }
    // Palavras legítimas ficam.
    expect(sanitizeIntimateScene("she rolls over; a paulista street, a pintor")).toBe("she rolls over; a paulista street, a pintor");
  });

  it("SAFETY_RULES e consentimento continuam em toda intensidade", () => {
    for (const i of ["leve", "media", "intensa"] as const) {
      expect(all(partPrompt(bible, { ...base, intensity: i }, 1, [], ""))).toContain(SAFETY_RULES);
    }
  });
});
