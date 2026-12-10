import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  hasMusicTags,
  hasSilenceTags,
  invalidSilenceMarks,
  narrationKey,
  parseSilenceSeconds,
  silenceMarksError,
  splitGuidedMusicTags,
  stripMusicTags,
  tokenizeGuidedLine,
} from "@/lib/guided/tags";
import { guidedTtsCharacters, guidedTtsParts, guidedTtsRequests, guidedTtsText } from "@/lib/guided/speech-text";
import { guidedNarrationCostUsd } from "@/lib/guided/estimate";
import { normalizeGuidedLine, parseGuidedPoolLines, violatesGuidedLevel } from "@/lib/guided/prompts";
import { buildGuidedPlan, GUIDED_TIMING, seededRandom, type CatalogAct, type CatalogLine, type CatalogLinePart, type GuidedCue } from "@/lib/guided/session";
import { DEFAULT_GUIDED_OPTIONS, GUIDED_TAGS, tagInsertText } from "@/lib/guided/options";
import { cleanCaption, GuidedTimeline, type TimelineCue } from "@/components/guided-timeline";
import { insertTag } from "@/app/(app)/admin/prazer-guiado/insert-tag";

// Marca de silêncio [pauseXs] (X = segundos, de 1 a 60): feita pelo player, sem áudio e sem custo de TTS.

const XAI = "tts-xai-v1";

