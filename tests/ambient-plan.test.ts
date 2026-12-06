import { describe, expect, it } from "vitest";
import {
  AMBIENT_FALLBACK_LABEL,
  AMBIENT_MAX_SEGMENTS,
  AMBIENT_PREFIX,
  AMBIENT_PROMPT_LIMIT,
  ambientPlanAssetIds,
  buildAmbientPrompt,
  cleanAmbientText,
  normalizeAmbientPlan,
  parseAmbientPlan,
  resolveAmbientTracks,
} from "@/lib/ai/ambient";
import { anchorOf } from "@/lib/ai/intimate";
import { ambientPlanPrompt, ambientPlanSchema, SAFETY_RULES } from "@/lib/ai/prompts";
import { estimateParagraphSeconds } from "@/lib/ai/listen";

const paragraphs = (n: number) => Array.from({ length: n }, (_, i) => `Parágrafo número ${i} da história, com texto suficiente para ter uma âncora própria e diferente.`);
const fallbackPrompt = buildAmbientPrompt({ partPrompt: "waves on a quiet beach at night" });
const seg = (start_paragraph: number, label: string, prompt = `${label} ambience, steady room tone`) => ({ start_paragraph, label, prompt });
const plan = (raw: unknown, n = 20) => normalizeAmbientPlan(raw, paragraphs(n), fallbackPrompt);

describe("plano de ambiente: normalização", () => {
  it("trechos contíguos que cobrem o texto todo, do parágrafo 0 ao último", () => {
    const p = plan({ segments: [seg(0, "Bar"), seg(8, "Rua à noite"), seg(14, "Quarto")] });
    expect(p.fallback).toBe(false);
    expect(p.segments.map((s) => [s.startParagraph, s.endParagraph])).toEqual([[0, 7], [8, 13], [14, 19]]);
    expect(p.segments.map((s) => s.label)).toEqual(["Bar", "Rua à noite", "Quarto"]);
    expect(p.segments[1].startAnchor).toBe(anchorOf(paragraphs(20)[8]));
  });

  it("reordena, corrige o começo (buraco antes do 1º trecho) e ignora trechos repetidos no mesmo parágrafo", () => {
    const p = plan({ segments: [seg(12, "Quarto"), seg(4, "Rua"), seg(4, "Duplicado"), seg(9, "Bar")] });
    expect(p.segments.map((s) => [s.startParagraph, s.endParagraph, s.label])).toEqual([
      [0, 8, "Rua"],
      [9, 11, "Bar"],
      [12, 19, "Quarto"],
    ]);
  });

  it("limita a 5 trechos: o menor é fundido no vizinho maior", () => {
    const starts = [0, 3, 6, 9, 12, 15, 17];
    const p = plan({ segments: starts.map((s, i) => seg(s, `Lugar ${i}`)) }, 20);
    expect(p.segments.length).toBeLessThanOrEqual(AMBIENT_MAX_SEGMENTS);
    expect(p.segments[0].startParagraph).toBe(0);
    expect(p.segments.at(-1)!.endParagraph).toBe(19);
    p.segments.forEach((s, i) => i > 0 && expect(s.startParagraph).toBe(p.segments[i - 1].endParagraph + 1));
  });

  it("funde trecho menor que 10% do texto e vizinhos do mesmo lugar", () => {
    const tiny = plan({ segments: [seg(0, "Bar"), seg(9, "Corredor"), seg(10, "Rua"), seg(16, "Quarto")] });
    expect(tiny.segments.map((s) => s.label)).toEqual(["Bar", "Rua", "Quarto"]);
    // "Corredor" (1 de 20 parágrafos) vai para o vizinho maior (o Bar, com 9): a Rua passa a começar logo depois.
    expect(tiny.segments.map((s) => s.startParagraph)).toEqual([0, 10, 16]);
  });

  it("mesmo lugar em trechos vizinhos (rótulo igual, com ou sem acento/caixa) vira um só", () => {
    const p = plan({ segments: [seg(0, "Quarto"), seg(7, "quarto"), seg(13, "Rua")] });
    expect(p.segments.map((s) => [s.label, s.startParagraph, s.endParagraph])).toEqual([
      ["Quarto", 0, 12],
      ["Rua", 13, 19],
    ]);
  });

  it("um trecho só (história toda no mesmo lugar) vale e usa o prompt da IA", () => {
    const p = plan({ segments: [seg(3, "Casa", "cozy house interior, steady rain on the roof")] });
    expect(p.fallback).toBe(false);
    expect(p.segments).toHaveLength(1);
    expect([p.segments[0].startParagraph, p.segments[0].endParagraph]).toEqual([0, 19]);
    expect(p.segments[0].prompt).toContain("steady rain on the roof");
  });

  it("falha da IA (null, texto, sem trechos, trechos sem prompt): UM trecho com o prompt antigo", () => {
    for (const raw of [null, undefined, "não sei", {}, { segments: [] }, { segments: [{ start_paragraph: 2, label: "x", prompt: "  " }] }, { segments: "x" }]) {
      const p = plan(raw);
      expect(p.fallback).toBe(true);
      expect(p.segments).toEqual([
        { startParagraph: 0, endParagraph: 19, startAnchor: anchorOf(paragraphs(20)[0]), label: AMBIENT_FALLBACK_LABEL, prompt: fallbackPrompt },
      ]);
    }
  });

  it("prompt de cada trecho: prefixo primeiro e no máximo 450 caracteres", () => {
    const p = plan({ segments: [seg(0, "Praia", "waves ".repeat(200)), seg(10, "Casa")] });
    for (const s of p.segments) {
      expect(s.prompt.startsWith(AMBIENT_PREFIX)).toBe(true);
      expect(s.prompt.length).toBeLessThanOrEqual(AMBIENT_PROMPT_LIMIT);
    }
  });

  it("o prefixo que a IA repetir não duplica, e vozes/vocabulário explícito nunca chegam ao prompt", () => {
    const dirty = `${AMBIENT_PREFIX} bedroom at night, her moaning and heavy breathing, people talking, a naked couple having sex, fuck, whispering voices, steady rain on the window`;
    const p = plan({ segments: [seg(0, "Quarto", dirty)] });
    const prompt = p.segments[0].prompt;
    expect(prompt.split(AMBIENT_PREFIX)).toHaveLength(2);
    expect(prompt).toContain("steady rain on the window");
    expect(prompt).toContain("bedroom at night");
    expect(prompt).not.toMatch(/moan|breath|talking|naked|sex|fuck|whisper/i);
  });

  it("prompt que só tinha voz/explícito não vira trecho (cai no vizinho ou no plano de 1 trecho)", () => {
    const p = plan({ segments: [seg(0, "Quarto", "moaning, whispering voices"), seg(10, "Rua", "quiet street at night, distant traffic")] });
    expect(p.segments).toHaveLength(1);
    expect(p.segments[0].label).toBe("Rua");
    expect(p.segments[0].startParagraph).toBe(0);
  });

  it("história sem parágrafos: plano de fallback sem quebrar", () => {
    const p = normalizeAmbientPlan({ segments: [seg(0, "Bar")] }, [], fallbackPrompt);
    expect(p.fallback).toBe(true);
    expect(p.segments).toHaveLength(1);
  });

  it("cleanAmbientText tira 'no voices' repetido sem deixar 'no ,'", () => {
    expect(cleanAmbientText("quiet room tone, no voices, no lyrics, steady hum")).toBe("quiet room tone, steady hum");
  });
});

