import { describe, expect, it } from "vitest";
import { listenInventory, listenSlots, listenTotalsText, spreadPositions } from "@/lib/ai/listen";
import { imageCount, intimateImageParagraphs } from "@/lib/ai/intimate";
import { generationStepKinds } from "@/lib/ai/pipeline";
import { toInlineImages, type InlineImageRow } from "@/lib/data";

const id = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const paragraphs = (n: number) => Array.from({ length: n }, (_, i) => `Parágrafo ${i}.`);

describe("contagem de imagens do modo ouvir (bug: fim do job dizia 4, painel dizia 3)", () => {
  // Intensa antiga: 1 de cena + 2 íntimas no texto; a geração do modo ouvir fez mais 4 (listen_image).
  const ps = paragraphs(20);
  const body = [
    ps[0],
    ps[1],
    `{{asset:${id(1)}}}`,
    ...ps.slice(2, 12),
    `{{asset:${id(2)}}}`,
    ...ps.slice(12, 15),
    `{{asset:${id(3)}}}`,
    ...ps.slice(15),
  ].join("\n\n");
  const assets = [
    { id: id(1), kind: "image" },
    { id: id(2), kind: "intimate_image" },
    { id: id(3), kind: "intimate_image" },
    { id: id(4), kind: "listen_image" },
    { id: id(5), kind: "listen_image" },
    { id: id(6), kind: "listen_image" },
    { id: id(7), kind: "listen_image" },
    { id: id(8), kind: "audio" },
  ];
  const listenPlan = {
    paragraphSeconds: ps.map((_, i) => i * 30),
    estimated: false,
    images: [4, 7, 17, 19].map((p, k) => ({ assetId: id(4 + k), paragraph: p, intimate: false })),
  };

  it("o inventário conta as do texto E as do modo ouvir (antes contava só as do texto)", () => {
    const inv = listenInventory({ body, assets, listenPlan });
    expect(inv.inText).toEqual([1, 11, 14]);
    expect(inv.listen).toEqual([4, 7, 17, 19]);
    expect(inv.positions).toHaveLength(7);
    expect(inv.intimateInText).toBe(2);
  });

  it("as duas telas usam o mesmo texto: total, com a separação", () => {
    const inv = listenInventory({ body, assets, listenPlan });
    expect(listenTotalsText({ inText: inv.inText.length, listen: inv.listen.length })).toBe(
      "7 imagens no modo ouvir (3 da cena e íntimas + 4 extras)",
    );
    expect(listenTotalsText({ inText: 1, listen: 0 })).toBe("1 imagem no modo ouvir (1 da cena e íntimas)");
    expect(listenTotalsText({ inText: 0, listen: 1 })).toBe("1 imagem no modo ouvir (1 extra)");
    expect(listenTotalsText({ inText: 1, listen: 3 })).toBe("4 imagens no modo ouvir (1 da cena e íntimas + 3 extras)");
  });

  it("marcador órfão (asset apagado) e listen_image fora do plano não contam", () => {
    const inv = listenInventory({ body, assets: assets.filter((a) => a.id !== id(2) && a.id !== id(7)), listenPlan });
    expect(inv.inText).toEqual([1, 14]);
    expect(inv.listen).toEqual([4, 7, 17]);
  });
});

describe("ordem da geração: texto primeiro, mídia depois", () => {
  it("intensa com tudo", () => {
    const kinds = generationStepKinds({ images: true, narration: true, ambient: true, parts: 2, intensity: "intensa" }).map((s) => s.kind);
    expect(kinds).toEqual([
      "bible", "part_text", "part_text", "intimate_scene",
      "avatars", "cover", "scene_image", "intimate_image", "listen_images",
      "narration", "ambient_plan", "ambient", "music",
    ]);
  });
  it("sem imagens: capa logo depois do texto; sem narração: sem modo ouvir", () => {
    expect(generationStepKinds({ images: false, narration: true, ambient: false, parts: 1, intensity: "media" }).map((s) => s.kind)).toEqual([
      "bible", "part_text", "intimate_scene", "cover", "narration",
    ]);
    expect(generationStepKinds({ images: true, narration: false, ambient: false, parts: 1, intensity: "leve" }).map((s) => s.kind)).toEqual([
      "bible", "part_text", "intimate_scene", "avatars", "cover", "scene_image", "intimate_image",
    ]);
  });
});