describe("parser: [pauseXs]", () => {
  it("aceita inteiro, decimal com ponto ou vírgula, espaços e qualquer caixa", () => {
    expect(tokenizeGuidedLine("a [pause8s] b")).toEqual([{ kind: "text", text: "a" }, { kind: "silence", seconds: 8 }, { kind: "text", text: "b" }]);
    expect(tokenizeGuidedLine("a [ pause 8s ] b")[1]).toEqual({ kind: "silence", seconds: 8 });
    expect(tokenizeGuidedLine("a [PAUSE2.5S] b")[1]).toEqual({ kind: "silence", seconds: 2.5 });
    expect(tokenizeGuidedLine("a [Pause 2,5 s] b")[1]).toEqual({ kind: "silence", seconds: 2.5 });
    expect(tokenizeGuidedLine("a [pause60s] b")[1]).toEqual({ kind: "silence", seconds: 60 });
    expect(tokenizeGuidedLine("a [pause1s] b")[1]).toEqual({ kind: "silence", seconds: 1 });
  });

  it("limite 1–60 s: fora disso a marca é ignorada e o texto dos dois lados segue junto", () => {
    for (const bad of ["[pause0s]", "[pause0.5s]", "[pause61s]", "[pause999s]", "[pause-3s]", "[pause1.2.3s]"]) {
      expect(tokenizeGuidedLine(`Fica assim ${bad} agora vai`)).toEqual([{ kind: "text", text: "Fica assim agora vai" }]);
      expect(hasSilenceTags(`a ${bad} b`)).toBe(false);
      expect(stripMusicTags(`Fica assim ${bad} agora`)).toBe("Fica assim agora");
    }
    expect(parseSilenceSeconds("60")).toBe(60);
    expect(parseSilenceSeconds("60,01")).toBeNull();
    expect(parseSilenceSeconds("abc")).toBeNull();
  });

  it("lista as marcas inválidas e dá a mensagem em pt-BR para o admin", () => {
    expect(invalidSilenceMarks("a [pause8s] b [pause90s] c [ pause 0s ]")).toEqual(["[pause90s]", "[ pause 0s ]"]);
    expect(invalidSilenceMarks("a [pause8s] b [pause] [long-pause]")).toEqual([]);
    expect(silenceMarksError("a [pause90s] b")).toMatch(/\[pause90s\].*1 a 60 segundos/);
    expect(silenceMarksError("a [pause8s] b")).toBeNull();
  });

  it("não confunde com [pause] e [long-pause] (que vão ao TTS)", () => {
    expect(hasSilenceTags("a [pause] b [long-pause] c")).toBe(false);
    expect(tokenizeGuidedLine("a [pause] b")).toEqual([{ kind: "text", text: "a [pause] b" }]);
  });

  it("coexiste com [playmusic]/[pausemusic] em qualquer ordem", () => {
    expect(tokenizeGuidedLine("a [playmusic] [pause3s] b [pause2s] [pausemusic] c")).toEqual([
      { kind: "text", text: "a" },
      { kind: "music", action: "play" },
      { kind: "silence", seconds: 3 },
      { kind: "text", text: "b" },
      { kind: "silence", seconds: 2 },
      { kind: "music", action: "pause" },
      { kind: "text", text: "c" },
    ]);
    expect(hasMusicTags("a [pause3s] b")).toBe(false);
    expect(hasMusicTags("a [pause3s] [pausemusic] b")).toBe(true);
  });

  it("marca no começo, no fim, e duas seguidas somam (no máximo 60)", () => {
    expect(tokenizeGuidedLine("[pause5s] Oi")).toEqual([{ kind: "silence", seconds: 5 }, { kind: "text", text: "Oi" }]);
    expect(tokenizeGuidedLine("Oi [pause5s]")).toEqual([{ kind: "text", text: "Oi" }, { kind: "silence", seconds: 5 }]);
    expect(tokenizeGuidedLine("Oi [pause5s] [pause2.5s] tchau")[1]).toEqual({ kind: "silence", seconds: 7.5 });
    expect(tokenizeGuidedLine("Oi [pause40s][pause40s] tchau")[1]).toEqual({ kind: "silence", seconds: 60 });
    // Uma inválida no meio de duas válidas não une nada: é ignorada e as duas válidas ficam adjacentes e somam.
    expect(tokenizeGuidedLine("Oi [pause3s] [pause99s] [pause4s] tchau")[1]).toEqual({ kind: "silence", seconds: 7 });
  });

  it("splitGuidedMusicTags parte a fala na marca de silêncio, sem o texto da marca", () => {
    expect(splitGuidedMusicTags("Fique assim [pause8s] agora vá")).toEqual([
      { text: "Fique assim", music: null },
      { text: "agora vá", music: null },
    ]);
    // Texto antigo, sem marcas: igual a antes.
    expect(splitGuidedMusicTags("Só isso [breath]")).toEqual([{ text: "Só isso [breath]", music: null }]);
    expect(splitGuidedMusicTags("a [playmusic] [pause3s] b")).toEqual([{ text: "a", music: null }, { text: "b", music: "play" }]);
    expect(splitGuidedMusicTags("a [pausemusic] [pause3s]")).toEqual([{ text: "a", music: null }, { text: "", music: "pause" }]);
    expect(splitGuidedMusicTags("[pause3s]")).toEqual([]);
  });

  it("narrationKey: só o número X sai da chave (o banco usa a mesma regra)", () => {
    expect(narrationKey("Oi [pause8s] tchau")).toBe(narrationKey("Oi [pause12s] tchau"));
    expect(narrationKey("Oi [pause8s] tchau")).toBe(narrationKey("Oi [ Pause 2,5 s ] tchau"));
    expect(narrationKey("Oi [pause8s] tchau")).not.toBe(narrationKey("Oi tchau"));
    expect(narrationKey("Oi [pause8s] tchau")).not.toBe(narrationKey("Oi tchau [pause8s]"));
    expect(narrationKey("Oi [pause] tchau")).toBe("Oi [pause] tchau");
  });
});

describe("a regra do banco é a mesma do app", () => {
  it("o regexp da migration (guided_narration_key) dá o mesmo resultado que narrationKey", () => {
    const sql = readFileSync("supabase/migrations/20261230000000_guided_silence_marks.sql", "utf8");
    const m = sql.match(/regexp_replace\(p_text, '([^']+)', '\[pause\*\]', 'gi'\)/);
    expect(m).toBeTruthy();
    const re = new RegExp(m![1], "gi");
    for (const t of ["Oi [pause8s] tchau", "a [ Pause 2,5 s ] b [pause60s]", "x [pause] [long-pause] [pause99s] [pause-3s]", "[PAUSE1.5S]", "sem marca", "[pause8]", "[pausemusic] [pause3s]"]) {
      expect(t.replace(re, "[pause*]")).toBe(narrationKey(t));
    }
  });
});