describe("prompt da análise do ambiente", () => {
  const messages = ambientPlanPrompt({ paragraphs: ["Eles se encontram num bar.", "Saem para a rua."], setting: "Rio de Janeiro", maxSegments: 5 });
  const text = messages.map((m) => m.content).join("\n");

  it("traz as regras de segurança, o limite de trechos e os parágrafos numerados", () => {
    expect(messages[0].content).toContain(SAFETY_RULES);
    expect(text).toContain("No máximo 5 trechos");
    expect(text).toContain("[0] Eles se encontram num bar.");
    expect(text).toContain("[1] Saem para a rua.");
    expect(text).toContain("Rio de Janeiro");
  });

  it("pede o som do lugar onde as personagens estão, cama contínua, sem sons isolados nem voz, nunca texto explícito", () => {
    expect(text).toMatch(/onde as personagens ESTÃO/);
    expect(text).toMatch(/NÃO tem som de bar/);
    expect(text).toMatch(/cama sonora contínua/);
    expect(text).toMatch(/copo tilintando/);
    expect(text).toMatch(/Sem vozes/);
    expect(text).toMatch(/NUNCA descreva sexo/);
    expect(text).toMatch(/quarto calmo/);
    expect(text).toMatch(/menos de 10% do texto/);
  });

  it("o schema pede só começo, rótulo e prompt de cada trecho", () => {
    expect(ambientPlanSchema.schema.properties.segments.items.required).toEqual(["start_paragraph", "label", "prompt"]);
  });
});

