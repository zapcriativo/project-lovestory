// Prazer Guiado: marcas de música no texto das falas (puro e testável: tests/guided-tags.test.ts).
//
// `[playmusic]` e `[pausemusic]` podem aparecer em qualquer ponto de uma fala. Elas NÃO vão para o TTS: o texto é dividido
// nas marcas e cada parte é narrada num arquivo próprio (lib/guided/speech.ts). O plano emite um cue por parte e a parte
// que vem DEPOIS da marca carrega a ação (`music: "play" | "pause"`). Marca no começo = ação no primeiro cue; marca no
// fim = parte extra sem texto nem áudio, só com a ação.

export type GuidedMusicAction = "play" | "pause";

export type GuidedTextPart = {
  /** Texto da parte, sem as marcas de música (as de respiração etc. continuam). Vazio só na parte final de uma marca no fim. */
  text: string;
  /** Ação de música que acontece quando a parte começa. */
  music: GuidedMusicAction | null;
};

const MUSIC_TAG = /\[\s*(playmusic|pausemusic)\s*\]/gi;

export const hasMusicTags = (text: string): boolean => {
  MUSIC_TAG.lastIndex = 0;
  return MUSIC_TAG.test(text);
};

/**
 * Divide o texto nas marcas de música. Sem marca: uma parte só. Duas marcas seguidas sem fala entre elas: vale a última.
 * Texto em branco sem marca: nenhuma parte.
 */
export function splitGuidedMusicTags(raw: string): GuidedTextPart[] {
  const parts: GuidedTextPart[] = [];
  let pending: GuidedMusicAction | null = null;
  let last = 0;
  const flush = (chunk: string) => {
    const text = chunk.replace(/\s+/g, " ").trim();
    if (!text) return;
    parts.push({ text, music: pending });
    pending = null;
  };
  for (const m of raw.matchAll(MUSIC_TAG)) {
    flush(raw.slice(last, m.index));
    pending = m[1].toLowerCase() === "playmusic" ? "play" : "pause";
    last = (m.index ?? 0) + m[0].length;
  }
  flush(raw.slice(last));
  if (pending) parts.push({ text: "", music: pending });
  return parts;
}

/** O texto sem as marcas de música (legenda). */
export function stripMusicTags(text: string): string {
  return text.replace(MUSIC_TAG, " ").replace(/\s+/g, " ").trim();
}
