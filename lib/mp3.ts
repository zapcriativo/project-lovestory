// Junta pedaços de MP3 (a narração é gerada em partes de até 4.000 caracteres).
// Cada pedaço vem com cabeçalho ID3 e um frame "Xing/Info" que declara a duração
// só daquele pedaço; colados, os players mostram a duração errada e o Safari
// pode parar no meio. Aqui tiramos esses metadados e juntamos só os frames de áudio.

const BITRATES: Record<string, number[]> = {
  // [versão][layer III] em kbps; índice 0 = "free", 15 = inválido
  v1: [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 0],
  v2: [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160, 0],
};
const SAMPLE_RATES: Record<string, number[]> = {
  v1: [44100, 48000, 32000],
  v2: [22050, 24000, 16000],
  v25: [11025, 12000, 8000],
};

type FrameInfo = { length: number; sideInfo: number; samples: number; sampleRate: number };

/** Lê o cabeçalho de um frame MPEG Layer III na posição `i`. */
export function readFrame(b: Uint8Array, i: number): FrameInfo | null {
  if (i + 4 > b.length || b[i] !== 0xff || (b[i + 1] & 0xe0) !== 0xe0) return null;
  const versionBits = (b[i + 1] >> 3) & 0x03; // 3 = MPEG1, 2 = MPEG2, 0 = MPEG2.5
  const layerBits = (b[i + 1] >> 1) & 0x03; // 1 = Layer III
  if (versionBits === 1 || layerBits !== 1) return null;
  const version = versionBits === 3 ? "v1" : versionBits === 2 ? "v2" : "v25";
  const bitrate = BITRATES[version === "v1" ? "v1" : "v2"][(b[i + 2] >> 4) & 0x0f] * 1000;
  const sampleRate = SAMPLE_RATES[version][(b[i + 2] >> 2) & 0x03];
  if (!bitrate || !sampleRate) return null;
  const padding = (b[i + 2] >> 1) & 0x01;
  const mono = ((b[i + 3] >> 6) & 0x03) === 3;
  const length = Math.floor(((version === "v1" ? 144 : 72) * bitrate) / sampleRate) + padding;
  const sideInfo = version === "v1" ? (mono ? 17 : 32) : mono ? 9 : 17;
  return { length, sideInfo, samples: version === "v1" ? 1152 : 576, sampleRate };
}

function skipId3(b: Uint8Array): number {
  if (b.length < 10 || b[0] !== 0x49 || b[1] !== 0x44 || b[2] !== 0x33) return 0; // "ID3"
  const size = ((b[6] & 0x7f) << 21) | ((b[7] & 0x7f) << 14) | ((b[8] & 0x7f) << 7) | (b[9] & 0x7f);
  const footer = b[5] & 0x10 ? 10 : 0;
  return 10 + size + footer;
}

function isInfoFrame(b: Uint8Array, i: number, frame: FrameInfo) {
  const tagAt = i + 4 + frame.sideInfo;
  const tag = String.fromCharCode(...b.subarray(tagAt, tagAt + 4));
  return tag === "Xing" || tag === "Info" || String.fromCharCode(...b.subarray(i + 36, i + 40)) === "VBRI";
}

/** Só os frames de áudio: sem ID3v2 no início, sem frame Xing/Info/VBRI, sem ID3v1 no fim. */
export function stripMp3Metadata(input: Uint8Array): Uint8Array {
  let start = skipId3(input);
  // Acha o primeiro frame válido (pode haver bytes de preenchimento).
  while (start < input.length && !readFrame(input, start)) start++;
  const first = readFrame(input, start);
  if (first && isInfoFrame(input, start, first)) start += first.length;

  let end = input.length;
  if (end - start >= 128 && input[end - 128] === 0x54 && input[end - 127] === 0x41 && input[end - 126] === 0x47) end -= 128; // "TAG"
  return input.subarray(start, end);
}

export function concatMp3(parts: Uint8Array[]): Buffer {
  if (parts.length === 1) return Buffer.from(parts[0]);
  return Buffer.concat(parts.map((p) => stripMp3Metadata(p)));
}

/** Duração em segundos, somando os frames de áudio (ignora ID3 e o frame Xing/Info). */
export function mp3DurationSeconds(input: Uint8Array): number {
  const audio = stripMp3Metadata(input);
  let seconds = 0;
  let i = 0;
  while (i < audio.length) {
    const frame = readFrame(audio, i);
    if (!frame || frame.length <= 0) {
      i++;
      continue;
    }
    seconds += frame.samples / frame.sampleRate;
    i += frame.length;
  }
  return seconds;
}
