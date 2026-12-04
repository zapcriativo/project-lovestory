import { describe, expect, it } from "vitest";
import { segmentForNarration } from "@/lib/story-text";
import {
  AUDIO_GAP,
  buildNarrationPlan,
  estimateSceneSeconds,
  PAUSE_SCALE,
  pauseMarker,
  pauseStyleFor,
  sceneSecondsFromTimings,
  speechForTts,
  vocalization,
} from "@/lib/ai/narration";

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
    // Fala ganha pontuação final (o travessão da marcação a deixava sem ponto).
    expect(plan[1].text).toBe("Oi. <#0.4#>");
  });

  it("não deixa pausa pendurada no fim do último pedido", () => {
    const plan = buildNarrationPlan(segmentForNarration("Fim.", cast), base);
    expect(plan.map((p) => ({ voice: p.voice, text: p.text }))).toEqual([{ voice: "CalmWoman", text: "Fim." }]);
  });

  it("respeita o limite de caracteres por pedido", () => {
    const body = Array.from({ length: 40 }, (_, i) => `Parágrafo ${i} com algum texto de narração para encher espaço.`).join("\n\n");
    const plan = buildNarrationPlan(segmentForNarration(body, cast), { ...base, maxChars: 500 });
    expect(plan.length).toBeGreaterThan(3);
    expect(plan.every((p) => p.text.length <= 500)).toBe(true);
  });

  it("pausas maiores em cena intensa e sem marcadores quando o modelo não suporta", () => {
    const segs = segmentForNarration("— Oi — disse Marina.\n\n— Oi — disse Paulo.", cast);
    // 0,4 × 1,2 = 0,48 s (a escala da intensa caiu de 1,5 para 1,2: menos buracos).
    expect(buildNarrationPlan(segs, { ...base, pauseScale: PAUSE_SCALE.intensa })[0].text).toContain("<#0.5#>");
    const plain = buildNarrationPlan(segs, { ...base, pauses: "none" });
    expect(plain.some((p) => p.text.includes("<#"))).toBe(false);
  });

  it("xAI: marcadores [pause]/[long-pause] e nada para pausa curta", () => {
    const xai = { maxChars: 4000, narratorVoice: "ara", voices: new Map([["Marina", "luna"], ["Paulo", "rex"]]), pauses: "xai" as const };
    const plan = buildNarrationPlan(segmentForNarration("Ela sorriu.\n\n— Oi — disse Marina.\n\n---\n\nDe manhã, tudo mudou.", cast), xai);
    expect(plan.map((p) => p.voice)).toEqual(["ara", "luna", "ara"]);
    expect(plan[0].text).toBe("Ela sorriu.");
    // Personagem no xAI: fala pontuada e embrulhada em <soft> (padrão).
    expect(plan[1].text).toBe("<soft>Oi.</soft>");
    expect(plan[2].text).toContain("disse Marina. [long-pause] De manhã");
    expect(plan.some((p) => p.text.includes("<#"))).toBe(false);
    // cena intensa (escala 1,2): troca de parágrafo (0,5 × 1,2 = 0,6 s) NÃO ganha mais [pause]
    const intense = buildNarrationPlan(segmentForNarration("Ela sorriu.\n\n— Oi — disse Marina.", cast), { ...xai, pauseScale: PAUSE_SCALE.intensa });
    expect(intense[0].text).toBe("Ela sorriu.");
    expect(buildNarrationPlan(segmentForNarration("— Oi — disse Marina.", cast), { ...xai, characterStyle: "plain" })[0].text).toBe("Oi.");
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
    const words = (t: string) => t.replace(/[—.,…]/g, " ").split(/\s+/).filter(Boolean);
    expect(words(spoken)).toEqual(words("A sala estava vazia. Cheguei cedo disse Marina. Eu sei. De manhã, tudo mudou."));
  });
});

describe("falas das personagens (menos robotizadas)", () => {
  it("pontuação final natural, sem travessões nem aspas soltas", () => {
    expect(speechForTts("Aquilo vem pra cá")).toBe("Aquilo vem pra cá.");
    expect(speechForTts("Marina, vem aqui,")).toBe("Marina, vem aqui.");
    expect(speechForTts("Eu acho", true)).toBe("Eu acho…");
    expect(speechForTts("Será...")).toBe("Será…");
    expect(speechForTts("“Vem”")).toBe("Vem.");
    expect(speechForTts("Para! —")).toBe("Para!");
    expect(speechForTts("Quanto tempo?")).toBe("Quanto tempo?");
    expect(speechForTts("  ")).toBe("");
  });

  it("fala interrompida pela marcação continua com reticências; o narrador lê a marcação", () => {
    const xai = { maxChars: 4000, narratorVoice: "ara", voices: new Map([["Marina", "luna"], ["Paulo", "rex"]]), pauses: "xai" as const, gaps: "audio" as const };
    const plan = buildNarrationPlan(segmentForNarration("— Eu acho — disse Marina — que sim.", cast), xai);
    expect(plan.map((p) => [p.voice, p.text])).toEqual([
      ["luna", "<soft>Eu acho…</soft>"],
      ["ara", "disse Marina"],
      ["luna", "<soft>que sim.</soft>"],
    ]);
  });
});

