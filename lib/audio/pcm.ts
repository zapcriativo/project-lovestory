// Montagem da narração em PCM (sem ffmpeg: roda igual na Vercel). Funções puras, testáveis.
//
// Por que PCM: o xAI TTS devolve WAV (16 bits, mono, 24 kHz). Com as amostras na mão dá para
//  - aparar o silêncio das pontas de cada pedaço (o modelo devolve ~0,1–0,3 s de sobra no fim);
//  - pôr entre os pedaços a pausa que o PLANO pede (e não a soma "sobra do fim + [pause] + sobra do começo",
//    que gerava as pausas secas de 1,2–1,8 s medidas nas narrações antigas);
//  - encurtar silêncios longos demais dentro de um pedaço;
//  - fazer um fade curto nas emendas (sem estalo);
//  - saber o segundo exato em que cada pedaço começa (marcação da cena para a música).
// Depois a narração inteira vira MP3 (lib/audio/mp3-encode.ts).

export type Pcm = { samples: Int16Array; sampleRate: number };

/** Lê um WAV PCM de 16 bits (mono ou estéreo → mono). Aceita tamanho de dados 0/0xFFFFFFFF (WAV de streaming). */
export function parseWav(input: Uint8Array): Pcm {
  const view = new DataView(input.buffer, input.byteOffset, input.byteLength);
  const tag = (at: number) => String.fromCharCode(input[at], input[at + 1], input[at + 2], input[at + 3]);
  if (input.length < 12 || tag(0) !== "RIFF" || tag(8) !== "WAVE") throw new Error("Áudio da narração não é WAV.");
  let at = 12;
  let format: { channels: number; sampleRate: number; bits: number; audioFormat: number } | null = null;
  while (at + 8 <= input.length) {
    const id = tag(at);
    let size = view.getUint32(at + 4, true);
    const body = at + 8;
    if (id === "fmt ") {
      format = {
        audioFormat: view.getUint16(body, true),
        channels: view.getUint16(body + 2, true),
        sampleRate: view.getUint32(body + 4, true),
        bits: view.getUint16(body + 14, true),
      };
    } else if (id === "data") {
      if (!format) throw new Error("WAV sem cabeçalho de formato.");
      // 1 = PCM; 0xFFFE = extensible (PCM na prática para 16 bits).
      if ((format.audioFormat !== 1 && format.audioFormat !== 0xfffe) || format.bits !== 16) {
        throw new Error(`WAV em formato não suportado (${format.audioFormat}/${format.bits} bits).`);
      }
      if (size === 0 || size === 0xffffffff || body + size > input.length) size = input.length - body;
      const frames = Math.floor(size / (2 * format.channels));
      const samples = new Int16Array(frames);
      for (let i = 0; i < frames; i++) {
        let sum = 0;
        for (let c = 0; c < format.channels; c++) sum += view.getInt16(body + (i * format.channels + c) * 2, true);
        samples[i] = Math.round(sum / format.channels);
      }
      return { samples, sampleRate: format.sampleRate };
    }
    at = body + size + (size % 2);
  }
  throw new Error("WAV sem dados de áudio.");
}

/** WAV PCM 16 bits mono (testes e mock). */
export function encodeWav({ samples, sampleRate }: Pcm): Uint8Array {
  const out = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(out.buffer);
  const write = (at: number, s: string) => [...s].forEach((ch, i) => (out[at + i] = ch.charCodeAt(0)));
  write(0, "RIFF");
  view.setUint32(4, 36 + samples.length * 2, true);
  write(8, "WAVE");
  write(12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  write(36, "data");
  view.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => view.setInt16(44 + i * 2, s, true));
  return out;
}

