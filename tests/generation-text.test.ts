import { describe, expect, it } from "vitest";
import { insertAssetMarker, parseStoryText, plainTextForNarration, splitForTts } from "@/lib/story-text";
import { parseJsonLoose } from "@/lib/ai/json";
import { DEFAULT_NEW_CHARACTERS, estimateCostUsd, imageCostUsd } from "@/lib/ai/estimate";

const ID = "0f8b8c1e-5d7a-4c55-9a3e-2b1d6a0c9e11";

describe("insertAssetMarker", () => {
  it("coloca a imagem depois do primeiro terço dos parágrafos", () => {
    const body = ["P1", "P2", "P3", "P4", "P5", "P6"].join("\n\n");
    const out = insertAssetMarker(body, ID);
    expect(out.split("\n\n")).toEqual(["P1", "P2", `{{asset:${ID}}}`, "P3", "P4", "P5", "P6"]);
  });
  it("ignora separadores de cena na contagem e funciona com texto curto", () => {
    expect(insertAssetMarker("Só um.", ID)).toBe(`Só um.\n\n{{asset:${ID}}}`);
    const out = insertAssetMarker("A\n\n---\n\nB\n\nC", ID).split("\n\n");
    expect(out.indexOf(`{{asset:${ID}}}`)).toBe(1);
  });
});

describe("narração", () => {
  it("tira marcações, assets e separadores", () => {
    const text = plainTextForNarration(`Ela *riu*.\n\n---\n\n{{asset:${ID}}}\n\n— **Agora** — disse.`);
    expect(text).toBe("Ela riu.\n\n— Agora — disse.");
  });

  it("quebra em pedaços sem passar do limite e sem perder texto", () => {
    const paragraph = "Frase curta de teste. ".repeat(60).trim();
    const text = Array.from({ length: 8 }, () => paragraph).join("\n\n");
    const chunks = splitForTts(text, 1000);
    expect(chunks.every((c) => c.length <= 1000)).toBe(true);
    expect(chunks.join(" ").replace(/\s+/g, " ")).toBe(text.replace(/\s+/g, " "));
  });

  it("texto curto vira um pedaço só", () => {
    expect(splitForTts("Oi.\n\nTudo bem?", 4000)).toEqual(["Oi.\n\nTudo bem?"]);
  });
});

describe("parseJsonLoose", () => {
  it("aceita JSON cru, cercado por ``` e com texto em volta", () => {
    expect(parseJsonLoose<{ a: number }>('{"a":1}')).toEqual({ a: 1 });
    expect(parseJsonLoose<{ a: number }>('Claro!\n```json\n{"a":2}\n```')).toEqual({ a: 2 });
    expect(() => parseJsonLoose("sem json")).toThrow();
  });
});

describe("estimateCostUsd", () => {
  it("cresce com narração, mídia e duração", () => {
    const base = estimateCostUsd({ minutes: 15, images: false, narration: false, ambient: false });
    const full = estimateCostUsd({ minutes: 15, images: true, narration: true, ambient: true }, { tts: "tts-xai-v1" });
    expect(full).toBeGreaterThan(base);
    expect(full).toBeLessThan(2);
    expect(estimateCostUsd({ minutes: 30, images: false, narration: false, ambient: false })).toBeGreaterThan(base);
  });

  it("com imagens soma a cena e 1 avatar por personagem nova (mesma tarifa de imagem)", () => {
    const models = { image: "flux-2-pro", sceneImage: "flux-2-pro" };
    const base = estimateCostUsd({ minutes: 15, images: false, narration: false, ambient: false }, models);
    const withImages = estimateCostUsd({ minutes: 15, images: true, narration: false, ambient: false }, models);
    expect(withImages - base).toBeCloseTo(imageCostUsd("flux-2-pro", 1 + DEFAULT_NEW_CHARACTERS));
    const three = estimateCostUsd({ minutes: 15, images: true, narration: false, ambient: false, newCharacters: 3 }, models);
    expect(three - base).toBeCloseTo(imageCostUsd("flux-2-pro", 4));
    expect(imageCostUsd("flux-2-pro", 2)).toBeCloseTo(0.06);
  });

  it("padrão (sem models): capa e avatares no seedream-v5-5, o mesmo da cena (nenhum caminho padrão usa flux-2-pro)", () => {
    const input = { minutes: 15, images: true, narration: false, ambient: false } as const;
    const byDefault = estimateCostUsd(input);
    expect(byDefault).toBeCloseTo(estimateCostUsd(input, { image: "seedream-v5-5", sceneImage: "seedream-v5-5" }), 6);
    // flux-2-pro (US$ 0,03) hoje custa o mesmo que o seedream-v5-5 (US$ 0,03); trocando a capa e os avatares por um modelo de
    // US$ 0,05 (seedream-v4): capa + 2 avatares = 3 imagens a mais 0,02 cada
    expect(estimateCostUsd(input, { image: "flux-2-pro" })).toBeCloseTo(byDefault, 5);
    expect(estimateCostUsd(input, { image: "seedream-v4" }) - byDefault).toBeCloseTo(3 * (0.05 - 0.03), 5);
    expect(estimateCostUsd({ ...input, images: false })).toBeCloseTo(estimateCostUsd({ ...input, images: false }, { image: "seedream-v5-5" }), 6);
  });

  it("imagem de cena usa o preço do modelo de cena; capa e avatares seguem em models.image", () => {
    const models = { image: "flux-2-pro", sceneImage: "seedream-v4" };
    const base = estimateCostUsd({ minutes: 15, images: false, narration: false, ambient: false }, models);
    const withImages = estimateCostUsd({ minutes: 15, images: true, narration: false, ambient: false }, models);
    // cena 0,05 (seedream-v4, trocado de propósito) + 2 avatares × 0,03 (flux-2-pro) + imagens do modo ouvir (sem narração = 0)
    expect(withImages - base).toBeCloseTo(0.05 + DEFAULT_NEW_CHARACTERS * 0.03, 5);
    // sem sceneImage informado, assume o padrão seedream-v5-5 (US$ 0,03); flux-2-pro só na capa e nos avatares
    const seedream = estimateCostUsd({ minutes: 15, images: true, narration: false, ambient: false }, { image: "flux-2-pro" });
    expect(seedream - base).toBeCloseTo(0.03 + DEFAULT_NEW_CHARACTERS * 0.03, 5);
  });
});

it("corpo gerado com imagem continua parseável", () => {
  const blocks = parseStoryText(insertAssetMarker("A\n\nB\n\nC", ID));
  expect(blocks.some((b) => b.type === "asset")).toBe(true);
});