describe("pausas controladas na montagem (modo audio)", () => {
  const xai = { maxChars: 4000, narratorVoice: "ara", voices: new Map([["Marina", "luna"], ["Paulo", "rex"]]), pauses: "xai" as const, gaps: "audio" as const };

  it("sem marcador no fim do pedido; gapAfter por tipo de pausa e escala da intensidade", () => {
    const body = "Ela sorriu.\n\n— Oi — disse Marina.\n\n---\n\nDe manhã, tudo mudou.";
    const plan = buildNarrationPlan(segmentForNarration(body, cast), xai);
    expect(plan.every((p) => !/\[(long-)?pause\]$/.test(p.text.replace(/<\/soft>$/, "")))).toBe(true);
    expect(plan.map((p) => p.gapAfter)).toEqual([AUDIO_GAP.paragraph, AUDIO_GAP.speakerChange, undefined]);
    // Troca de cena dentro do mesmo pedido: [pause] (não mais [long-pause]).
    expect(plan[2].text).toContain("disse Marina. [pause] De manhã");
    const intensa = buildNarrationPlan(segmentForNarration(body, cast), { ...xai, pauseScale: PAUSE_SCALE.intensa });
    expect(intensa[0].gapAfter).toBeCloseTo(AUDIO_GAP.paragraph * 1.2, 2);
  });

  it("guarda os parágrafos de cada pedido e quebra o plano no começo e depois do fim da cena", () => {
    const body = Array.from({ length: 8 }, (_, i) => `Parágrafo ${i} da narração.`).join("\n\n");
    const segs = segmentForNarration(body, cast);
    expect(buildNarrationPlan(segs, xai)).toHaveLength(1);
    const plan = buildNarrationPlan(segs, { ...xai, breakBefore: new Set([3, 6]) });
    expect(plan.map((p) => p.paragraphs)).toEqual([
      [0, 2],
      [3, 5],
      [6, 7],
    ]);
    expect(plan.map((p) => p.voice)).toEqual(["ara", "ara", "ara"]);
  });

  it("micro-vocalizações alternam", () => {
    expect(vocalization("moan_soft", 0)).not.toBe(vocalization("moan_soft", 1));
    expect(vocalization("sigh", 2)).toBe(vocalization("sigh", 0));
  });
});

describe("marcação da cena em segundos", () => {
  const plan = [
    { voice: "ara", text: "a", paragraphs: [0, 2] as [number, number] },
    { voice: "ara", text: "b", paragraphs: [3, 5] as [number, number] },
    { voice: "luna", text: "c", paragraphs: [5, 5] as [number, number] },
    { voice: "ara", text: "d", paragraphs: [6, 7] as [number, number] },
  ];
  const timings = [
    { start: 0, end: 30 },
    { start: 30.5, end: 60 },
    { start: 60.3, end: 62 },
    { start: 62.5, end: 90 },
  ];

  it("exata quando o plano quebra nos limites da cena", () => {
    expect(sceneSecondsFromTimings(plan, timings, { start: 3, end: 5 })).toEqual({ startSeconds: 30.5, endSeconds: 62 });
  });

  it("proporcional dentro de um pedido que cobre a cena só em parte", () => {
    expect(sceneSecondsFromTimings(plan, timings, { start: 1, end: 1 })).toEqual({ startSeconds: 10, endSeconds: 20 });
  });

  it("sem pedido na cena: null", () => {
    expect(sceneSecondsFromTimings(plan, timings, { start: 20, end: 22 })).toBeNull();
  });

  it("estimativa para narração antiga: proporção dos caracteres", () => {
    const paragraphs = ["a".repeat(99), "b".repeat(99), "c".repeat(99), "d".repeat(99)];
    expect(estimateSceneSeconds(paragraphs, { start: 1, end: 2 }, 400)).toEqual({ startSeconds: 100, endSeconds: 300 });
    expect(estimateSceneSeconds(paragraphs, { start: 1, end: 2 }, 0)).toBeNull();
  });
});