describe("a marca nunca vai ao TTS nem à legenda, e não custa nada", () => {
  it("texto enviado ao xAI e a outros modelos não tem a marca (válida ou não)", () => {
    for (const model of [XAI, "tts-kokoro"]) {
      for (const raw of ["Fica quieta [pause8s] agora", "[pause3s] Fica quieta agora", "Fica quieta agora [pause2,5s]", "Fica quieta [pause99s] agora"]) {
        const out = guidedTtsText(raw, model);
        expect(out).not.toMatch(/pause\d|\d+s\]|\[pause\d/i);
        expect(out).toContain("Fica quieta");
      }
    }
    expect(guidedTtsText("Fica quieta [pause8s] agora", XAI, { kind: "pular" })).toBe("Fica quieta agora");
  });

  it("[pause] curto continua indo ao TTS, inalterado", () => {
    expect(guidedTtsText("Fica [pause] quieta", XAI, { kind: "pular" })).toBe("Fica [pause] quieta");
    expect(guidedTtsText("Fica [pause] quieta", XAI, { kind: "pular" })).toBe(guidedTtsText("Fica [pause] quieta", XAI, { kind: "pular" }));
  });

  it("cada lado da marca vira um pedido de TTS próprio, sem custo pela marca nem pelo silêncio", () => {
    const parts = guidedTtsParts("Fique assim [pause8s] agora vá", XAI, { kind: "pular" });
    expect(parts.map((p) => p.input)).toEqual(["Fique assim", "agora vá"]);
    expect(guidedTtsRequests([{ text: "Fique assim [pause8s] agora vá", kind: "pular" }], XAI)).toBe(2);
    // Marcas de silêncio só mudam o corte, não os caracteres cobrados: 8 s ou 58 s custam o mesmo.
    const a = guidedTtsCharacters([{ text: "Fique assim [pause8s] agora vá", kind: "pular" }], XAI);
    const b = guidedTtsCharacters([{ text: "Fique assim [pause58s] agora vá", kind: "pular" }], XAI);
    // Cobra só o texto de cada lado (a marca e os segundos não entram).
    const sides = guidedTtsCharacters([{ text: "Fique assim", kind: "pular" }, { text: "agora vá", kind: "pular" }], XAI);
    expect(a).toBe(b);
    expect(a).toBe(sides);
    expect(guidedNarrationCostUsd([{ text: "Fique assim [pause8s] agora vá", kind: "pular" }], XAI)).toBeCloseTo(
      guidedNarrationCostUsd([{ text: "Fique assim", kind: "pular" }, { text: "agora vá", kind: "pular" }], XAI),
      10,
    );
    // Fala só com silêncio no começo/fim: um pedido só.
    expect(guidedTtsRequests(["[pause5s] Oi", "Oi [pause5s]"], XAI)).toBe(2);
  });

  it("legenda do player: cleanCaption tira a marca (e stripMusicTags também)", () => {
    for (const raw of ["Fique assim [pause8s] agora", "Fique assim [ pause 2,5 s ] agora", "Fique assim [PAUSE60S] agora", "Fique assim [pause99s] agora"]) {
      expect(cleanCaption(raw)).toBe("Fique assim agora");
      expect(stripMusicTags(raw)).toBe("Fique assim agora");
    }
    expect(cleanCaption("Oi [pause] [breath] [pause3s] [playmusic] tchau")).toBe("Oi tchau");
  });
});

