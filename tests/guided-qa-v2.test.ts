import { describe, expect, it } from "vitest";
import { buildGuidedPlan, GUIDED_TIMING, seededRandom, type CatalogAct, type CatalogLine, type GuidedCatalog } from "@/lib/guided/session";
import { DEFAULT_GUIDED_OPTIONS, type GuidedOptions } from "@/lib/guided/options";
import { GuidedTimeline } from "@/components/guided-timeline";
import { isRoboticPronounPattern } from "@/lib/guided/variety";
import { guidedTtsParts, guidedTtsText } from "@/lib/guided/speech-text";
import { normalizeGuidedLine } from "@/lib/guided/prompts";

// QA das melhorias do Prazer Guiado (dez/2026): invariantes do plano por semente, simulação do relógio do player,
// nenhuma marca interna no TTS e normalização idempotente. Bugs encontrados aqui já foram corrigidos e viraram testes normais.

let seq = 0;
const line = (o: Partial<CatalogLine> & Pick<CatalogLine, "kind">): CatalogLine => {
  seq++;
  return { id: `l${seq}`, actId: null, level: 1, toy: null, text: `fala ${seq}`, audioPath: `linhas/l${seq}.mp3`, audioSeconds: 4, position: seq, ...o };
};
const act = (o: Partial<CatalogAct> & Pick<CatalogAct, "id" | "phase" | "category">): CatalogAct => ({
  slug: o.id, name: `Passo ${o.id}`, furniture: [], tags: [], toys: [], requiredToy: null, minSeconds: 45, maxSeconds: 90, imagePath: `atos/${o.id}.webp`, position: 0, ...o,
});
const opts = (o: Partial<GuidedOptions> = {}): GuidedOptions => ({ ...DEFAULT_GUIDED_OPTIONS, furniture: [], exclude: [], ...o });

function catalog(o: { fillers: number; acts?: number; toys?: boolean }): GuidedCatalog {
  seq = 0;
  const acts: CatalogAct[] = [];
  const lines: CatalogLine[] = [line({ kind: "intro", audioSeconds: 25 }), line({ kind: "final", audioSeconds: 12 }), line({ kind: "transicao", audioSeconds: 6 }), line({ kind: "transicao", audioSeconds: 8 })];
  for (let i = 0; i < 6; i++) {
    acts.push(act({ id: `w${i}`, phase: "aquecimento", category: "aquecimento", position: i * 10 }));
    lines.push(line({ kind: "instrucao", actId: `w${i}`, audioSeconds: 15 }));
  }
  for (let i = 0; i < (o.acts ?? 8); i++) {
    const a = act({ id: `a${i}`, phase: "ato", category: ["oral", "posicao", "anal"][i % 3], minSeconds: 90, maxSeconds: 300, toys: o.toys ? ["vibrador"] : [] });
    acts.push(a);
    lines.push(line({ kind: "instrucao", actId: a.id, audioSeconds: 18 }), line({ kind: "incentivo", actId: a.id, audioSeconds: 3 }), line({ kind: "incentivo", actId: a.id, audioSeconds: 3 }));
  }
  for (let i = 0; i < o.fillers; i++) lines.push(line({ kind: "continuar", audioSeconds: 2 + (i % 3) }));
  if (o.toys) lines.push(line({ kind: "brinquedo", toy: "vibrador", audioSeconds: 5 }), line({ kind: "brinquedo", toy: "vibrador", audioSeconds: 5 }));
  return { acts, lines, music: [{ id: "m1", title: "m", audioPath: "m.m4a" }] };
}

describe("plano: invariantes por semente (0, 1, 2, 5 e 12 falas continuar; 15/30/45 min)", () => {
  for (const fillers of [0, 1, 2, 5, 12]) {
    it(`continuar=${fillers}: determinístico, sem sobreposição, folga de 4 s, fim do segmento >= última fala + 8 s, sem estourar o pedido`, () => {
      const c = catalog({ fillers, toys: true });
      for (const minutes of [15, 30, 45] as const) {
        for (let seed = 1; seed <= 40; seed++) {
          const o = opts({ minutes, toys: ["vibrador"] });
          const plan = buildGuidedPlan(c, o, seededRandom(seed));
          expect(JSON.stringify(buildGuidedPlan(c, o, seededRandom(seed)))).toBe(JSON.stringify(plan));
          expect(plan.totalSeconds, `seed ${seed} ${minutes}min`).toBeLessThanOrEqual(plan.targetSeconds * 1.02);
          for (const seg of plan.segments) {
            for (let i = 1; i < seg.cues.length; i++) {
              const prev = seg.cues[i - 1];
              const cur = seg.cues[i];
              if (cur.lineId === prev.lineId) continue; // partes da mesma fala
              expect(cur.at, `sobreposição seed ${seed}`).toBeGreaterThanOrEqual(prev.at + prev.seconds - 0.001);
              if (cur.kind !== "instrucao") expect(cur.at - (prev.at + prev.seconds), `gap seed ${seed}`).toBeGreaterThanOrEqual(GUIDED_TIMING.afterLine - 0.01);
            }
            const last = seg.cues.at(-1);
            if (last && (seg.kind === "aquecimento" || seg.kind === "ato")) expect(seg.seconds).toBeGreaterThanOrEqual(last.at + last.seconds + GUIDED_TIMING.tailQuiet - 0.5);
          }
        }
      }
    });
  }

  it("sem intro, sem final e sem transição: ainda monta e não estoura", () => {
    const c = catalog({ fillers: 6 });
    c.lines = c.lines.filter((l) => !["intro", "final", "transicao"].includes(l.kind));
    const plan = buildGuidedPlan(c, opts({ minutes: 15 }), seededRandom(3));
    expect(plan.segments[0].kind).toBe("aquecimento");
    expect(plan.segments.at(-1)!.kind).toBe("ato");
    expect(plan.totalSeconds).toBeLessThanOrEqual(plan.targetSeconds * 1.02);
  });
});

