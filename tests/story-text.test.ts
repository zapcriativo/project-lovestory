import { describe, expect, it } from "vitest";
import {
  assetIds,
  countWords,
  minutesForWords,
  parseStoryText,
  sampleCut,
  SAMPLE_FRACTION,
  textChunks,
  textWeight,
  wordsForMinutes,
  WORDS_PER_MINUTE,
} from "@/lib/story-text";
import { MAX_WORDS_PER_PART, planParts, sceneImagePart } from "@/lib/ai/length";

const ID = "0f8b8c1e-5d7a-4c55-9a3e-2b1d6a0c9e11";

describe("parseStoryText", () => {
  it("separa parágrafos, títulos, cenas e assets", () => {
    const blocks = parseStoryText(`## Abertura\n\nEla *riu* e disse **agora**.\n\n---\n\n{{asset:${ID}}}`);
    expect(blocks).toEqual([
      { type: "h2", text: "Abertura" },
      { type: "p", parts: [{ text: "Ela " }, { text: "riu", em: true }, { text: " e disse " }, { text: "agora", strong: true }, { text: "." }] },
      { type: "hr" },
      { type: "asset", id: ID },
    ]);
    expect(assetIds(`x\n\n{{asset:${ID}}}`)).toEqual([ID]);
  });

  it("não interpreta HTML", () => {
    const [block] = parseStoryText("<script>alert(1)</script>");
    expect(block).toEqual({ type: "p", parts: [{ text: "<script>alert(1)</script>" }] });
  });

  it("conta palavras ignorando marcações (espelho de count_words)", () => {
    expect(countWords(`Uma *noite* longa.\n\n---\n\n{{asset:${ID}}}`)).toBe(3);
  });
});

// Mesmos casos de supabase/tests/access.test.sql (public.story_sample_cut).
describe("sampleCut (amostra do plano grátis)", () => {
  const para = (n: number) => `Parágrafo ${n}.`.padEnd(99, " x").slice(0, 99) + ".";

  it("vai até o fim de parágrafo mais próximo de 25%", () => {
    const body = Array.from({ length: 8 }, (_, i) => para(i + 1)).join("\n\n");
    const { sample, ratio } = sampleCut(body);
    expect(sample).toBe([para(1), para(2)].join("\n\n"));
    expect(ratio).toBe(0.25);
    expect(SAMPLE_FRACTION).toBe(0.25);
  });

  it("escolhe o fim de parágrafo mais próximo (antes ou depois do alvo)", () => {
    // pesos 10, 10, 100 → alvo 30: fim do 2º (20) está mais perto que o do 3º (120)
    const body = ["a".repeat(10), "b".repeat(10), "c".repeat(100)].join("\n\n");
    expect(sampleCut(body).sample).toBe(["a".repeat(10), "b".repeat(10)].join("\n\n"));
    // pesos 10, 60, 30 → alvo 25: fim do 1º (10, dist. 15) × fim do 2º (70, dist. 45) → 1º
    expect(sampleCut(["a".repeat(10), "b".repeat(60), "c".repeat(30)].join("\n\n")).sample).toBe("a".repeat(10));
  });

  it("sempre tem pelo menos um parágrafo", () => {
    const body = ["a".repeat(500), "b".repeat(10)].join("\n\n");
    expect(sampleCut(body).sample).toBe("a".repeat(500));
  });

  it("parágrafo único: corta no último fim de frase antes do alvo", () => {
    expect(sampleCut("Um parágrafo só. Com várias frases curtas. E mais uma aqui. E outra no fim do texto.").sample).toBe("Um parágrafo só.");
  });

  it("parágrafo único sem frase curta o bastante: corta no último espaço", () => {
    // 159 caracteres → limite 39: a 5ª palavra termina exatamente no limite, sem espaço depois → fica a 4ª
    // (mesmo resultado de public.story_sample_cut; conferido contra o banco com 303 textos gerados).
    expect(sampleCut("palavra ".repeat(20).trim()).sample).toBe("palavra palavra palavra palavra");
  });

  it("tira mídia e não deixa separador de cena pendurado", () => {
    expect(sampleCut(`A\n\n{{asset:${ID}}}\n\nB\n\n---\n\nC\n\nD\n\nE\n\nF`).sample).toBe("A\n\nB");
    expect(
      sampleCut("Primeiro bloco de texto razoável.\n\n---\n\nSegundo bloco.\n\nTerceiro bloco de texto bem mais longo que os outros para pesar.\n\nQuarto bloco.")
        .sample,
    ).toBe("Primeiro bloco de texto razoável.");
  });

  it("texto vazio", () => {
    expect(sampleCut("")).toEqual({ sample: "", ratio: 0 });
    expect(sampleCut(`{{asset:${ID}}}`)).toEqual({ sample: "", ratio: 0 });
  });

  it("textChunks/textWeight ignoram linhas em branco e marcadores", () => {
    expect(textChunks(`A\r\n\r\n  \n\n{{asset:${ID}}}\n\nB`)).toEqual(["A", "B"]);
    expect(textWeight("abc\n\n---")).toBe(6);
  });
});

describe("duração → palavras", () => {
  it("150 palavras por minuto", () => {
    expect(WORDS_PER_MINUTE).toBe(150);
    expect(wordsForMinutes(5)).toBe(750);
    expect(wordsForMinutes(30)).toBe(4500);
    expect(wordsForMinutes(-1)).toBe(0);
    expect(minutesForWords(1500)).toBe(10);
    expect(minutesForWords(20)).toBe(1);
    expect(minutesForWords(0)).toBe(0);
  });

  it("textos longos são escritos em partes de até 1.500 palavras", () => {
    expect(planParts(5)).toEqual({ minutes: 5, totalWords: 750, parts: 1, wordsPerPart: 750 });
    expect(planParts(10)).toEqual({ minutes: 10, totalWords: 1500, parts: 1, wordsPerPart: 1500 });
    expect(planParts(15)).toEqual({ minutes: 15, totalWords: 2250, parts: 2, wordsPerPart: 1125 });
    expect(planParts(30)).toEqual({ minutes: 30, totalWords: 4500, parts: 3, wordsPerPart: 1500 });
    for (const m of [3, 7, 20, 45, 60]) expect(planParts(m).wordsPerPart).toBeLessThanOrEqual(MAX_WORDS_PER_PART);
  });

  it("limita a duração entre 3 e 60 minutos", () => {
    expect(planParts(1).minutes).toBe(3);
    expect(planParts(500).minutes).toBe(60);
  });

  it("a cena ilustrada sai da parte que cobre ~40% (fora da amostra)", () => {
    expect(sceneImagePart(1)).toBe(1);
    expect(sceneImagePart(2)).toBe(1);
    expect(sceneImagePart(3)).toBe(2);
    expect(sceneImagePart(5)).toBe(3);
  });
});
