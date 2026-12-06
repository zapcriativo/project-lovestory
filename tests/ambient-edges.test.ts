// Bordas extras do ambiente por trecho (QA): palavras comuns que a limpeza de prompt não pode estragar,
// históricas de 1 parágrafo, começos fora da faixa e a faixa única que a análise devolve.
import { describe, expect, it } from "vitest";
import { buildAmbientPrompt, cleanAmbientText, normalizeAmbientPlan, resolveAmbientTracks } from "@/lib/ai/ambient";

const paras = (n: number) => Array.from({ length: n }, (_, i) => `Parágrafo ${i} com texto suficiente para ter uma âncora própria e diferente de todos os outros.`);
const fb = buildAmbientPrompt({ partPrompt: "quiet room" });

// A limpeza só tira formas exatas do vocabulário proibido: "sight", "sextant", "breathable" etc. ficam.
describe("cleanAmbientText: não estraga palavras comuns", () => {
  it.each([
    ["distant city skyline in sight, steady wind", /sight/],
    ["wooden sextant on the shelf, calm sea", /sextant/],
    ["breathable cotton curtains moving, calm night", /breathable/],
    ["cats in pants, rain on the roof", /pants/],
    ["gema azul no canto da sala, chuva fina", /gema azul no canto/],
    ["rio ao fundo, pássaros", /rio ao fundo/],
  ])("preserva '%s'", (text, keep) => {
    expect(cleanAmbientText(text)).toMatch(keep);
  });
  it("não deixa vírgula nem conectivo pendurado", () => {
    expect(cleanAmbientText("distant city skyline in sight, steady wind")).toBe("distant city skyline in sight, steady wind");
    expect(cleanAmbientText("soft kissing and moaning, rain on window")).toBe("soft, rain on window");
    expect(cleanAmbientText("quarto calmo, ela gemendo e chupando, wind outside")).toBe("quarto calmo, wind outside");
    expect(cleanAmbientText("moaning, wind outside")).toBe("wind outside");
    expect(cleanAmbientText("wind outside, with sighing")).toBe("wind outside");
  });
});

describe("cleanAmbientText: vozes e vocabulário sexual saem em inglês e em português", () => {
  it.each([
    ["soft sighing, rain", /sigh/], ["heavy breathing and moans, rain", /breath|moan/], ["panting, rain", /pant/], ["whispering, rain", /whisper/],
    ["voices in the hall, rain", /voice/], ["sexual tension, rain", /sex/], ["a kiss, rain", /kiss/],
    ["gemendo, chuva", /gem/], ["gemidos baixinhos, chuva", /gemid/], ["respiração ofegante, chuva", /respira|ofeg/], ["ela suspirando, chuva", /suspir/],
    ["sussurros, chuva", /sussurr/], ["vozes ao longe, chuva", /voze/], ["risadas, chuva", /risad/], ["tesão, chuva", /tes/], ["sexo no quarto, chuva", /sexo/],
    ["transando, chuva", /trans/], ["beijos molhados, chuva", /beij/], ["ela nua na cama, chuva", /nua/], ["orgasmo, chuva", /orgas/], ["seios, chuva", /seio/], ["lambendo, chuva", /lamb/],
  ])("'%s' não leva voz nem texto sexual ao prompt de áudio", (text, banned) => {
    const out = cleanAmbientText(text);
    expect(out).not.toMatch(banned);
    expect(out).toMatch(/rain|chuva/); // o resto do ambiente fica
    expect(out).not.toMatch(/^[\s,;.]|[\s,;]$|,\s*,/);
  });
  it("acentos e maiúsculas não escapam", () => {
    expect(cleanAmbientText("RESPIRAÇÃO ofegante, Gemendo, Erótico, vento")).toBe("vento");
    expect(cleanAmbientText("respiraçao e suspiros, vento")).toBe("vento");
  });
});

