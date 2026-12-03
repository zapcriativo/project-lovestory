import { describe, expect, it } from "vitest";
import { concatMp3, mp3DurationSeconds, readFrame, stripMp3Metadata } from "@/lib/mp3";

// Frame MPEG2 Layer III, 32 kbps, 24 kHz, mono (como o Kokoro devolve): 96 bytes.
const HEADER = [0xff, 0xf3, 0x44, 0xc4];
const FRAME_LEN = 96;

function frame(fill: number) {
  const f = new Uint8Array(FRAME_LEN).fill(fill);
  f.set(HEADER, 0);
  return f;
}

function infoFrame() {
  const f = frame(0);
  f.set([0x49, 0x6e, 0x66, 0x6f], 4 + 9); // "Info" depois do side info (mono MPEG2 = 9 bytes)
  return f;
}

function id3(size: number) {
  const tag = new Uint8Array(10 + size);
  tag.set([0x49, 0x44, 0x33, 3, 0, 0, 0, 0, 0, size]);
  return tag;
}

function file(...chunks: Uint8Array[]) {
  return new Uint8Array(Buffer.concat(chunks));
}

describe("mp3", () => {
  it("lê o tamanho do frame", () => {
    expect(readFrame(frame(1), 0)).toEqual({ length: 96, sideInfo: 9, samples: 576, sampleRate: 24000 });
    expect(readFrame(new Uint8Array([0, 0, 0, 0]), 0)).toBeNull();
  });

  it("remove ID3 e o frame Info, mantendo só o áudio", () => {
    const audio = file(frame(1), frame(2));
    expect(Buffer.from(stripMp3Metadata(file(id3(20), infoFrame(), audio)))).toEqual(Buffer.from(audio));
  });

  it("junta pedaços sem cabeçalhos no meio", () => {
    const a = file(id3(20), infoFrame(), frame(1));
    const b = file(id3(30), infoFrame(), frame(2), frame(3));
    const out = concatMp3([a, b]);
    expect(out.length).toBe(FRAME_LEN * 3);
    expect(out.includes(Buffer.from("ID3"))).toBe(false);
    expect(out.includes(Buffer.from("Info"))).toBe(false);
  });

  it("um pedaço só fica intacto", () => {
    const a = file(id3(20), infoFrame(), frame(1));
    expect(concatMp3([a]).length).toBe(a.length);
  });

  it("duração soma os frames de áudio (ignora ID3 e Info)", () => {
    // MPEG2 Layer III: 576 amostras por frame a 24 kHz = 24 ms
    expect(mp3DurationSeconds(file(id3(20), infoFrame(), frame(1), frame(2), frame(3)))).toBeCloseTo(0.072, 5);
    const joined = concatMp3([file(frame(1), frame(2)), file(id3(10), frame(3))]);
    expect(mp3DurationSeconds(joined)).toBeCloseTo(0.072, 5);
    expect(mp3DurationSeconds(new Uint8Array(10))).toBe(0);
  });
});
