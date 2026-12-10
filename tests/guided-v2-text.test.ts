import { beforeEach, describe, expect, it, vi } from "vitest";
import { splitGuidedMusicTags, stripMusicTags } from "@/lib/guided/tags";
import { guidedTtsCharacters, guidedTtsParts, guidedTtsRequests, guidedTtsText, resolveGuidedDelivery } from "@/lib/guided/speech-text";
import { filterGuidedVariety, isRoboticPronounPattern } from "@/lib/guided/variety";
import {
  buildGuidedActLinesPrompt,
  buildGuidedPoolLinesPrompt,
  GUIDED_INTRO_EXAMPLE,
  GUIDED_MAX_CHARS,
  GUIDED_STYLE_EXAMPLES,
  normalizeGuidedLine,
  parseGuidedActLines,
  parseGuidedPoolLines,
} from "@/lib/guided/prompts";
import { GUIDED_LINE_KIND_LABELS, GUIDED_LINE_KINDS, GUIDED_POOL_KINDS, GUIDED_TAGS, GUIDED_STYLE_VERSION } from "@/lib/guided/options";
import { guidedLinesCostUsd, guidedLinesPerCall, guidedNarrationCostUsd, guidedNarrationRequests } from "@/lib/guided/estimate";
import { parseAudioParts } from "@/lib/guided/catalog";

const XAI = "tts-xai-v1";

describe("marcas de música", () => {
  it("divide a fala nas marcas e a ação vai na parte depois da marca", () => {
    expect(splitGuidedMusicTags("Vou colocar uma música… [playmusic] Pronto! Vamos?")).toEqual([
      { text: "Vou colocar uma música…", music: null },
      { text: "Pronto! Vamos?", music: "play" },
    ]);
  });
  it("tag no começo → ação no primeiro cue; no fim → parte extra sem texto", () => {
    expect(splitGuidedMusicTags("[playmusic] Pronto!")).toEqual([{ text: "Pronto!", music: "play" }]);
    expect(splitGuidedMusicTags("Até já. [pausemusic]")).toEqual([{ text: "Até já.", music: null }, { text: "", music: "pause" }]);
  });
  it("várias marcas, marcas seguidas (vale a última) e sem marca", () => {
    expect(splitGuidedMusicTags("A [playmusic] B [pausemusic] C").map((p) => p.music)).toEqual([null, "play", "pause"]);
    expect(splitGuidedMusicTags("A [playmusic][pausemusic] B")).toEqual([{ text: "A", music: null }, { text: "B", music: "pause" }]);
    expect(splitGuidedMusicTags("só texto [breath]")).toEqual([{ text: "só texto [breath]", music: null }]);
    expect(splitGuidedMusicTags("   ")).toEqual([]);
  });
  it("stripMusicTags tira só as de música", () => {
    expect(stripMusicTags("Oi [breath] [playmusic]  pronto")).toBe("Oi [breath] pronto");
  });
});