describe("limpeza ao salvar e geração por IA", () => {
  it("normalizeGuidedLine mantém a marca válida, na forma canônica", () => {
    expect(normalizeGuidedLine("Fique assim [ Pause 8 s ] agora vá", "instrucao")).toBe("Fique assim [pause8s] agora vá");
    expect(normalizeGuidedLine("Fique assim [pause2,5s] agora vá", "instrucao")).toBe("Fique assim [pause2.5s] agora vá");
    expect(normalizeGuidedLine("[pause3s] Oi", "instrucao")).toBe("[pause3s] Oi");
    expect(normalizeGuidedLine("Oi [pause3s]", "instrucao")).toBe("Oi [pause3s]");
  });

  it("marca fora do limite some sem quebrar; só marcas, sem fala, não serve", () => {
    expect(normalizeGuidedLine("Fique assim [pause90s] agora vá", "instrucao")).toBe("Fique assim agora vá");
    expect(normalizeGuidedLine("[pause8s]", "instrucao")).toBe("");
    expect(normalizeGuidedLine("[pause8s] [playmusic]", "intro")).toBe("");
  });

  it("fala de 'pular' não tem silêncio (nem música)", () => {
    expect(normalizeGuidedLine("Vamos lá [pause8s] então", "pular")).toBe("Vamos lá então");
  });

  it("a IA não usa [pauseXs]: se escrever, a marca é removida e nada quebra", () => {
    const lines = parseGuidedPoolLines({ intros: ["Oi, vocês! [pause8s] Vamos começar. [playmusic] Pronto!"], continues: ["Continuem [pause5s] assim"] }, 2);
    const intro = lines.find((l) => l.kind === "intro")!;
    const cont = lines.find((l) => l.kind === "continuar")!;
    expect(intro.text).not.toMatch(/pause\d/);
    expect(intro.text).toContain("[playmusic]");
    expect(cont.text).toBe("Continuem assim");
  });

  it("a marca não aciona o filtro de palavras do nível 1", () => {
    expect(violatesGuidedLevel("Fique assim [pause8s] com calma", 1)).toBe(false);
  });
});

describe("admin: índice de marcas e botão inserir", () => {
  const tag = GUIDED_TAGS.find((t) => t.tag === "[pauseXs]");
  it("[pauseXs] está no índice, com dica, e insere [pause3s] como exemplo editável", () => {
    expect(tag).toBeTruthy();
    expect(tag!.hint).toMatch(/Silêncio de X segundos/);
    expect(tag!.hint).toMatch(/sem custo de áudio/);
    expect(tag!.hint).toMatch(/troque o X/);
    expect(tagInsertText(tag!)).toBe("[pause3s]");
    expect(tagInsertText(GUIDED_TAGS.find((t) => t.tag === "[pause]")!)).toBe("[pause]");
    // O que o botão insere é uma marca válida.
    expect(hasSilenceTags(tagInsertText(tag!))).toBe(true);
    expect(insertTag("Fique assim agora", 11, 11, tagInsertText(tag!)).value).toBe("Fique assim [pause3s] agora");
  });
});

// --- Plano e linha do tempo ------------------------------------------------------------------------------------------

let seq = 0;
const line = (o: Partial<CatalogLine> & Pick<CatalogLine, "kind">): CatalogLine => {
  seq++;
  return { id: `l${seq}`, actId: null, level: 1, toy: null, text: `fala ${seq}`, audioPath: `linhas/l${seq}.mp3`, audioSeconds: 4, position: seq, ...o };
};
const part = (path: string | null, seconds: number, music: "play" | "pause" | null = null, text = ""): CatalogLinePart => ({ path, seconds, music, text });
const act = (o: Partial<CatalogAct> & Pick<CatalogAct, "id" | "phase" | "category">): CatalogAct => ({
  slug: o.id, name: `Passo ${o.id}`, furniture: [], tags: [], toys: [], requiredToy: null, minSeconds: 45, maxSeconds: 90, imagePath: `atos/${o.id}.webp`, position: 0, ...o,
});
const opts = (o = {}) => ({ ...DEFAULT_GUIDED_OPTIONS, furniture: [], ...o });
/** Plano só com uma introdução (um segmento, os cues da fala). */
const introCues = (l: CatalogLine) => {
  const plan = buildGuidedPlan({ acts: [], lines: [l], music: [] }, opts(), seededRandom(1));
  return { plan, seg: plan.segments[0], cues: plan.segments[0].cues };
};
const brief = (cues: GuidedCue[]) => cues.map((c) => [c.at, c.audioPath, c.music]);

