import { describe, expect, it } from "vitest";
import {
  assembleNarration,
  compressLongSilences,
  encodeWav,
  longSilences,
  parseWav,
  resample,
  trimPiece,
  voicedRange,
  type Pcm,
} from "@/lib/audio/pcm";
import { encodeMp3 } from "@/lib/audio/mp3-encode";
import { mp3DurationSeconds } from "@/lib/mp3";

const SR = 24_000;

/** Pedaço sintético: `lead` s de silêncio, partes de "voz" (tom) e silêncio, `tail` s de silêncio. */
function piece(parts: { tone?: number; silence?: number }[], noiseDb = -80): Pcm {
  const noise = 32768 * 10 ** (noiseDb / 20);
  const out: number[] = [];
  let phase = 0;
  for (const p of parts) {
    const n = Math.round((p.tone ?? p.silence ?? 0) * SR);
    for (let i = 0; i < n; i++) {
      if (p.tone) {
        out.push(Math.round(8000 * Math.sin(phase)));
        phase += (2 * Math.PI * 220) / SR;
      } else out.push(Math.round((Math.random() * 2 - 1) * noise));
    }
  }
  return { samples: Int16Array.from(out), sampleRate: SR };
}

const seconds = (pcm: Pcm) => pcm.samples.length / pcm.sampleRate;

describe("WAV", () => {
  it("lê o que escreve (16 bits mono)", () => {
    const pcm = piece([{ tone: 0.1 }]);
    const back = parseWav(encodeWav(pcm));
    expect(back.sampleRate).toBe(SR);
    expect(Array.from(back.samples)).toEqual(Array.from(pcm.samples));
  });

  it("aceita tamanho de dados de streaming (0xFFFFFFFF) e recusa o que não é WAV", () => {
    const bytes = encodeWav(piece([{ tone: 0.05 }]));
    new DataView(bytes.buffer).setUint32(40, 0xffffffff, true);
    expect(parseWav(bytes).samples.length).toBe(Math.round(0.05 * SR));
    expect(() => parseWav(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]))).toThrow(/WAV/);
  });

  it("reamostra para a taxa da narração", () => {
    const pcm = { samples: new Int16Array(48_000), sampleRate: 48_000 };
    expect(resample(pcm, SR).samples.length).toBe(24_000);
  });
});

describe("aparar as pontas de cada pedaço", () => {
  it("tira o silêncio do começo e do fim, deixando um respiro curto", () => {
    const raw = piece([{ silence: 0.4 }, { tone: 1 }, { silence: 0.6 }]);
    const range = voicedRange(raw)!;
    expect(range.start / SR).toBeCloseTo(0.4, 1);
    expect(range.end / SR).toBeCloseTo(1.4, 1);
    const trimmed = trimPiece(raw);
    // 1 s de voz + 0,06 s antes + 0,16 s depois.
    expect(seconds(trimmed)).toBeGreaterThan(1.15);
    expect(seconds(trimmed)).toBeLessThan(1.3);
  });

  it("fade nas pontas: começa e termina em zero (sem estalo na emenda)", () => {
    const trimmed = trimPiece(piece([{ tone: 0.5 }]));
    expect(trimmed.samples[0]).toBe(0);
    expect(trimmed.samples[trimmed.samples.length - 1]).toBe(0);
  });

  it("pedaço todo em silêncio vira vazio", () => {
    expect(trimPiece(piece([{ silence: 1 }])).samples.length).toBe(0);
    expect(voicedRange(piece([{ silence: 1 }]))).toBeNull();
  });

  it("encurta silêncio interno longo (pausa seca dentro do pedaço) e mantém os curtos", () => {
    const raw = piece([{ tone: 0.5 }, { silence: 2.4 }, { tone: 0.5 }, { silence: 0.5 }, { tone: 0.5 }]);
    const out = compressLongSilences(raw);
    expect(seconds(out)).toBeCloseTo(0.5 + 1.1 + 0.5 + 0.5 + 0.5, 1);
    expect(longSilences(out, 1.2)).toEqual([]);
  });
});

describe("montagem da narração", () => {
  it("põe exatamente a pausa do plano entre os pedaços e devolve onde cada um começa", () => {
    const a = piece([{ silence: 0.3 }, { tone: 1 }, { silence: 0.5 }]);
    const b = piece([{ silence: 0.2 }, { tone: 2 }, { silence: 0.4 }]);
    const c = piece([{ tone: 0.5 }]);
    const out = assembleNarration([a, b, c], [0.5, 0.3, 9]);
    const [ta, tb, tc] = out.timings;
    expect(ta.start).toBe(0);
    expect(tb.start - ta.end).toBeCloseTo(0.5, 3);
    expect(tc.start - tb.end).toBeCloseTo(0.3, 3);
    // O último não leva pausa depois.
    expect(seconds(out)).toBeCloseTo(tc.end, 3);
    // Antes: ~0,5 s de sobra + 0,2 s do começo seguinte; agora o silêncio entre as vozes é a pausa + respiros.
    const gaps = longSilences(out, 0.2);
    expect(gaps.every((g) => g.seconds < 0.9)).toBe(true);
  });

  it("sem pausas secas: nenhuma acima de 1,2 s mesmo com sobra grande nas pontas", () => {
    const pieces = Array.from({ length: 6 }, () => piece([{ silence: 0.8 }, { tone: 0.7 }, { silence: 0.9 }]));
    const before = assembleNarration(pieces, Array(6).fill(0), { thresholdDb: -200 }); // sem aparar (como antes)
    expect(longSilences(before, 1.2).length).toBeGreaterThan(0);
    const after = assembleNarration(pieces, Array(6).fill(0.6));
    expect(longSilences(after, 1.2)).toEqual([]);
  });
});

describe("MP3 final (lamejs)", () => {
  it("codifica mono 24 kHz com a duração certa", () => {
    const pcm = piece([{ tone: 2 }, { silence: 0.5 }]);
    const mp3 = encodeMp3(pcm);
    expect(mp3.length).toBeGreaterThan(1000);
    // O codificador acrescenta ~50–70 ms de atraso/preenchimento (desprezível para a marcação da cena).
    expect(mp3DurationSeconds(mp3)).toBeGreaterThanOrEqual(2.5);
    expect(mp3DurationSeconds(mp3)).toBeLessThan(2.6);
  });
});
