// Prazer Guiado: marcas de música e de silêncio no texto das falas (puro e testável: tests/guided-tags.test.ts).
//
// `[playmusic]` e `[pausemusic]` podem aparecer em qualquer ponto de uma fala. Elas NÃO vão para o TTS: o texto é dividido
// nas marcas e cada parte é narrada num arquivo próprio (lib/guided/speech.ts). O plano emite um cue por parte e a parte
// que vem DEPOIS da marca carrega a ação (`music: "play" | "pause"`). Marca no começo = ação no primeiro cue; marca no
// fim = parte extra sem texto nem áudio, só com a ação.
//
// `[pauseXs]` (X = segundos, de 1 a 60, com ponto ou vírgula: `[pause8s]`, `[pause2.5s]`) é um SILÊNCIO feito pelo player:
// também divide a fala (cada lado é narrado à parte) mas não gera áudio nem custo de TTS; a parte seguinte só começa X
// segundos depois do fim da anterior (lib/guided/session.ts). Marca no começo = espera antes de falar; no fim = silêncio
// depois da última parte; duas seguidas somam (no máximo 60). Fora de 1–60 a marca é ignorada (o texto segue como se ela
// não existisse) e o admin não consegue salvá-la (`invalidSilenceMarks`). O número X NÃO faz parte do que foi narrado:
// `narrationKey` é o texto "no que importa para o áudio", e o banco (guided_lines_clear_stale_audio) só descarta o áudio
// quando ele muda, não quando só o X muda. A duração do silêncio é sempre lida do texto ATUAL da fala.
// `[pause]` e `[long-pause]` (pausas curtas) continuam indo ao TTS, sem relação com estas.

export type GuidedMusicAction = "play" | "pause";

export type GuidedTextPart = {
  /** Texto da parte, sem as marcas de música e de silêncio (as de respiração etc. continuam). Vazio só na parte final de uma marca de música no fim. */
  text: string;
  /** Ação de música que acontece quando a parte começa. */
  music: GuidedMusicAction | null;
};

/** Limites do silêncio de `[pauseXs]`, em segundos. */
export const SILENCE_MIN_SECONDS = 1;
export const SILENCE_MAX_SECONDS = 60;

/**
 * Marca de música ou de silêncio. Grupo 1 = música; grupo 2 = o número bruto do silêncio (qualquer um que pareça número,
 * a faixa é conferida depois: assim uma marca fora do limite também é reconhecida e nunca chega ao TTS).
 */
const TAG_SRC = String.raw`\[\s*(?:(playmusic|pausemusic)|pause\s*([-+]?\d[\d.,]*)\s*s)\s*\]`;
const tagRe = () => new RegExp(TAG_SRC, "gi");

/** Uma marca `[pauseXs]` (válida ou não), para limpar o texto. */
const SILENCE_ANY = /\[\s*pause\s*[-+]?\d[\d.,]*\s*s\s*\]/gi;

/** Segundos de um número de `[pauseXs]` ("8", "2.5", "2,5"), ou null se não for número ou estiver fora de 1–60. */
export function parseSilenceSeconds(raw: string): number | null {
  const n = Number(raw.trim().replace(",", "."));
  if (!Number.isFinite(n) || n < SILENCE_MIN_SECONDS || n > SILENCE_MAX_SECONDS) return null;
  return n;
}

export type GuidedLineToken =
  | { kind: "text"; text: string }
  | { kind: "music"; action: GuidedMusicAction }
  | { kind: "silence"; seconds: number };

/**
 * Quebra uma fala em itens, na ordem: trechos de texto (espaços normalizados; trecho em branco não existe), marcas de
 * música e silêncios (marcas `[pauseXs]` seguidas, só com espaço entre elas, viram um silêncio que soma, no máximo 60).
 * Marca de silêncio inválida é ignorada: o texto dos dois lados continua um trecho só.
 */