describe("plano com silêncio", () => {
  it("o próximo cue começa X s depois do fim do anterior (sem a folga de 0,3 s)", () => {
    seq = 0;
    const l = line({
      kind: "intro",
      text: "Fique assim [pause8s] agora vá",
      audioPath: "linhas/a.mp3",
      audioSeconds: 7,
      audioParts: [part("linhas/a.mp3", 3, null, "Fique assim"), part("linhas/b.mp3", 4, null, "agora vá")],
    });
    const { cues, seg } = introCues(l);
    expect(brief(cues)).toEqual([[0, "linhas/a.mp3", null], [11, "linhas/b.mp3", null]]);
    expect(seg.seconds).toBe(Math.ceil(11 + 4 + GUIDED_TIMING.introPad));
  });

  it("só o número X muda o `at` e a duração; os arquivos narrados são os mesmos", () => {
    const make = (x: number) =>
      line({
        kind: "intro",
        text: `Fique assim [pause${x}s] agora vá`,
        audioPath: "linhas/a.mp3",
        audioSeconds: 7,
        audioParts: [part("linhas/a.mp3", 3, null, "Fique assim"), part("linhas/b.mp3", 4, null, "agora vá")],
      });
    const a = introCues(make(8));
    const b = introCues(make(20));
    expect(b.cues[1].at - a.cues[1].at).toBe(12);
    expect(b.seg.seconds - a.seg.seconds).toBe(12);
    expect(b.cues.map((c) => c.audioPath)).toEqual(a.cues.map((c) => c.audioPath));
  });

  it("marca no começo = espera antes de falar; marca no fim = silêncio depois da última parte (conta na duração)", () => {
    seq = 0;
    const start = line({ kind: "intro", text: "[pause5s] Oi", audioSeconds: 3 });
    const s = introCues(start);
    expect(brief(s.cues)).toEqual([[5, start.audioPath, null]]);
    expect(s.seg.seconds).toBe(Math.ceil(5 + 3 + GUIDED_TIMING.introPad));
    const end = line({ kind: "intro", text: "Oi [pause7s]", audioSeconds: 3 });
    const e = introCues(end);
    expect(brief(e.cues)).toEqual([[0, end.audioPath, null]]);
    expect(e.seg.seconds).toBe(Math.ceil(3 + 7 + GUIDED_TIMING.introPad));
  });

  it("duas marcas seguidas somam (cap 60)", () => {
    seq = 0;
    const l = line({ kind: "intro", text: "a [pause30s] [pause45s] b", audioPath: "x/a.mp3", audioSeconds: 4, audioParts: [part("x/a.mp3", 2), part("x/b.mp3", 2)] });
    expect(introCues(l).cues.map((c) => c.at)).toEqual([0, 62]);
  });

  it("com música: a ação antes do silêncio acontece já; depois do silêncio, junto da fala", () => {
    seq = 0;
    // "a [playmusic] [pause5s] b": a música liga e, 5 s depois, b fala.
    const afterMusic = line({ kind: "intro", text: "a [playmusic] [pause5s] b", audioPath: "x/a.mp3", audioSeconds: 4, audioParts: [part("x/a.mp3", 2), part("x/b.mp3", 2, "play")] });
    expect(brief(introCues(afterMusic).cues)).toEqual([[0, "x/a.mp3", null], [2, null, "play"], [7, "x/b.mp3", null]]);
    // "a [pause5s] [playmusic] b": 5 s de silêncio e a música liga junto da fala de b.
    const beforeMusic = line({ kind: "intro", text: "a [pause5s] [playmusic] b", audioPath: "x/a.mp3", audioSeconds: 4, audioParts: [part("x/a.mp3", 2), part("x/b.mp3", 2, "play")] });
    expect(brief(introCues(beforeMusic).cues)).toEqual([[0, "x/a.mp3", null], [7, "x/b.mp3", "play"]]);
    // Música no fim + silêncio no fim: a ação já, o silêncio entra na duração.
    const tail = line({ kind: "intro", text: "a [pausemusic] [pause6s]", audioPath: "x/a.mp3", audioSeconds: 2, audioParts: [part("x/a.mp3", 2), part(null, 0, "pause")] });
    const t = introCues(tail);
    expect(brief(t.cues)).toEqual([[0, "x/a.mp3", null], [2, null, "pause"]]);
    expect(t.seg.seconds).toBe(Math.ceil(2 + 6 + GUIDED_TIMING.introPad));
  });

  it("fala de arquivo único com silêncio só no começo/fim não precisa de partes", () => {
    seq = 0;
    const l = line({ kind: "intro", text: "Oi [pause4s]", audioPath: "x/a.mp3", audioSeconds: 3, audioParts: null });
    expect(introCues(l).seg.seconds).toBe(Math.ceil(3 + 4 + GUIDED_TIMING.introPad));
  });

  it("falas SEM a marca: o plano é idêntico ao de hoje", () => {
    const build = (withSilenceCatalog: boolean) => {
      seq = 0;
      const acts = [act({ id: "w1", phase: "aquecimento", category: "aquecimento" }), act({ id: "a1", phase: "ato", category: "oral", minSeconds: 180, maxSeconds: 240 })];
      const lines: CatalogLine[] = [
        line({ kind: "intro", text: "Oi [playmusic] pronto", audioPath: "x/i0.mp3", audioSeconds: 5, audioParts: [part("x/i0.mp3", 3), part("x/i1.mp3", 2, "play")] }),
        line({ kind: "final" }),
        line({ kind: "transicao" }),
        line({ kind: "instrucao", actId: "w1" }),
        line({ kind: "instrucao", actId: "a1", audioSeconds: 12 }),
        line({ kind: "incentivo", actId: "a1" }),
        line({ kind: "continuar", audioSeconds: 2 }),
      ];
      // Controle: a mesma coisa com uma fala que TEM silêncio só aparece no segundo plano.
      if (withSilenceCatalog) lines.push(line({ kind: "pular", text: "Vamos [pause5s] lá" }));
      return buildGuidedPlan({ acts, lines, music: [{ id: "m", title: "t", audioPath: "m.m4a" }] }, opts({ minutes: 15 }), seededRandom(7));
    };
    const a = build(false);
    const b = build(true);
    expect(JSON.stringify(b.segments)).toBe(JSON.stringify(a.segments));
    expect(b.totalSeconds).toBe(a.totalSeconds);
  });

  it("texto que não casa com as partes narradas (marca posta depois): cai no plano sem silêncio, sem quebrar", () => {
    seq = 0;
    const l = line({ kind: "intro", text: "a [pause8s] b", audioPath: "x/a.mp3", audioSeconds: 3, audioParts: null });
    const { cues, seg } = introCues(l);
    expect(brief(cues)).toEqual([[0, "x/a.mp3", null]]);
    expect(seg.seconds).toBe(Math.ceil(3 + GUIDED_TIMING.introPad));
  });

  it("nenhum cue se sobrepõe em sessões com silêncios (seeds variadas)", () => {
    for (let seed = 1; seed <= 25; seed++) {
      seq = 0;
      const acts = [act({ id: "w1", phase: "aquecimento", category: "aquecimento" }), act({ id: "a1", phase: "ato", category: "oral", minSeconds: 200, maxSeconds: 300 }), act({ id: "a2", phase: "ato", category: "posicao", minSeconds: 200, maxSeconds: 300 })];
      const withSilence = (kind: CatalogLine["kind"], actId: string | null, text: string, x: number) =>
        line({ kind, actId, text: `${text} [pause${x}s] segue`, audioPath: `x/${seq}a.mp3`, audioSeconds: 6, audioParts: [part(`x/${seq}a.mp3`, 3, null, text), part(`x/${seq}b.mp3`, 3, null, "segue")] });
      const lines: CatalogLine[] = [
        withSilence("intro", null, "Oi", 4),
        line({ kind: "final" }),
        withSilence("transicao", null, "Agora", 3),
        withSilence("instrucao", "w1", "Comece", 8),
        withSilence("instrucao", "a1", "Primeiro", 10),
        withSilence("instrucao", "a2", "Depois", 6),
        line({ kind: "incentivo", actId: "a1" }),
        line({ kind: "incentivo", actId: "a2" }),
        withSilence("continuar", null, "Isso", 2.5),
        line({ kind: "continuar", audioSeconds: 2 }),
      ];
      const plan = buildGuidedPlan({ acts, lines, music: [{ id: "m", title: "t", audioPath: "m.m4a" }] }, opts({ minutes: 15 }), seededRandom(seed));
      for (const s of plan.segments) {
        const audio = s.cues.filter((c) => c.audioPath);
        for (let i = 1; i < audio.length; i++) expect(audio[i].at).toBeGreaterThanOrEqual(audio[i - 1].at + audio[i - 1].seconds - 1e-6);
        // O segmento nunca acaba antes do fim da última fala.
        const last = audio.at(-1);
        if (last) expect(s.seconds).toBeGreaterThanOrEqual(last.at + last.seconds);
      }
    }
  });
});