describe("imagens íntimas por ato", () => {
  it("leve: 1; média/intensa com atos: 1 por ato (até 6); sem atos (jobs antigos): 1 / 2", () => {
    expect(imageCount("leve", ["oral_ela", "de_quatro"])).toBe(1);
    expect(imageCount("media", ["oral_ela", "de_quatro", "em_pe"])).toBe(3);
    expect(imageCount("intensa", ["a", "b", "c", "d", "e", "f", "g"])).toBe(6);
    expect(imageCount("media")).toBe(1);
    expect(imageCount("intensa")).toBe(2);
  });

  it("6 imagens numa cena curta: uma por parágrafo pedido, em ordem, sem repetir, depois da amostra", () => {
    const wanted = [30, 33, 36, 39, 42, 45];
    const out = intimateImageParagraphs({ wanted, start: 28, end: 48, total: 60, sampleParagraphs: 15, sceneImageAfter: 20 });
    expect(out).toHaveLength(6);
    expect(new Set(out).size).toBe(6);
    expect([...out].sort((a, b) => a - b)).toEqual(out);
    for (const p of out) {
      expect(p).toBeGreaterThanOrEqual(28);
      expect(p).toBeLessThanOrEqual(48);
    }
  });

  it("cena apertada: aceita imagens seguidas em vez de sair da cena", () => {
    const out = intimateImageParagraphs({ wanted: [20, 21, 22, 23, 24, 25], start: 20, end: 26, total: 40, sampleParagraphs: 10, sceneImageAfter: 5 });
    expect(out).toHaveLength(6);
    for (const p of out) expect(p).toBeLessThanOrEqual(26);
  });
});

describe("extras do modo ouvir não caem na cena já ilustrada ato por ato", () => {
  it("listenSlots evita o trecho", () => {
    const slots = listenSlots({ count: 4, existing: [12, 14, 16], total: 30, avoid: { start: 10, end: 20 } });
    expect(slots).toHaveLength(4);
    for (const s of slots) expect(s >= 10 && s <= 20).toBe(false);
  });
  it("spreadPositions evita o trecho", () => {
    const out = spreadPositions([12, 15, 25], [], 30, 2, { start: 10, end: 20 });
    expect(out).toHaveLength(3);
    for (const p of out) expect(p >= 10 && p <= 20).toBe(false);
  });
});

describe("imagens no meio do texto (contrato do leitor)", () => {
  const rows: InlineImageRow[] = [
    { asset_id: id(1), source: "text", paragraph: 0, intimate: false, path: "s/cena.webp", locked: false },
    { asset_id: id(3), source: "listen", paragraph: 1, intimate: false, path: "s/ouvir.webp", locked: false },
    { asset_id: id(4), source: "listen", paragraph: 1, intimate: true, path: null, locked: true },
    { asset_id: id(5), source: "listen", paragraph: 2, intimate: false, path: "s/sem-url.webp", locked: false },
  ];
  it("comum com URL, íntima trancada sem URL; sem URL assinada fica de fora", () => {
    const signed = new Map([
      ["s/cena.webp", "https://s3/cena"],
      ["s/ouvir.webp", "https://s3/ouvir"],
    ]);
    expect(toInlineImages(rows, signed)).toEqual([
      { assetId: id(1), paragraph: 0, kind: "common", source: "text", url: "https://s3/cena", locked: false },
      { assetId: id(3), paragraph: 1, kind: "common", source: "listen", url: "https://s3/ouvir", locked: false },
      { assetId: id(4), paragraph: 1, kind: "intimate", source: "listen", url: null, locked: true },
    ]);
  });
});