describe("normalizeAmbientPlan: bordas", () => {
  it("história de 1 parágrafo: 1 trecho 0..0 sem quebrar", () => {
    const p = normalizeAmbientPlan({ segments: [{ start_paragraph: 0, label: "Bar", prompt: "bar room tone" }, { start_paragraph: 3, label: "Rua", prompt: "street" }] }, paras(1), fb);
    expect(p.segments).toHaveLength(1);
    expect([p.segments[0].startParagraph, p.segments[0].endParagraph]).toEqual([0, 0]);
  });
  it("começos negativos, fracionados ou além do fim são ajustados e nunca geram trecho vazio", () => {
    const p = normalizeAmbientPlan({ segments: [{ start_paragraph: -4, label: "A", prompt: "a hum" }, { start_paragraph: 9.6, label: "B", prompt: "b hum" }, { start_paragraph: 400, label: "C", prompt: "c hum" }] }, paras(20), fb);
    for (const s of p.segments) expect(s.endParagraph).toBeGreaterThanOrEqual(s.startParagraph);
    expect(p.segments[0].startParagraph).toBe(0);
    expect(p.segments.at(-1)!.endParagraph).toBe(19);
    for (let i = 1; i < p.segments.length; i++) expect(p.segments[i].startParagraph).toBe(p.segments[i - 1].endParagraph + 1);
  });
  it("8 trechos da IA: no máximo 5, contíguos e cobrindo tudo", () => {
    const raw = { segments: Array.from({ length: 8 }, (_, i) => ({ start_paragraph: i * 5, label: `L${i}`, prompt: `place ${i} hum` })) };
    const p = normalizeAmbientPlan(raw, paras(40), fb);
    expect(p.segments.length).toBeLessThanOrEqual(5);
    expect(p.segments[0].startParagraph).toBe(0);
    expect(p.segments.at(-1)!.endParagraph).toBe(39);
  });
  it("prompt/rótulo em português explícito não chega ao prompt de áudio", () => {
    const p = normalizeAmbientPlan({ segments: [{ start_paragraph: 0, label: "Quarto gemendo", prompt: "quarto calmo, ela gemendo e chupando, wind outside" }] }, paras(10), fb);
    expect(p.segments[0].prompt).not.toMatch(/gem|chup/i);
    expect(p.segments[0].prompt).toContain("quarto calmo, wind outside");
    expect(p.segments[0].label).toBe("Quarto");
  });
  it("trecho só com vozes/vocabulário explícito não vira trecho", () => {
    const p = normalizeAmbientPlan({ segments: [{ start_paragraph: 0, label: "x", prompt: "gemidos e suspiros" }] }, paras(10), fb);
    expect(p.fallback).toBe(true);
  });
});

describe("resolveAmbientTracks: bordas", () => {
  const raw = { segments: [
    { startParagraph: 0, endParagraph: 4, startAnchor: "", label: "Bar", prompt: "p", assetId: "A" },
    { startParagraph: 5, endParagraph: 9, startAnchor: "", label: "Rua", prompt: "p", assetId: "B" },
  ] };
  it("texto encolheu para 1 parágrafo: devolve 1 trecho coerente", () => {
    const r = resolveAmbientTracks(raw, paras(1), {})!;
    expect(r).not.toBeNull();
    for (const s of r) expect(s.endParagraph).toBeGreaterThanOrEqual(s.startParagraph);
    expect(r.at(-1)!.endParagraph).toBe(0);
  });
  it("narração com duração mas listen_plan ausente: todos têm segundos (estimado) e encadeados", () => {
    const r = resolveAmbientTracks(raw, paras(10), { narrationSeconds: 100 })!;
    expect(r[0].startSeconds).toBe(0);
    expect(r[0].endSeconds).toBe(r[1].startSeconds);
    expect(r[1].endSeconds).toBe(100);
    expect(r.every((s) => s.estimated)).toBe(true);
  });
});
