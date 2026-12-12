import { describe, expect, it } from "vitest";
import { buildNarrationPlan, narrationAnchors, PAUSE_SCALE } from "@/lib/ai/narration";
import { anchorOf } from "@/lib/ai/intimate";
import { paragraphSecondsFromTimings } from "@/lib/ai/listen";
import { segmentNarratorOnly, storyParagraphs } from "@/lib/story-text";

const para = (i: number) => `Parágrafo ${i} da narração, com um tamanho razoável para o teste.`;
const body = Array.from({ length: 20 }, (_, i) => para(i)).join("\n\n");

const xai = { maxChars: 1000, narratorVoice: "ara", voices: new Map<string, string>(), pauses: "xai" as const, gaps: "audio" as const, pauseScale: PAUSE_SCALE.intensa, intensity: "intensa" as const };

describe("narradora única: segmentNarratorOnly", () => {
  it("um segmento de narração por parágrafo, na numeração de storyParagraphs", () => {
    const text = "## Título\n\nPrimeiro.\n\n{{asset:11111111-1111-1111-1111-111111111111}}\n\nSegundo.\n\n---\n\nTerceiro.";
    const segs = segmentNarratorOnly(text);
    expect(segs.map((s) => [s.paragraph, s.kind, s.speaker, s.breakAfter])).toEqual([
      [0, "narration", null, "paragraph"],
      [1, "narration", null, "paragraph"],
      [2, "narration", null, "scene"],
      [3, "narration", null, "paragraph"],
    ]);
    expect(segs.length).toBe(storyParagraphs(text).length);
  });

  it("ignora travessão: a fala velha também vai inteira para a narradora (sem separar falantes)", () => {
    const segs = segmentNarratorOnly("— Vem aqui — disse Marina.\n\nEla foi.");
    expect(segs).toHaveLength(2);
    expect(segs.every((s) => s.speaker === null && s.kind === "narration")).toBe(true);
  });
});

describe("narradora única: plano de TTS", () => {
  it("uma voz só, sem [moan], <soft> nem vocalização", () => {
    const plan = buildNarrationPlan(segmentNarratorOnly(`${body}\n\n— Ahh... — gemeu Clara.`), xai);
    expect(new Set(plan.map((r) => r.voice))).toEqual(new Set(["ara"]));
    expect(plan.some((r) => /\[(moan|sigh|breath)\]|<soft>/.test(r.text))).toBe(false);
  });

  it("quebra o pedido nas âncoras (começo/fim da cena, imagens, trechos do ambiente) e cobre todos os parágrafos", () => {
    const paragraphs = storyParagraphs(body);
    const anchors = narrationAnchors({
      paragraphs,
      body,
      scene: { start: 12, end: 15 },
      listenPlan: { images: [{ assetId: "a", paragraph: 5 }], paragraphSeconds: null, estimated: false },
      ambientPlan: { segments: [{ startParagraph: 8, endParagraph: 19, startAnchor: anchorOf(paragraphs[8]), label: "x", prompt: "p", assetId: "t" }] },
    });
    expect([...anchors].sort((a, b) => a - b)).toEqual([5, 8, 12, 16]);
    const plan = buildNarrationPlan(segmentNarratorOnly(body), { ...xai, maxChars: 4000, breakBefore: anchors });
    const starts = plan.map((r) => r.paragraphs![0]);
    for (const a of anchors) expect(starts).toContain(a);
    // Cada parágrafo pertence a exatamente um pedido.
    const covered = plan.flatMap((r) => Array.from({ length: r.paragraphs![1] - r.paragraphs![0] + 1 }, (_, k) => r.paragraphs![0] + k));
    expect(covered).toEqual(Array.from({ length: 20 }, (_, i) => i));
  });

  it("sincronia: com âncoras, o segundo do parágrafo-âncora é exato (início do pedido), não interpolado", () => {
    const anchors = new Set([6]);
    const plan = buildNarrationPlan(segmentNarratorOnly(body), { ...xai, maxChars: 4000, breakBefore: anchors });
    expect(plan.map((r) => r.paragraphs)).toEqual([[0, 5], [6, 19]]);
    const timings = [{ start: 0, end: 30 }, { start: 31, end: 100 }];
    const seconds = paragraphSecondsFromTimings(plan, timings, 20, storyParagraphs(body))!;
    expect(seconds[6]).toBe(31);
    expect(seconds).toHaveLength(20);
    expect(seconds.every((v, i) => i === 0 || v >= seconds[i - 1])).toBe(true);
  });

  it("o teto menor de caracteres também limita a janela de interpolação", () => {
    const plan = buildNarrationPlan(segmentNarratorOnly(body), { ...xai, maxChars: 1000 });
    expect(plan.length).toBeGreaterThan(1);
    expect(plan.every((r) => r.text.length <= 1000)).toBe(true);
  });

  it("anchors: sem planos nem cena, nada a quebrar; ignora índices fora do texto", () => {
    expect(narrationAnchors({ paragraphs: storyParagraphs(body), body, scene: null, listenPlan: null, ambientPlan: null }).size).toBe(0);
    const out = narrationAnchors({ paragraphs: storyParagraphs(body), body, scene: { start: 0, end: 19 }, listenPlan: { images: [{ assetId: "a", paragraph: 99 }] }, ambientPlan: null });
    expect([...out]).toEqual([]);
  });
});
