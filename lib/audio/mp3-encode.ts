// PCM → MP3 em JavaScript puro (@breezystack/lamejs, LGPL, sem binário nativo: roda na Vercel).
// 16 min de narração mono 24 kHz levam ~10 s de CPU (medido em dez/2026).
import { Mp3Encoder } from "@breezystack/lamejs";
import type { Pcm } from "@/lib/audio/pcm";

/** Mesmo formato que o xAI entregava em MP3: mono, 128 kbps (taxa de amostragem do PCM, em geral 24 kHz). */
export const NARRATION_KBPS = 128;

export function encodeMp3({ samples, sampleRate }: Pcm, kbps = NARRATION_KBPS): Buffer {
  const encoder = new Mp3Encoder(1, sampleRate, kbps);
  const chunks: Uint8Array[] = [];
  const block = 1152 * 16;
  for (let i = 0; i < samples.length; i += block) {
    const out = encoder.encodeBuffer(samples.subarray(i, i + block));
    if (out.length) chunks.push(out);
  }
  const tail = encoder.flush();
  if (tail.length) chunks.push(tail);
  return Buffer.concat(chunks.map((c) => Buffer.from(c.buffer, c.byteOffset, c.byteLength)));
}