export function tokenizeGuidedLine(raw: string): GuidedLineToken[] {
  const out: GuidedLineToken[] = [];
  let buf = "";
  let last = 0;
  const flush = () => {
    const text = buf.replace(/\s+/g, " ").trim();
    buf = "";
    if (text) out.push({ kind: "text", text });
  };
  for (const m of raw.matchAll(tagRe())) {
    const idx = m.index ?? 0;
    if (m[1]) {
      buf += ` ${raw.slice(last, idx)}`;
      flush();
      out.push({ kind: "music", action: m[1].toLowerCase() === "playmusic" ? "play" : "pause" });
    } else {
      const seconds = parseSilenceSeconds(m[2]);
      buf += ` ${raw.slice(last, idx)}`;
      if (seconds !== null) {
        flush();
        const prev = out[out.length - 1];
        if (prev?.kind === "silence") prev.seconds = Math.min(SILENCE_MAX_SECONDS, prev.seconds + seconds);
        else out.push({ kind: "silence", seconds });
      }
    }
    last = idx + m[0].length;
  }
  buf += ` ${raw.slice(last)}`;
  flush();
  return out;
}

export const hasMusicTags = (text: string): boolean => {
  for (const m of text.matchAll(tagRe())) if (m[1]) return true;
  return false;
};

/** A fala tem alguma marca `[pauseXs]` VÁLIDA (1–60 s)? */
export const hasSilenceTags = (text: string): boolean => tokenizeGuidedLine(text).some((t) => t.kind === "silence");

/** Marcas `[pauseXs]` fora de 1–60 s (ou que não são número), como estão escritas no texto. Vazio = tudo certo. */
export function invalidSilenceMarks(text: string): string[] {
  const bad: string[] = [];
  for (const m of text.matchAll(tagRe())) if (!m[1] && parseSilenceSeconds(m[2]) === null) bad.push(m[0]);
  return bad;
}

/** Mensagem (pt-BR) para o admin quando o texto tem uma `[pauseXs]` fora de 1–60 s; null = sem problema. */
export function silenceMarksError(text: string): string | null {
  const [bad] = invalidSilenceMarks(text);
  if (!bad) return null;
  return `A marca ${bad.replace(/\s+/g, " ")} não vale: o silêncio vai de ${SILENCE_MIN_SECONDS} a ${SILENCE_MAX_SECONDS} segundos (ex.: [pause8s] ou [pause2.5s]).`;
}

/** Canônica de uma marca de silêncio: `[pause8s]`, `[pause2.5s]` (ponto, sem espaços). */
export const silenceTag = (seconds: number): string => `[pause${seconds}s]`;

/**
 * O texto "no que importa para a narração": cada `[pauseXs]` vira `[pause*]`, então mudar só o número X não muda a chave
 * (o áudio já narrado segue valendo), mas pôr, tirar ou mover uma marca muda (a fala é dividida em outros pedaços).
 * É a MESMA regra de `public.guided_narration_key` no banco (migration 20261230000000): mantenha as duas iguais.
 */
export const narrationKey = (text: string): string => text.replace(SILENCE_ANY, "[pause*]");

/**
 * Divide o texto nas marcas de música e de silêncio. Sem marca: uma parte só. Duas marcas de música seguidas sem fala
 * entre elas: vale a última. O silêncio só marca onde a fala se parte (os segundos são lidos por `tokenizeGuidedLine`).
 * Texto em branco sem marca: nenhuma parte.
 */
export function splitGuidedMusicTags(raw: string): GuidedTextPart[] {
  const parts: GuidedTextPart[] = [];
  let pending: GuidedMusicAction | null = null;
  for (const t of tokenizeGuidedLine(raw)) {
    if (t.kind === "music") pending = t.action;
    else if (t.kind === "text") {
      parts.push({ text: t.text, music: pending });
      pending = null;
    }
  }
  if (pending) parts.push({ text: "", music: pending });
  return parts;
}

/** O texto sem as marcas de música nem as de silêncio (legenda e TTS). */
export function stripMusicTags(text: string): string {
  return text.replace(tagRe(), " ").replace(/\s+/g, " ").trim();
}
