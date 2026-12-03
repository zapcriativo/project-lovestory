import { describe, expect, it } from "vitest";
import { segmentForNarration } from "@/lib/story-text";
import { buildNarrationPlan, PAUSE_SCALE, pauseMarker, pauseStyleFor } from "@/lib/ai/narration";

const cast = [
  { name: "Marina", gender: "f" as const },
  { name: "Paulo", gender: "m" as const },
];

describe("segmentForNarration", () => {
  it("atribui a fala pelo nome na marcação e deixa a marcação com o narrador", () => {
    const segs = segmentForNarration("— Vem aqui — disse Marina, baixinho.", cast);
    expect(segs.map((s) => [s.speaker, s.kind, s.text])).toEqual([
      ["Marina", "speech", "Vem aqui"],
      [null, "narration", "disse Marina, baixinho."],
    ]);
  });

  it("separa fala, marcação e fala no mesmo parágrafo", () => {
    const segs = segmentForNarration("— Eu sei — disse Paulo. — Mas não quero.", cast);
    expect(segs.map((s) => [s.speaker, s.text])).toEqual([
      ["Paulo", "Eu sei"],
      [null, "disse Paulo."],
      ["Paulo", "Mas não quero."],
    ]);
  });

  it("resolve pronome pelo gênero quando só há um do gênero", () => {
    const segs = segmentForNarration("— Fica — pediu ele.", cast);
    expect(segs[0].speaker).toBe("Paulo");
  });

  it("não confunde fala que começa com nome e vírgula com marcação", () => {
    const segs = segmentForNarration("— Marina, vem aqui — chamou Paulo.", cast);
    expect(segs[0]).toMatchObject({ speaker: "Paulo", kind: "speech", text: "Marina, vem aqui" });
  });

  it("alterna os falantes quando a fala vem sem marcação", () => {
    const segs = segmentForNarration("— Oi — disse Marina.\n\n— Oi, linda — disse Paulo.\n\n— Como foi o dia?\n\n— Longo.", cast);
    const speech = segs.filter((s) => s.kind === "speech");
    expect(speech.map((s) => s.speaker)).toEqual(["Marina", "Paulo", "Marina", "Paulo"]);
    expect(speech.every((s) => !s.ambiguous)).toBe(true);
  });

  it("marca como ambígua a fala solta sem pista e deixa o narrador no lugar", () => {
    const segs = segmentForNarration("A porta rangeu.\n\n— Quem está aí?", [...cast, { name: "Lia", gender: "f" }]);
    expect(segs[1]).toMatchObject({ speaker: null, kind: "speech", ambiguous: true });
  });

  it("com uma só personagem, ela fala", () => {
    const segs = segmentForNarration("— Boa noite.", [{ name: "Marina" }]);
    expect(segs[0].speaker).toBe("Marina");
    expect(segs[0].ambiguous).toBeUndefined();
  });

  it("parágrafo sem travessão é narração; troca de cena vira pausa longa", () => {
    const segs = segmentForNarration("A noite caiu.\n\n---\n\nDe manhã, ela acordou.", cast);
    expect(segs.map((s) => [s.kind, s.breakAfter])).toEqual([
      ["narration", "scene"],
      ["narration", "paragraph"],
    ]);
  });

  it("ignora acentos e caixa ao procurar o nome", () => {
    const segs = segmentForNarration("— Sim — respondeu LUÍSA.", [{ name: "Luísa" }, { name: "Clara" }]);
    expect(segs[0].speaker).toBe("Luísa");
  });

  it("não altera o texto de entrada (só lê)", () => {
    const body = "— Oi — disse Marina.";
    segmentForNarration(body, cast);
    expect(body).toBe("— Oi — disse Marina.");
  });
});