describe("relógio do player (GuidedTimeline): simulação com áudio 15% mais longo que o planejado", () => {
  it("nunca toca com a voz ocupada e sempre termina", () => {
    const c = catalog({ fillers: 12, toys: true });
    for (let seed = 1; seed <= 15; seed++) {
      const plan = buildGuidedPlan(c, opts({ minutes: 15, toys: ["vibrador"] }), seededRandom(seed));
      const tl = new GuidedTimeline(plan.segments.map((s) => ({ seconds: s.seconds, cues: s.cues.map((q) => ({ at: q.at, audioUrl: q.audioPath, music: q.music, seconds: q.seconds })) })));
      let voiceUntil = -1;
      let t = 0;
      let plays = 0;
      let finished = false;
      for (let i = 0; i < 20000 && !finished; i++) {
        const busy = t < voiceUntil;
        const r = tl.tick(0.2, busy);
        t += 0.2;
        if (r.play) {
          expect(busy).toBe(false);
          plays++;
          voiceUntil = t + r.play.cue.seconds * 1.15 + 0.5;
        }
        finished = r.finished;
      }
      expect(finished).toBe(true);
      expect(plays).toBeGreaterThan(5);
    }
  });
});

describe("TTS: nenhuma marca interna chega à voz", () => {
  const inputs = ["[playmusic]", "[playmusic][playmusic] oi", "oi [pausemusic] [pausemusic]", "[ PlayMusic ] oi", "oi[playmusic]tchau", "[moan_loud][moan_loud]", "Ah… [moan_whisper] [moan_loud] sim", "<soft>oi</soft> [moan_loud]", "[pause] [pause] oi"];
  for (const s of inputs) {
    it(JSON.stringify(s), () => {
      for (const delivery of ["auto", "soft", "plain"] as const) {
        for (const kind of ["intro", "incentivo", "pular", "continuar"] as const) {
          for (const p of guidedTtsParts(s, "tts-xai-v1", { kind, delivery })) expect(p.input).not.toMatch(/playmusic|pausemusic|moan_loud|moan_whisper|<soft><loud>|<soft>[^<]*<loud>/i);
          expect(guidedTtsText(s, "tts-kokoro", { kind, delivery })).not.toMatch(/[[\]<>]/);
        }
      }
    });
  }
});

describe("normalizeGuidedLine é idempotente (salvar de novo não muda o texto nem apaga o áudio)", () => {
  it("amostras com pontuação e marcas", () => {
    for (const k of ["intro", "instrucao", "incentivo", "continuar", "pular"] as const) {
      for (const s of ["Oi!!! tudo bem??? ... [Moan] ok [playmusic] [pausemusic] ......", "— \"Vem\" —", "Ah… [moan_loud] [moan] [moan_whisper] [breath]", `${"a".repeat(900)} [moan]`, "Texto ………… longo", "[breath]… sim"]) {
        const once = normalizeGuidedLine(s, k);
        expect(normalizeGuidedLine(once, k), `${k}: ${s}`).toBe(once);
      }
    }
  });
});

describe("filtro de variedade não descarta falas naturais (falso positivo do molde robótico, corrigido)", () => {
  // Falas de voyeur que citam "ele"/"ela" 4+ vezes ou "ela sente… ele sente…" (indicativo, não imperativo) são descartadas.
  it("frases naturais com ele/ela não deveriam ser 'robóticas'", () => {
    const natural = [
      "Ela sente cada toque, e ele sente a respiração dela. Hum, que delícia de ver.",
      "Ela se deita de costas e ele vem por cima, apoiado nos braços. Ela abre as pernas, ele se encaixa devagar. Olhem um pro outro.",
    ];
    for (const s of natural) expect(isRoboticPronounPattern(s), s).toBe(false);
  });
});