describe("GuidedTimeline com silêncio", () => {
  type C = TimelineCue & { id: string; seconds: number };
  const cue = (id: string, at: number, seconds: number, music: "play" | "pause" | null = null, audio = true): C => ({ id, at, seconds, audioUrl: audio ? `https://x/${id}.mp3` : null, music });

  /** Simula o player (batida de 0,2 s; a voz fica ocupada pela duração do áudio). `pauseBetween` = [de, até) em s de relógio de parede sem andar. */
  function run(tl: GuidedTimeline<C>, pauseBetween?: [number, number]) {
    const dt = 0.2;
    let wall = 0;
    let busyUntil = 0;
    const played: { at: number; id: string }[] = [];
    let finished = false;
    for (let i = 0; i < 4000 && !finished; i++) {
      wall += dt;
      if (pauseBetween && wall >= pauseBetween[0] && wall < pauseBetween[1]) continue;
      const r = tl.tick(dt, wall < busyUntil);
      if (r.play) {
        played.push({ at: r.elapsed, id: r.play.cue.id });
        busyUntil = wall + r.play.cue.seconds;
      }
      finished = r.finished;
    }
    return { played, finished };
  }

  // Segmento de 40 s: fala 1 (3 s) em 0, silêncio de 8 s, fala 2 (4 s) em 11.
  const segs = () => [{ seconds: 40, cues: [cue("a", 0, 3), cue("b", 11, 4)] }];

  it("a segunda parte toca X s depois do fim da primeira (no relógio da sessão), nunca antes", () => {
    const r = run(new GuidedTimeline(segs()));
    expect(r.finished).toBe(true);
    expect(r.played.map((p) => p.id)).toEqual(["a", "b"]);
    expect(r.played[1].at).toBeGreaterThanOrEqual(11 - 1e-6);
    expect(r.played[1].at - r.played[0].at).toBeCloseTo(11, 0);
  });

  it("pausar o player durante o silêncio congela o relógio: a espera continua valendo ao retomar", () => {
    const free = run(new GuidedTimeline(segs()));
    // Em parede: a fala 1 dura 3 s; pausa de 20 s no meio do silêncio (parede 5 a 25).
    const paused = run(new GuidedTimeline(segs()), [5, 25]);
    expect(paused.played.map((p) => p.id)).toEqual(["a", "b"]);
    // O tempo de sessão em que a fala 2 toca é o mesmo: a pausa não encurta nem alonga o silêncio.
    expect(paused.played[1].at).toBeCloseTo(free.played[1].at, 0);
  });

  it("'Vamos para o próximo' durante o silêncio pula para o segmento seguinte sem tocar a parte que faltava", () => {
    const tl = new GuidedTimeline([
      { seconds: 40, cues: [cue("a", 0, 3), cue("b", 11, 4)] },
      { seconds: 20, cues: [cue("n", 0, 3)] },
    ]);
    // Anda até 6 s (dentro do silêncio, a fala 1 já acabou).
    let busyUntil = 0;
    let wall = 0;
    const played: string[] = [];
    while (tl.elapsed < 6) {
      wall += 0.2;
      const r = tl.tick(0.2, wall < busyUntil);
      if (r.play) {
        played.push(r.play.cue.id);
        busyUntil = wall + r.play.cue.seconds;
      }
    }
    expect(played).toEqual(["a"]);
    tl.skipTo(1);
    expect(tl.elapsed).toBe(40);
    const rest = run(tl);
    expect(rest.played.map((p) => p.id)).toEqual(["n"]);
    expect(rest.finished).toBe(true);
  });

  it("silêncio no fim do segmento: o relógio só passa do fim do tempo e a fala em andamento, sem esperar áudio inexistente", () => {
    const tl = new GuidedTimeline([{ seconds: 20, cues: [cue("a", 0, 3)] }, { seconds: 10, cues: [cue("z", 0, 2)] }]);
    const r = run(tl);
    expect(r.played.map((p) => p.id)).toEqual(["a", "z"]);
    expect(r.finished).toBe(true);
  });
});