describe("buildNarrationPlan", () => {
  const voices = new Map([
    ["Marina", "SweetGirl"],
    ["Paulo", "DeepVoiceMan"],
  ]);
  const base = { maxChars: 4000, narratorVoice: "CalmWoman", voices };

  it("junta trechos seguidos da mesma voz e põe pausa na troca de falante", () => {
    const segs = segmentForNarration("Ela sorriu.\n\n— Oi — disse Marina.\n\n— Oi — disse Paulo.", cast);
    const plan = buildNarrationPlan(segs, base);
    expect(plan.map((p) => p.voice)).toEqual(["CalmWoman", "SweetGirl", "CalmWoman", "DeepVoiceMan", "CalmWoman"]);
    expect(plan[0].text).toMatch(/Ela sorriu\. <#0\.5#>$/);
    expect(plan[1].text).toBe("Oi <#0.4#>");
  });

  it("não deixa pausa pendurada no fim do último pedido", () => {
    const plan = buildNarrationPlan(segmentForNarration("Fim.", cast), base);
    expect(plan).toEqual([{ voice: "CalmWoman", text: "Fim." }]);
  });

  it("respeita o limite de caracteres por pedido", () => {
    const body = Array.from({ length: 40 }, (_, i) => `Parágrafo ${i} com algum texto de narração para encher espaço.`).join("\n\n");
    const plan = buildNarrationPlan(segmentForNarration(body, cast), { ...base, maxChars: 500 });
    expect(plan.length).toBeGreaterThan(3);
    expect(plan.every((p) => p.text.length <= 500)).toBe(true);
  });

  it("pausas maiores em cena intensa e sem marcadores quando o modelo não suporta", () => {
    const segs = segmentForNarration("— Oi — disse Marina.\n\n— Oi — disse Paulo.", cast);
    expect(buildNarrationPlan(segs, { ...base, pauseScale: PAUSE_SCALE.intensa })[0].text).toContain("<#0.6#>");
    const plain = buildNarrationPlan(segs, { ...base, pauses: "none" });
    expect(plain.some((p) => p.text.includes("<#"))).toBe(false);
  });

  it("xAI: marcadores [pause]/[long-pause] e nada para pausa curta", () => {
    const xai = { maxChars: 4000, narratorVoice: "ara", voices: new Map([["Marina", "luna"], ["Paulo", "rex"]]), pauses: "xai" as const };
    const plan = buildNarrationPlan(segmentForNarration("Ela sorriu.\n\n— Oi — disse Marina.\n\n---\n\nDe manhã, tudo mudou.", cast), xai);
    expect(plan.map((p) => p.voice)).toEqual(["ara", "luna", "ara"]);
    expect(plan[0].text).toBe("Ela sorriu.");
    expect(plan[1].text).toBe("Oi");
    expect(plan[2].text).toContain("disse Marina. [long-pause] De manhã");
    expect(plan.some((p) => p.text.includes("<#"))).toBe(false);
    // cena intensa: troca de parágrafo (0,5 × 1,5 = 0,75 s) já ganha [pause]
    const intense = buildNarrationPlan(segmentForNarration("Ela sorriu.\n\n— Oi — disse Marina.", cast), { ...xai, pauseScale: PAUSE_SCALE.intensa });
    expect(intense[0].text).toBe("Ela sorriu. [pause]");
  });

  it("marcador por modelo", () => {
    expect(pauseStyleFor("tts-xai-v1")).toBe("xai");
    expect(pauseStyleFor("tts-minimax-speech-02-hd")).toBe("minimax");
    expect(pauseStyleFor("tts-kokoro")).toBe("none");
    expect(pauseMarker(0.4, "xai")).toBe("");
    expect(pauseMarker(0.7, "xai")).toBe("[pause]");
    expect(pauseMarker(1.2, "xai")).toBe("[long-pause]");
    expect(pauseMarker(0.4, "minimax")).toBe("<#0.4#>");
    expect(pauseMarker(9, "minimax")).toBe("<#5.0#>");
    expect(pauseMarker(1, "none")).toBe("");
  });

  it("preserva o conteúdo: sem os marcadores, as palavras são as mesmas e na mesma ordem", () => {
    const body = "A sala estava vazia.\n\n— Cheguei cedo — disse Marina.\n\n— Eu sei.\n\n---\n\nDe manhã, tudo mudou.";
    const plan = buildNarrationPlan(segmentForNarration(body, cast), base);
    const spoken = plan.map((p) => p.text.replace(/<#[\d.]+#>/g, "")).join(" ").replace(/\s+/g, " ");
    const words = (t: string) => t.replace(/[—]/g, " ").split(/\s+/).filter(Boolean);
    expect(words(spoken)).toEqual(words("A sala estava vazia. Cheguei cedo disse Marina. Eu sei. De manhã, tudo mudou."));
  });
});