describe("texto para o TTS xAI", () => {
  it("[moan_whisper] → <whisper>[moan]</whisper> e [moan_loud] → <loud>[moan]</loud>", () => {
    expect(guidedTtsText("Ah… [moan_whisper] assim.", XAI, { kind: "incentivo" })).toBe("<soft>Ah… <whisper>[moan]</whisper> assim.</soft>");
    // <soft> nunca envolve <loud>: o trecho alto fica de fora e os lados continuam suaves.
    expect(guidedTtsText("Isso. [moan_loud] Não para.", XAI, { kind: "incentivo" })).toBe("<soft>Isso.</soft> <loud>[moan]</loud> <soft>Não para.</soft>");
    expect(guidedTtsText("Ah [moan_loud]", XAI, { delivery: "plain" })).toBe("Ah <loud>[moan]</loud>");
  });
  it("outros modelos removem todas as marcas, inclusive as novas", () => {
    expect(guidedTtsText("Ah [moan_loud] sim [moan_whisper] [pause] ok [breath].", "tts-kokoro")).toBe("Ah sim ok .");
    expect(guidedTtsText("Ah [playmusic] sim", "tts-kokoro")).toBe("Ah sim");
  });
  it("marcas de música nunca chegam ao TTS", () => {
    expect(guidedTtsText("Pronto [playmusic] vamos [pausemusic]", XAI, { delivery: "plain" })).toBe("Pronto vamos");
  });
  it("<soft> só em intimidade: introdução e pular saem sem embrulho; 2+ '!' também; delivery manda", () => {
    expect(guidedTtsText("Oi, que bom!", XAI, { kind: "intro" })).toBe("Oi, que bom!");
    expect(guidedTtsText("Tudo bem, vamos…", XAI, { kind: "pular" })).toBe("Tudo bem, vamos…");
    expect(guidedTtsText("Isso, assim.", XAI, { kind: "continuar" })).toBe("<soft>Isso, assim.</soft>");
    expect(resolveGuidedDelivery("Que delícia! Vai! Vai!", { kind: "incentivo" })).toBe("plain");
    expect(resolveGuidedDelivery("Oi", { kind: "intro", delivery: "soft" })).toBe("soft");
    expect(resolveGuidedDelivery("Oi", { kind: "instrucao", delivery: "plain" })).toBe("plain");
    // sem tipo (prévia da voz): como sempre, em <soft>
    expect(guidedTtsText("Isso [breath] assim.", XAI)).toBe("<soft>Isso [breath] assim.</soft>");
  });
  it("pontuação vira pausa: '……' → [pause], '………' → [long-pause], '…' simples fica, pausa no fim é descartada", () => {
    expect(guidedTtsText("Vem…… devagar", XAI, { delivery: "plain" })).toBe("Vem [pause] devagar");
    expect(guidedTtsText("Vem……… devagar", XAI, { delivery: "plain" })).toBe("Vem [long-pause] devagar");
    expect(guidedTtsText("Vem… devagar", XAI, { delivery: "plain" })).toBe("Vem… devagar");
    expect(guidedTtsText("Pronto [pause]", XAI, { delivery: "plain" })).toBe("Pronto");
    expect(guidedTtsText("Pronto……", XAI, { delivery: "plain" })).toBe("Pronto");
  });
  it("partes, caracteres e pedidos: uma parte por trecho falado", () => {
    const text = "Vou colocar uma música [playmusic] Pronto! [pausemusic]";
    const parts = guidedTtsParts(text, XAI, { kind: "intro" });
    expect(parts.map((p) => [p.text, p.music])).toEqual([["Vou colocar uma música", null], ["Pronto!", "play"]]);
    expect(guidedTtsRequests([text], XAI)).toBe(2);
    expect(guidedTtsCharacters([{ text, kind: "intro" }], XAI)).toBe("Vou colocar uma música".length + "Pronto!".length);
    expect(guidedNarrationRequests(["a", "b [playmusic] c"], XAI)).toBe(3);
    expect(guidedNarrationCostUsd([{ text, kind: "intro" }], XAI)).toBeGreaterThan(0);
  });
});