/** Reamostragem linear simples (só se algum pedaço vier com taxa diferente da 1ª). */
export function resample(pcm: Pcm, sampleRate: number): Pcm {
  if (pcm.sampleRate === sampleRate) return pcm;
  const ratio = pcm.sampleRate / sampleRate;
  const out = new Int16Array(Math.max(0, Math.floor(pcm.samples.length / ratio)));
  for (let i = 0; i < out.length; i++) {
    const pos = i * ratio;
    const j = Math.floor(pos);
    const frac = pos - j;
    const a = pcm.samples[j] ?? 0;
    const b = pcm.samples[j + 1] ?? a;
    out[i] = Math.round(a + (b - a) * frac);
  }
  return { samples: out, sampleRate };
}

/** Volume (dBFS) de cada janela de `windowMs`. */
export function windowLevels(samples: Int16Array, sampleRate: number, windowMs = 10): number[] {
  const size = Math.max(1, Math.round((sampleRate * windowMs) / 1000));
  const levels: number[] = [];
  for (let start = 0; start < samples.length; start += size) {
    const end = Math.min(samples.length, start + size);
    let sum = 0;
    for (let i = start; i < end; i++) sum += samples[i] * samples[i];
    const rms = Math.sqrt(sum / (end - start)) / 32768;
    levels.push(rms > 0 ? 20 * Math.log10(rms) : -120);
  }
  return levels;
}

export const TRIM = {
  /** Abaixo disso (dBFS, janela de 10 ms) é silêncio. O xAI tem ruído de fundo ~ -76 dB; fala, -15 a -45 dB. */
  thresholdDb: -55,
  /** Quanto do silêncio fica antes do 1º som e depois do último (respiração/decay natural). */
  leadMs: 60,
  tailMs: 160,
  fadeInMs: 12,
  fadeOutMs: 40,
  /** Silêncio interno maior que isso é encurtado para `internalKeepMs` (pausas secas dentro do pedaço). */
  internalMaxMs: 1500,
  internalKeepMs: 1100,
} as const;

export type TrimOptions = Partial<Record<keyof typeof TRIM, number>>;

/** Onde está o som do pedaço (amostras), sem o silêncio das pontas. Pedaço todo em silêncio: null. */
export function voicedRange(pcm: Pcm, opts: TrimOptions = {}): { start: number; end: number } | null {
  const o = { ...TRIM, ...opts };
  const size = Math.max(1, Math.round(pcm.sampleRate / 100));
  const levels = windowLevels(pcm.samples, pcm.sampleRate, 10);
  const first = levels.findIndex((db) => db > o.thresholdDb);
  if (first === -1) return null;
  let last = levels.length - 1;
  while (last > first && levels[last] <= o.thresholdDb) last--;
  return { start: first * size, end: Math.min(pcm.samples.length, (last + 1) * size) };
}

/** Fade linear in/out nas pontas (altera a cópia). */
function fade(samples: Int16Array, sampleRate: number, inMs: number, outMs: number) {
  const fi = Math.min(samples.length, Math.round((sampleRate * inMs) / 1000));
  const fo = Math.min(samples.length, Math.round((sampleRate * outMs) / 1000));
  for (let i = 0; i < fi; i++) samples[i] = Math.round((samples[i] * i) / fi);
  for (let i = 0; i < fo; i++) {
    const k = samples.length - 1 - i;
    samples[k] = Math.round((samples[k] * i) / fo);
  }
}