describe("plano gravado e leitura (resolveAmbientTracks)", () => {
  const text = paragraphs(20);
  const ids = ["a1", "b2", "c3"].map((x) => `${x}${"0".repeat(6)}-0000-4000-8000-000000000000`);
  const saved = (list = text) => ({
    segments: [
      { startParagraph: 0, endParagraph: 7, startAnchor: anchorOf(list[0]), label: "Bar", prompt: "p1", assetId: ids[0] },
      { startParagraph: 8, endParagraph: 13, startAnchor: anchorOf(list[8]), label: "Rua à noite", prompt: "p2", assetId: ids[1] },
      { startParagraph: 14, endParagraph: 19, startAnchor: anchorOf(list[14]), label: "Quarto", prompt: "p3", assetId: ids[2] },
    ],
  });
  const exactSeconds = text.map((_, i) => i * 30); // 30 s por parágrafo
  const listenPlan = { paragraphSeconds: exactSeconds, estimated: false, images: [] };

  it("sem plano, plano vazio ou sem texto: null (a história toca o ambiente único)", () => {
    expect(resolveAmbientTracks(null, text)).toBeNull();
    expect(resolveAmbientTracks({ segments: [] }, text)).toBeNull();
    expect(resolveAmbientTracks([], text)).toBeNull();
    expect(resolveAmbientTracks(saved(), [])).toBeNull();
  });

  it("segundos exatos vêm do listen_plan.paragraphSeconds; o último trecho vai até o fim da narração", () => {
    const t = resolveAmbientTracks(saved(), text, { listenPlan, narrationSeconds: 600 })!;
    expect(t.map((x) => [x.startParagraph, x.endParagraph, x.startSeconds, x.endSeconds, x.estimated])).toEqual([
      [0, 7, 0, 240, false],
      [8, 13, 240, 420, false],
      [14, 19, 420, 600, false],
    ]);
    expect(t.map((x) => x.label)).toEqual(["Bar", "Rua à noite", "Quarto"]);
  });

  it("narração antiga (sem listen_plan): estimada pela proporção do texto, marcada como estimated", () => {
    const t = resolveAmbientTracks(saved(), text, { listenPlan: null, narrationSeconds: 600 })!;
    const est = estimateParagraphSeconds(text, 600)!;
    expect(t[1].startSeconds).toBe(est[8]);
    expect(t[0].endSeconds).toBe(est[8]);
    expect(t[2].endSeconds).toBe(600);
    expect(t.every((x) => x.estimated)).toBe(true);
  });

  it("listen_plan de outro texto (tamanho diferente) também vira estimativa", () => {
    const t = resolveAmbientTracks(saved(), text, { listenPlan: { paragraphSeconds: [0, 10, 20], estimated: false, images: [] }, narrationSeconds: 600 })!;
    expect(t.every((x) => x.estimated)).toBe(true);
  });

  it("sem narração: parágrafos sim, segundos null", () => {
    const t = resolveAmbientTracks(saved(), text, { listenPlan, narrationSeconds: null })!;
    expect(t).toHaveLength(3);
    expect(t.every((x) => x.startSeconds === null && x.endSeconds === null && !x.estimated)).toBe(true);
  });

  it("texto editado: acha os trechos de novo pela âncora (parágrafo novo antes, outro apagado)", () => {
    const edited = ["Um parágrafo novo, inserido no começo da história.", ...text.slice(0, 10), ...text.slice(11)];
    const t = resolveAmbientTracks(saved(), edited, { narrationSeconds: 600 })!;
    expect(t.map((x) => x.startParagraph)).toEqual([0, 9, 14]);
    expect(t[0].startParagraph).toBe(0);
    expect(t.at(-1)!.endParagraph).toBe(edited.length - 1);
    t.forEach((x, i) => i > 0 && expect(x.startParagraph).toBe(t[i - 1].endParagraph + 1));
  });

  it("segundos nunca vêm do plano gravado (renarrar não dessincroniza)", () => {
    const withSeconds = saved();
    (withSeconds.segments[1] as Record<string, unknown>).startSeconds = 9999;
    const t = resolveAmbientTracks(withSeconds, text, { listenPlan, narrationSeconds: 600 })!;
    expect(t[1].startSeconds).toBe(240);
    const renarrated = resolveAmbientTracks(withSeconds, text, { listenPlan: { paragraphSeconds: text.map((_, i) => i * 60), estimated: false, images: [] }, narrationSeconds: 1200 })!;
    expect(renarrated[1].startSeconds).toBe(480);
    expect(renarrated[2].endSeconds).toBe(1200);
  });

  it("faixa sem URL (isAvailable false): os vizinhos se esticam e continuam cobrindo o texto", () => {
    const t = resolveAmbientTracks(saved(), text, { listenPlan, narrationSeconds: 600, isAvailable: (id) => id !== ids[1] })!;
    expect(t.map((x) => [x.label, x.startParagraph, x.endParagraph])).toEqual([
      ["Bar", 0, 13],
      ["Quarto", 14, 19],
    ]);
    expect(t[0].endSeconds).toBe(420);
    expect(resolveAmbientTracks(saved(), text, { isAvailable: () => false })).toBeNull();
  });

  it("parseAmbientPlan ignora o que não é plano e trecho sem faixa; ambientPlanAssetIds lista as faixas", () => {
    expect(parseAmbientPlan("x")).toBeNull();
    expect(parseAmbientPlan({ segments: [{ startParagraph: 0, label: "x" }] })).toBeNull();
    expect(ambientPlanAssetIds(saved())).toEqual(ids);
    expect(ambientPlanAssetIds(null)).toEqual([]);
  });
});