describe("normalizeGuidedLine com as marcas novas", () => {
  it("aceita as marcas de gemido e de música; tira desconhecidas", () => {
    expect(normalizeGuidedLine("Ah… [MOAN_WHISPER] vem [playmusic] pronto [pausemusic] [gemido]", "intro")).toBe("Ah… [moan_whisper] vem [playmusic] pronto [pausemusic]");
    expect(normalizeGuidedLine("Ah [moan_loud] sim", "incentivo")).toBe("Ah [moan_loud] sim");
  });
  it("conta sons (incluindo os novos) e deixa só 2; 'pular' não leva marca de música", () => {
    const out = normalizeGuidedLine("[moan_whisper] Ah [moan_loud] sim [sigh] ok", "incentivo");
    expect((out.match(/\[(moan|sigh|breath)/g) ?? []).length).toBe(2);
    expect(normalizeGuidedLine("Tudo bem [playmusic] vamos", "pular")).toBe("Tudo bem vamos");
  });
  it("pontuação excessiva e reticências", () => {
    expect(normalizeGuidedLine("Vem!!! Vem... agora?? Sim....", "incentivo")).toBe("Vem! Vem… agora? Sim…");
  });
  it("só marcas (inclusive de música) não é fala", () => {
    expect(normalizeGuidedLine("[playmusic] [moan_loud]", "intro")).toBe("");
  });
  it("limites novos: continuar e pular são curtas; o corte não deixa marca pela metade", () => {
    expect(GUIDED_MAX_CHARS.continuar).toBeLessThanOrEqual(120);
    const cut = normalizeGuidedLine(`${"palavra ".repeat(12)}[moan_whis`, "continuar");
    expect(cut).not.toMatch(/\[/);
  });
  it("a introdução de exemplo cabe no limite e normaliza sem perder as marcas", () => {
    expect(GUIDED_INTRO_EXAMPLE.length).toBeLessThanOrEqual(GUIDED_MAX_CHARS.intro);
    expect(normalizeGuidedLine(GUIDED_INTRO_EXAMPLE, "intro")).toContain("[playmusic]");
  });
});

describe("kinds, rótulos e legenda das marcas", () => {
  it("continuar e pular entram nos kinds, no banco geral e nos rótulos pt-BR", () => {
    expect(GUIDED_LINE_KINDS).toEqual(expect.arrayContaining(["continuar", "pular"]));
    expect(GUIDED_POOL_KINDS).toEqual(expect.arrayContaining(["continuar", "pular"]));
    expect(GUIDED_LINE_KIND_LABELS.continuar).toBe("Continuar (preenchimento)");
    expect(GUIDED_LINE_KIND_LABELS.pular).toBe("Pular para o próximo");
  });
  it("GUIDED_TAGS traz as 9 marcas com rótulo e descrição", () => {
    expect(GUIDED_TAGS.map((t) => t.tag)).toEqual(["[breath]", "[sigh]", "[moan]", "[moan_loud]", "[moan_whisper]", "[pause]", "[pauseXs]", "[playmusic]", "[pausemusic]"]);
    expect(GUIDED_TAGS.every((t) => t.label && t.hint)).toBe(true);
    expect(GUIDED_STYLE_VERSION).toBe(2);
  });
  it("custo e quantidade por tipo no banco geral", () => {
    expect(guidedLinesPerCall("pool", "continuar")).toBe(12);
    expect(guidedLinesPerCall("pool", "pular")).toBe(6);
    expect(guidedLinesPerCall("pool")).toBeGreaterThan(guidedLinesPerCall("pool", "continuar") + guidedLinesPerCall("pool", "pular"));
    expect(guidedLinesCostUsd("pool", "continuar")).toBeLessThan(guidedLinesCostUsd("pool"));
  });
  it("parseAudioParts valida o jsonb", () => {
    expect(parseAudioParts(null)).toBeNull();
    expect(parseAudioParts([{ path: "a.mp3", seconds: 2, music: "play", text: "x" }, { path: null, seconds: 0, music: "pause", text: "" }])).toHaveLength(2);
    expect(parseAudioParts([{ path: null, seconds: 0, music: null }])).toBeNull();
    expect(parseAudioParts("lixo")).toBeNull();
  });
});

describe("prompts no estilo conversa natural", () => {
  const user = (p: { messages: { role: string; content: string }[] }) => p.messages.find((m) => m.role === "user")!.content;
  const system = (p: { messages: { role: string; content: string }[] }) => p.messages.find((m) => m.role === "system")!.content;
  const act = { name: "Beijo", phase: "aquecimento" as const, description: "Beijo lento." };

  it("regras de estilo, variedade, pontuação e marcas no prompt de sistema", () => {
    const sys = system(buildGuidedActLinesPrompt({ act, level: 2 }));
    for (const needle of ["PRESENTE", "ele faça… ela faça", "(UM caractere só", "[moan_loud]", "[moan_whisper]", "além disso", "Emoção e prazer contidos"]) expect(sys).toContain(needle);
  });
  it("exemplos por tipo e exigência de variedade no lote", () => {
    const a = user(buildGuidedActLinesPrompt({ act, level: 1 }));
    expect(a).toContain(GUIDED_STYLE_EXAMPLES.instrucao[0]);
    expect(a).toContain("Variedade OBRIGATÓRIA");
    const pool = user(buildGuidedPoolLinesPrompt({ level: 2 }));
    for (const k of ["intro", "continuar", "pular", "transicao"] as const) expect(pool).toContain(GUIDED_STYLE_EXAMPLES[k][0]);
    // O banco geral não pede mais `final` (o final é um ato).
    expect(pool).not.toContain(GUIDED_STYLE_EXAMPLES.final[0]);
    expect(pool).not.toContain('"finals"');
    for (const k of Object.keys(GUIDED_STYLE_EXAMPLES) as (keyof typeof GUIDED_STYLE_EXAMPLES)[]) expect(GUIDED_STYLE_EXAMPLES[k].length).toBeGreaterThanOrEqual(3);
    expect(pool).toContain("[playmusic]");
  });
  it("nível 1 proíbe gemido alto; nível 2 permite com parcimônia", () => {
    expect(user(buildGuidedPoolLinesPrompt({ level: 1 }))).toMatch(/NUNCA use \[moan_loud\]/);
    expect(user(buildGuidedPoolLinesPrompt({ level: 2 }))).toMatch(/\[moan_loud\] \(alto/);
  });
  it("pool pede continuar (12) e pular (6) por padrão e aceita só um tipo", () => {
    const all = buildGuidedPoolLinesPrompt({ level: 1 });
    const schema = all.jsonSchema.schema as { properties: Record<string, { minItems?: number }>; required: string[] };
    expect(schema.properties.continues.minItems).toBe(12);
    expect(schema.properties.skips.minItems).toBe(6);
    const one = buildGuidedPoolLinesPrompt({ level: 1, kinds: ["continuar"] });
    const s1 = one.jsonSchema.schema as { required: string[] };
    expect(s1.required).toEqual(["continues"]);
    expect(user(one)).not.toContain('"intros"');
    // regras de segurança e consentimento continuam no sistema em todos os pedidos
    expect(system(one)).toMatch(/pessoas reais/);
  });
  it("o parse cobre continuar/pular, troca [moan_loud] no nível 1 e só deixa [playmusic] na introdução", () => {
    const lines = parseGuidedPoolLines({ intros: ["Oi [playmusic] pronto"], continues: ["Continuem… [moan_loud]"], skips: ["Tudo bem [playmusic] vamos"], finals: [], transitions: [], toys: {} }, 1);
    expect(lines.map((l) => [l.kind, l.text])).toEqual([
      ["intro", "Oi [playmusic] pronto"],
      ["continuar", "Continuem… [moan]"],
      ["pular", "Tudo bem vamos"],
    ]);
    const act2 = parseGuidedActLines({ instructions: ["Fiquem [playmusic] juntos [moan_loud]"], encouragements: [] }, 2);
    expect(act2[0].text).toBe("Fiquem juntos [moan_loud]");
  });
});

describe("filtro de variedade", () => {
  const L = (text: string, kind: "instrucao" | "incentivo" | "continuar" = "instrucao") => ({ kind, toy: null, text });
  it("descarta duplicata exata (ignorando marca, pontuação, caixa e acento)", () => {
    const { kept, rejected } = filterGuidedVariety([L("Isso, assim mesmo."), L("ISSO assim mesmo! [breath]")]);
    expect(kept).toHaveLength(1);
    expect(rejected[0].reason).toBe("duplicate");
  });
  it("descarta as que começam com as mesmas 3 palavras além do limite (1 nas longas, 2 nas curtas)", () => {
    const long = filterGuidedVariety([L("Fiquem de frente, bem perto."), L("Fiquem de frente e se olhem."), L("Agora deitem devagar.")]);
    expect(long.kept.map((l) => l.text)).toEqual(["Fiquem de frente, bem perto.", "Agora deitem devagar."]);
    expect(long.rejected[0].reason).toBe("same_start");
    const short = filterGuidedVariety([L("Isso, assim mesmo.", "incentivo"), L("Isso, assim mesmo, devagar.", "incentivo"), L("Isso, assim mesmo, hum.", "incentivo")]);
    expect(short.kept).toHaveLength(2);
  });
  it("grupos diferentes não se afetam", () => {
    const { kept } = filterGuidedVariety([L("Continuem assim agora.", "continuar"), L("Continuem assim agora também.", "incentivo")]);
    expect(kept).toHaveLength(2);
  });
  it("pega o molde robótico 'ele faça… ela faça…'", () => {
    expect(isRoboticPronounPattern("Ele deite de costas. Ela sente em cima. Ele segure a cintura dela.")).toBe(true);
    expect(isRoboticPronounPattern("Ela fique de joelhos e ele coloque a mão na nuca dela.")).toBe(true);
    expect(isRoboticPronounPattern("Fiquem de frente, bem pertinho. Coloque as mãos no rosto dela, e você, a mão na nuca dele.")).toBe(false);
    expect(isRoboticPronounPattern("Ela sente cada toque, e ele sente a respiração dela. Hum, que delícia de ver.")).toBe(false);
    expect(isRoboticPronounPattern("Ele faça isso. Ela faça aquilo. Ele toque devagar. Ela beije o pescoço.")).toBe(true);
    expect(isRoboticPronounPattern("Ele senta na beirada da cama e ela vem de joelhos na frente dele.")).toBe(false);
    const { rejected } = filterGuidedVariety([L("Ele deite de costas. Ela sente em cima. Ele segure a cintura.")]);
    expect(rejected[0].reason).toBe("robotic");
  });
  it("os exemplos de estilo do próprio prompt passam pelo filtro de variedade", () => {
    for (const [kind, examples] of Object.entries(GUIDED_STYLE_EXAMPLES)) {
      const { rejected } = filterGuidedVariety(examples.map((text) => ({ kind: kind as "intro", toy: null, text })));
      expect(rejected, kind).toEqual([]);
    }
  });
});

// Narração em partes: Venice e storage de mentira.
const speech = vi.fn();
const upload = vi.fn();
const remove = vi.fn();
vi.mock("@/lib/venice/client", () => ({ speechWithRateLimit: (...a: unknown[]) => speech(...a) }));
vi.mock("@/lib/storage", () => ({ storage: () => ({ upload: (...a: unknown[]) => upload(...a), remove: (...a: unknown[]) => remove(...a) }) }));
vi.mock("@/lib/mp3", () => ({ mp3DurationSeconds: () => 2 }));

describe("narrateGuidedLineAudio (partes)", () => {
  beforeEach(() => {
    speech.mockReset().mockResolvedValue({ audio: Buffer.from("mp3"), rate: null });
    upload.mockReset().mockResolvedValue({ error: null });
    remove.mockReset().mockResolvedValue({ error: null });
  });
  const voice = { voice: "ara", model: "tts-minimax-speech-02-hd", speed: 0.9 };

  it("sem marca de música: um arquivo só e parts nulo", async () => {
    const { narrateGuidedLineAudio } = await import("@/lib/guided/speech");
    const out = await narrateGuidedLineAudio({ id: "L1", text: "Isso, assim." }, voice);
    expect(speech).toHaveBeenCalledTimes(1);
    expect(out.parts).toBeNull();
    expect(out.seconds).toBe(2);
  });

  it("com marcas: um pedido e um arquivo por parte, nada de marca no TTS, parte final só com a ação", async () => {
    const { narrateGuidedLineAudio } = await import("@/lib/guided/speech");
    const out = await narrateGuidedLineAudio({ id: "L2", text: "Vou colocar [playmusic] Pronto! [pausemusic]", kind: "intro" }, voice);
    expect(speech).toHaveBeenCalledTimes(2);
    expect(speech.mock.calls.map((c) => c[0])).toEqual(["Vou colocar", "Pronto!"]);
    expect(upload).toHaveBeenCalledTimes(2);
    expect(out.parts).toHaveLength(3);
    expect(out.parts![0]).toMatchObject({ music: null, seconds: 2, text: "Vou colocar" });
    expect(out.parts![1]).toMatchObject({ music: "play", text: "Pronto!" });
    expect(out.parts![2]).toEqual({ path: null, seconds: 0, music: "pause", text: "" });
    expect(out.path).toBe(out.parts![0].path);
    expect(out.seconds).toBe(4);
    // a mesma velocidade (com a variação) nas duas partes
    expect(speech.mock.calls[0][1].speed).toBe(speech.mock.calls[1][1].speed);
  });

  it("falha numa parte apaga as partes já gravadas", async () => {
    const { narrateGuidedLineAudio } = await import("@/lib/guided/speech");
    speech.mockResolvedValueOnce({ audio: Buffer.from("mp3"), rate: null }).mockRejectedValueOnce(new Error("TTS caiu"));
    await expect(narrateGuidedLineAudio({ id: "L3", text: "A [playmusic] B" }, voice)).rejects.toThrow("TTS caiu");
    expect(remove).toHaveBeenCalledTimes(1);
    expect(remove.mock.calls[0][0]).toHaveLength(1);
  });

  it("falha no meio: o erro leva o custo das partes já cobradas (sem `cause`)", async () => {
    const { narrateGuidedLineAudio, spentCostOf } = await import("@/lib/guided/speech");
    speech.mockResolvedValueOnce({ audio: Buffer.from("mp3"), rate: null }).mockRejectedValueOnce(new Error("TTS caiu"));
    const err = await narrateGuidedLineAudio({ id: "L4", text: "Primeira parte [playmusic] Segunda parte" }, voice).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    expect((err as Error).message).toBe("TTS caiu");
    expect("cause" in (err as object)).toBe(false);
    expect(spentCostOf(err)).toBeGreaterThan(0);
    // Falha logo na 1ª parte: nada foi cobrado.
    speech.mockRejectedValueOnce(new Error("sem crédito"));
    const first = await narrateGuidedLineAudio({ id: "L5", text: "Só uma parte" }, voice).catch((e: unknown) => e);
    expect(spentCostOf(first)).toBe(0);
  });

  it("variação de velocidade fica em ±4% e dentro de 0,7–1,5", async () => {
    const { jitterGuidedSpeed } = await import("@/lib/guided/speech");
    for (let i = 0; i < 200; i++) {
      const v = jitterGuidedSpeed(0.9);
      expect(v).toBeGreaterThanOrEqual(0.86);
      expect(v).toBeLessThanOrEqual(0.94);
    }
    expect(jitterGuidedSpeed(0.9, () => 0)).toBe(0.86);
    expect(jitterGuidedSpeed(0.9, () => 1)).toBe(0.94);
    expect(jitterGuidedSpeed(0.7, () => 0)).toBe(0.7);
    expect(jitterGuidedSpeed(1.5, () => 1)).toBe(1.5);
  });
});

describe("resolveGuidedLineEdit (salvar sem mudar o texto não renormaliza nem apaga áudio)", () => {
  it("texto bruto igual ao gravado: nada muda, mesmo que a limpeza de hoje o escrevesse diferente", async () => {
    const { resolveGuidedLineEdit } = await import("@/lib/guided/prompts");
    const stored = "Oi!!! tudo bem??? ... [Moan] ok";
    expect(resolveGuidedLineEdit(stored, stored, "incentivo")).toEqual({ text: stored, changed: false });
  });
  it("texto diferente: normaliza e marca como mudado; só limpeza igual ao gravado não conta como mudança", async () => {
    const { resolveGuidedLineEdit, normalizeGuidedLine } = await import("@/lib/guided/prompts");
    const out = resolveGuidedLineEdit("Respire fundo... [moan]  agora", "Respire.", "incentivo");
    expect(out?.changed).toBe(true);
    expect(out?.text).toBe(normalizeGuidedLine("Respire fundo... [moan]  agora", "incentivo"));
    const same = normalizeGuidedLine("Vai, assim.  ", "incentivo");
    expect(resolveGuidedLineEdit("Vai, assim.  ", same, "incentivo")).toEqual({ text: same, changed: false });
  });
  it("texto que a limpeza deixa vazio: null", async () => {
    const { resolveGuidedLineEdit } = await import("@/lib/guided/prompts");
    expect(resolveGuidedLineEdit("   ", "algo", "incentivo")).toBeNull();
  });
});