/** Encurta silêncios internos longos (> internalMaxMs) para internalKeepMs. */
export function compressLongSilences(pcm: Pcm, opts: TrimOptions = {}): Pcm {
  const o = { ...TRIM, ...opts };
  const size = Math.max(1, Math.round(pcm.sampleRate / 100));
  const levels = windowLevels(pcm.samples, pcm.sampleRate, 10);
  const maxWindows = Math.round(o.internalMaxMs / 10);
  const keepWindows = Math.round(o.internalKeepMs / 10);
  const cuts: { from: number; to: number }[] = [];
  let i = 0;
  while (i < levels.length) {
    if (levels[i] > o.thresholdDb) {
      i++;
      continue;
    }
    let j = i;
    while (j < levels.length && levels[j] <= o.thresholdDb) j++;
    // Só silêncio INTERNO (entre sons): as pontas são tratadas pelo corte.
    if (i > 0 && j < levels.length && j - i > maxWindows) {
      const keepHalf = Math.floor(keepWindows / 2);
      cuts.push({ from: (i + keepHalf) * size, to: (j - (keepWindows - keepHalf)) * size });
    }
    i = j;
  }
  if (!cuts.length) return pcm;
  const parts: Int16Array[] = [];
  let at = 0;
  for (const c of cuts) {
    parts.push(pcm.samples.subarray(at, c.from));
    at = c.to;
  }
  parts.push(pcm.samples.subarray(at));
  return { samples: concatSamples(parts), sampleRate: pcm.sampleRate };
}

export function concatSamples(parts: Int16Array[]): Int16Array {
  const out = new Int16Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

/** Apara as pontas (deixando lead/tail), encurta silêncios internos longos e faz fade nas pontas. */
export function trimPiece(pcm: Pcm, opts: TrimOptions = {}): Pcm {
  const o = { ...TRIM, ...opts };
  const range = voicedRange(pcm, o);
  if (!range) return { samples: new Int16Array(0), sampleRate: pcm.sampleRate };
  const lead = Math.round((pcm.sampleRate * o.leadMs) / 1000);
  const tail = Math.round((pcm.sampleRate * o.tailMs) / 1000);
  const cut = pcm.samples.slice(Math.max(0, range.start - lead), Math.min(pcm.samples.length, range.end + tail));
  const compressed = compressLongSilences({ samples: cut, sampleRate: pcm.sampleRate }, o);
  const samples = compressed.samples === cut ? cut : compressed.samples.slice();
  fade(samples, pcm.sampleRate, o.fadeInMs, o.fadeOutMs);
  return { samples, sampleRate: pcm.sampleRate };
}

export type PieceTiming = { start: number; end: number };

/**
 * Junta os pedaços aparados com `gapsAfter[i]` segundos de silêncio depois do pedaço i (o último não leva).
 * Devolve o áudio e, para cada pedaço, o segundo em que começa e termina na narração final.
 */
export function assembleNarration(
  pieces: Pcm[],
  gapsAfter: readonly number[],
  opts: TrimOptions = {},
): Pcm & { timings: PieceTiming[] } {
  const sampleRate = pieces[0]?.sampleRate ?? 24_000;
  const parts: Int16Array[] = [];
  const timings: PieceTiming[] = [];
  let at = 0;
  pieces.forEach((piece, i) => {
    const trimmed = trimPiece(resample(piece, sampleRate), opts);
    timings.push({ start: at / sampleRate, end: (at + trimmed.samples.length) / sampleRate });
    parts.push(trimmed.samples);
    at += trimmed.samples.length;
    const gap = i < pieces.length - 1 ? Math.max(0, gapsAfter[i] ?? 0) : 0;
    if (gap > 0) {
      const silence = new Int16Array(Math.round(gap * sampleRate));
      parts.push(silence);
      at += silence.length;
    }
  });
  return { samples: concatSamples(parts), sampleRate, timings };
}

/** Silêncios maiores que `minSeconds` (início e duração, em segundos): para medir antes/depois. */
export function longSilences(pcm: Pcm, minSeconds = 1.2, thresholdDb: number = TRIM.thresholdDb): { at: number; seconds: number }[] {
  const levels = windowLevels(pcm.samples, pcm.sampleRate, 10);
  const out: { at: number; seconds: number }[] = [];
  let i = 0;
  while (i < levels.length) {
    if (levels[i] > thresholdDb) {
      i++;
      continue;
    }
    let j = i;
    while (j < levels.length && levels[j] <= thresholdDb) j++;
    if ((j - i) / 100 >= minSeconds) out.push({ at: i / 100, seconds: (j - i) / 100 });
    i = j;
  }
  return out;
}
