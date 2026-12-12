// Plano da narração com várias vozes: junta trechos consecutivos da mesma voz em pedidos de TTS
// (até o limite de caracteres) e decide as pausas entre eles. Puro e testável; não altera o texto da história.
//
// Marcadores por modelo (testados com chamadas reais na Venice, dez/2026):
//   MiniMax: `<#0.4#>` com a duração em segundos.
//   xAI:     `[pause]` (≈ +0,9 s) e `[long-pause]` (≈ +1,2 s), inclusive no fim do pedido. SSML `<break>`
//            e `<#x#>` são ignorados (não são lidos em voz alta, mas não pausam). Pausa curta (< 0,7 s)
//            não leva marcador: o xAI já respira entre frases (~0,5 s).
//   Gemini:  `[long pause]` (≈ +1,7 s medido; pausa ≥ 1,1 s). `[pause]` e pausas curtas não têm efeito: a prosódia do modelo
//            decide (~0,4–0,9 s entre frases). Tags de emoção como `[whispers]` foram recusadas (HTTP 400).
//   ElevenLabs: nenhum marcador de pausa funciona (`<break time>` é ignorado e `[pause]` é LIDO em voz alta).
//   Outros (Kokoro etc.): sem marcador.
// Marcadores de um modelo NUNCA podem chegar a outro: `ttsInputFor` limpa o texto de ElevenLabs/Gemini.
//
// Dois jeitos de pausar ENTRE pedidos:
//   "markers" (MiniMax/outros, e o xAI até nov/2026): marcador no fim do pedido; o MP3 já vem com o silêncio.
//   "audio"   (xAI desde dez/2026): o pedido não leva marcador no fim; `gapAfter` diz quantos segundos de
//             silêncio a montagem (lib/audio/pcm.ts) põe depois do pedaço, já sem a sobra das pontas.
//             Medido nas narrações antigas: "[pause]" no fim + sobra das pontas davam 1,2–1,8 s de silêncio
//             a cada parágrafo na intensa (31 pausas > 1,2 s em 16 min) — as "pausas secas".
//
// Falas das personagens (xAI): eram pedidos curtos e soltos (mediana de 15–38 caracteres), muitas sem
// pontuação final ("Aquilo vem pra cá", cortada no travessão da marcação), lidas com entonação de
// "lista" — o "robotizado". Agora cada fala sai com pontuação final natural (… quando a fala continua depois
// da marcação), sem travessões/aspas soltas, e o pedido inteiro da personagem vai embrulhado em <soft>
// (entrega mais suave, tag de embrulho documentada do xAI). O narrador não muda.

import { assetPositions, splitForTts, type NarrationSegment } from "@/lib/story-text";
import { ttsFamily } from "@/lib/ai/voices";
import type { Intensity } from "@/lib/ai/prompts";
import { locateParagraph, type EffectSegment, type IntimateSound } from "@/lib/ai/intimate";
import { parseListenPlan } from "@/lib/ai/listen";
import { parseAmbientPlan } from "@/lib/ai/ambient";

export const PAUSE = {
  speakerChange: 0.4,
  paragraph: 0.5,
  scene: 1.2,
} as const;

/**
 * Cenas mais intensas pedem um ritmo um pouco mais lento. Era 1 / 1,25 / 1,5 (até nov/2026): na intensa toda
 * troca de parágrafo ganhava [pause] e a narração ficava cheia de buracos.
 */
export const PAUSE_SCALE: Record<Intensity, number> = { leve: 1, media: 1.1, intensa: 1.2 };

/**
 * Silêncio (s) que a montagem põe entre pedaços no modo "audio", antes da escala da intensidade. Cada pedaço
 * aparado ainda guarda ~0,06 s antes e ~0,16 s depois do som (lib/audio/pcm.ts: TRIM).
 */
export const AUDIO_GAP = {
  speakerChange: 0.28,
  paragraph: 0.5,
  scene: 1.1,
} as const;

export type PauseStyle = "minimax" | "xai" | "elevenlabs" | "gemini" | "none";

export function pauseStyleFor(model: string): PauseStyle {
  return ttsFamily(model) ?? "none";
}

/** Limiares do xAI (segundos pedidos → marcador). */
export const XAI_PAUSE = { pause: 0.7, longPause: 1.1 } as const;

/** Marcador de pausa no estilo do modelo ("" quando não há). */
export function pauseMarker(seconds: number, style: PauseStyle = "minimax"): string {
  if (style === "minimax") return seconds > 0 ? `<#${Math.min(seconds, 5).toFixed(1)}#>` : "";
  if (style === "xai") return seconds >= XAI_PAUSE.longPause ? "[long-pause]" : seconds >= XAI_PAUSE.pause ? "[pause]" : "";
  if (style === "gemini") return seconds >= XAI_PAUSE.longPause ? "[long pause]" : "";
  return "";
}

const FOREIGN_MARKS = /\[(?:pause|long-pause|breath|inhale|exhale|sigh|laugh|chuckle|moan|moan_loud|moan_whisper|playmusic|pausemusic|pause\d+(?:\.\d+)?s)\]/gi;
const FOREIGN_WRAPS = /<\/?(?:soft|whisper|loud|slow|fast|emphasis|higher-pitch|lower-pitch|break)\b[^>]*>/gi;
const MINIMAX_BREAKS = /<#[\d.]+#>/g;

/**
 * Texto que vai ao TTS de ElevenLabs/Gemini: tira os marcadores dos OUTROS modelos (eles seriam lidos em voz alta: o
 * ElevenLabs lê "[pause]" como "Pause" e "[moan]" como "Moa"). Conversões:
 *   Gemini: `[long-pause]` → `[long pause]` (único marcador que ele entende; pausa ~1,7 s). Sem pausa no começo/fim do pedido.
 *   Os demais marcadores (`[pause]`, `[breath]`, `[sigh]`, `[moan]`, `<soft>`, `<whisper>`, `<loud>`, `<#0.4#>`…) saem sem deixar rastro.
 * Outros modelos: o texto volta igual.
 */
export function ttsInputFor(text: string, model: string): string {
  const family = ttsFamily(model);
  if (family !== "elevenlabs" && family !== "gemini") return text;
  const PAUSE_SLOT = "\u0001";
  let t = family === "gemini" ? text.replace(/\[long[- ]pause\]/gi, PAUSE_SLOT) : text;
  t = t.replace(FOREIGN_MARKS, " ").replace(FOREIGN_WRAPS, "").replace(MINIMAX_BREAKS, " ");
  t = t.replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/ ([.,!?…;:])/g, "$1");
  // Pausa do Gemini só entre frases (nunca no começo/fim do pedido, nem repetida).
  t = t.replace(/^[\s\u0001]+|[\s\u0001]+$/g, "").replace(/(?:\s*\u0001)+/g, " [long pause]");
  return t.trim();
}

/** Folga no limite de caracteres: marcador de pausa + embrulho <soft>…</soft>. */
const MARKER_RESERVE = 32;

export type TtsRequest = {
  voice: string;
  text: string;
  /** Modo "audio": segundos de silêncio depois deste pedaço (a montagem põe). Ausente = 0. */
  gapAfter?: number;
  /** Parágrafos (numeração de storyParagraphs) cobertos pelo pedido: [primeiro, último]. */
  paragraphs?: [number, number];
};

/** Como as personagens falam no xAI: "soft" = pedido inteiro em <soft>…</soft>; "plain" = sem embrulho. */
export type CharacterStyle = "soft" | "plain";

export type NarrationPlanOptions = {
  maxChars: number;
  /** Voz do narrador. */
  narratorVoice: string;
  /** Nome da personagem → voz. Quem não estiver aqui é lido pelo narrador. */
  voices: ReadonlyMap<string, string>;
  /** Sintaxe de pausa do modelo (padrão: minimax). "none" = nenhum marcador no texto. */
  pauses?: PauseStyle;
  pauseScale?: number;
  /** Pausa entre pedidos: marcador no texto (padrão) ou silêncio posto na montagem (`gapAfter`). */
  gaps?: "markers" | "audio";
  /** Entrega das falas das personagens no xAI (padrão "soft"). */
  characterStyle?: CharacterStyle;
  /** Intensidade (micro-vocalizações dos sons de prazer). */
  intensity?: Intensity;
  /** Parágrafos que sempre começam um pedido novo (começo e fim da cena: marcação exata em segundos). */
  breakBefore?: ReadonlySet<number>;
};

export function voiceFor(segment: Pick<NarrationSegment, "speaker">, opts: Pick<NarrationPlanOptions, "narratorVoice" | "voices">) {
  return (segment.speaker && opts.voices.get(segment.speaker)) || opts.narratorVoice;
}

// --- Falas -------------------------------------------------------------------------------

/**
 * Fala da personagem pronta para o TTS: sem travessões/aspas soltas nas pontas, reticências "..." → "…",
 * vírgula/ponto e vírgula/dois-pontos no fim viram pontuação final e fala sem pontuação final ganha "."
 * (ou "…" quando continua depois da marcação: "— Eu acho — disse ela — que sim.").
 */
export function speechForTts(text: string, continues = false): string {
  let t = text
    .replace(/\.{3,}/g, "…")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[—–\-"“”«»'\s]+/, "")
    .replace(/[—–\-"“”«»'\s]+$/, "")
    .trim();
  if (!t) return "";
  t = t.replace(/[,;:]+$/, "");
  if (!/[.!?…]$/.test(t)) t += continues ? "…" : ".";
  return t;
}

/** Tag do xAI do som que entra junto de uma fala. */
export const soundTag = (sound: IntimateSound) => (sound === "moan" || sound === "moan_soft" ? "[moan]" : `[${sound}]`);

/**
 * Micro-vocalizações de prazer (som sem fala), na voz da personagem. Interjeições curtas dão ao modelo uma
 * "frase" para entoar (um pedido só com a tag soava como cansaço). Alternam para não repetir.
 * Validar de ouvido (scripts/audio-samples.mjs) antes de mexer.
 */
export const VOCALIZATIONS: Record<IntimateSound, readonly string[]> = {
  breath: ["[breath] Ah…", "Hum… [breath]"],
  sigh: ["[sigh] Hum…", "Ah… [sigh]"],
  moan_soft: ["Hum… [moan]", "[moan] Ah…"],
  moan: ["[moan] Ah… [moan]", "Ah… [moan] Hum…"],
};

export function vocalization(sound: IntimateSound, variant = 0): string {
  const list = VOCALIZATIONS[sound];
  return list[variant % list.length];
}

/** O pedido da personagem vai em <soft>? Leve/média com som de prazer: sempre (gemido suave); intensa com gemido pleno: não. */
function wrapSoft(style: CharacterStyle, effects: IntimateSound[], intensity: Intensity | undefined) {
  if (effects.includes("moan")) return false;
  if (effects.length && intensity !== "intensa") return true;
  return style === "soft";
}

// --- Plano -------------------------------------------------------------------------------

export function buildNarrationPlan(segments: EffectSegment[], opts: NarrationPlanOptions): TtsRequest[] {
  const scale = opts.pauseScale ?? 1;
  const style = opts.pauses ?? "minimax";
  const audioGaps = opts.gaps === "audio";
  const xai = style === "xai";
  const characterStyle = opts.characterStyle ?? "soft";
  const limit = style === "none" && !xai ? opts.maxChars : opts.maxChars - MARKER_RESERVE;
  const gap = (seconds: number) => {
    const marker = pauseMarker(seconds * scale, style);
    return marker ? ` ${marker}` : "";
  };
  const breakGap = (b: NarrationSegment["breakAfter"], change: boolean) =>
    b === "scene" ? PAUSE.scene : b === "paragraph" ? (change ? Math.max(PAUSE.paragraph, PAUSE.speakerChange) : PAUSE.paragraph) : change ? PAUSE.speakerChange : 0;
  const audioGap = (b: NarrationSegment["breakAfter"], change: boolean) =>
    (b === "scene" ? AUDIO_GAP.scene : b === "paragraph" ? AUDIO_GAP.paragraph : change ? AUDIO_GAP.speakerChange : 0.12) * scale;
  // Dentro de um pedido (mesma voz): no modo "audio" só a troca de cena ganha marcador (o xAI já respira ~0,5 s
  // entre parágrafos); no modo "markers", como antes.
  const innerJoiner = (b: NarrationSegment["breakAfter"]) => {
    if (b === "none") return " ";
    if (audioGaps) return b === "scene" && pauseMarker(XAI_PAUSE.pause, style) ? ` ${pauseMarker(XAI_PAUSE.pause, style)} ` : " ";
    return gap(breakGap(b, false)) + " ";
  };

  const plan: TtsRequest[] = [];
  type Current = { voice: string; text: string; lastBreak: NarrationSegment["breakAfter"]; character: boolean; effects: IntimateSound[]; first?: number; last?: number };
  let current: Current | null = null;
  let vocalCount = 0;

  const close = (nextVoice: string | null, nextBreak: NarrationSegment["breakAfter"]) => {
    if (!current) return;
    const change = nextVoice !== null && nextVoice !== current.voice;
    let text = current.text.trim();
    if (xai && current.character && wrapSoft(characterStyle, current.effects, opts.intensity)) text = `<soft>${text}</soft>`;
    const request: TtsRequest = { voice: current.voice, text };
    if (current.first !== undefined) request.paragraphs = [current.first, current.last ?? current.first];
    if (audioGaps) {
      if (nextVoice !== null) request.gapAfter = Math.round(audioGap(nextBreak, change) * 100) / 100;
    } else {
      // A pausa entre dois pedidos vai no fim do primeiro (o MP3 sai com o silêncio embutido).
      const seconds = breakGap(nextBreak, change);
      if (nextVoice !== null && seconds) request.text += gap(seconds);
    }
    plan.push(request);
    current = null;
  };

  segments.forEach((segment, index) => {
    const voice = voiceFor(segment, opts);
    // Fala de personagem = falante conhecido no mapa de vozes. Não compara a voz com a do narrador: em 1ª pessoa a
    // narradora TEM a voz do narrador e suas falas continuam sendo de personagem (<soft>, [moan], sons de prazer).
    const character = Boolean(segment.speaker && opts.voices.has(segment.speaker)) && segment.kind === "speech";
    const next = segments[index + 1];
    let text: string;
    if (segment.effect && !segment.text.trim()) {
      if (!xai || !character) return; // sons só no xAI e só na voz da personagem
      text = vocalization(segment.effect, vocalCount++);
    } else if (segment.kind === "speech") {
      // Fala (de personagem ou lida pelo narrador quando o falante é desconhecido): pontuação natural.
      const continues = next?.paragraph === segment.paragraph && segments.slice(index + 1).some((s) => s.paragraph === segment.paragraph && s.kind === "speech" && s.speaker === segment.speaker && s.text.trim());
      text = speechForTts(segment.text, continues);
      if (segment.effect && xai && character) text = `${soundTag(segment.effect)} ${text}`;
    } else {
      text = segment.text;
    }
    if (!text.trim()) return;

    const previous = segments[index - 1];
    const startsParagraph = segment.paragraph !== undefined && previous?.paragraph !== segment.paragraph;
    if (current && startsParagraph && opts.breakBefore?.has(segment.paragraph!)) close(voice, current.lastBreak);

    const pieces = splitForTts(text, limit);
    pieces.forEach((piece, i) => {
      const lastPiece = i === pieces.length - 1;
      const joinBreak = current?.lastBreak ?? "none";
      const track = (c: Current) => {
        if (segment.paragraph === undefined) return;
        c.first ??= segment.paragraph;
        c.last = segment.paragraph;
      };
      if (current && current.voice === voice) {
        const joiner = innerJoiner(joinBreak);
        if ((current.text + joiner + piece).length <= limit) {
          current.text += joiner + piece;
          current.lastBreak = lastPiece ? segment.breakAfter : "none";
          if (segment.effect && xai && character) current.effects.push(segment.effect);
          track(current);
          return;
        }
      }
      close(voice, joinBreak);
      const fresh: Current = { voice, text: piece, lastBreak: lastPiece ? segment.breakAfter : "none", character, effects: segment.effect && xai && character ? [segment.effect] : [] };
      track(fresh);
      current = fresh;
    });
  });
  close(null, "none");
  return plan.filter((r) => r.text.trim());
}

/** Total de caracteres enviados ao TTS (é o que a Venice cobra). */
export function planCharacters(plan: TtsRequest[]) {
  return plan.reduce((sum, r) => sum + r.text.length, 0);
}

// --- Marcação da cena em segundos ----------------------------------------------------------

export type SceneSeconds = { startSeconds: number; endSeconds: number };

/**
 * Segundos da cena [start, end] (parágrafos) na narração montada, a partir de onde cada pedaço começa e
 * termina (`timings`, na mesma ordem do plano). O plano é quebrado no começo da cena e depois do fim
 * (`breakBefore`), então os limites caem em pedaços. Pedido que cobre a cena só em parte (plano sem
 * quebra): proporção de caracteres dentro dele. null se nenhum pedaço cobre a cena.
 */
export function sceneSecondsFromTimings(
  plan: readonly TtsRequest[],
  timings: readonly { start: number; end: number }[],
  scene: { start: number; end: number },
): SceneSeconds | null {
  let startSeconds: number | null = null;
  let endSeconds: number | null = null;
  plan.forEach((r, i) => {
    const t = timings[i];
    if (!t || !r.paragraphs) return;
    const [first, last] = r.paragraphs;
    if (last < scene.start || first > scene.end) return;
    const span = Math.max(1, last - first + 1);
    if (startSeconds === null) {
      const into = first >= scene.start ? 0 : (scene.start - first) / span;
      startSeconds = t.start + into * (t.end - t.start);
    }
    const out = last <= scene.end ? 1 : (scene.end - first + 1) / span;
    endSeconds = t.start + out * (t.end - t.start);
  });
  if (startSeconds === null || endSeconds === null) return null;
  return { startSeconds: round2(startSeconds), endSeconds: round2(Math.max(startSeconds, endSeconds)) };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/**
 * Estimativa dos segundos da cena numa narração JÁ GRAVADA (sem renarrar): proporção dos caracteres
 * narrados antes do começo e até o fim da cena × duração total. Erro típico de alguns segundos a ~2% da
 * duração (o ritmo varia entre as vozes); por isso vem marcada como estimada.
 */
export function estimateSceneSeconds(paragraphs: readonly string[], scene: { start: number; end: number }, narrationSeconds: number): SceneSeconds | null {
  if (!paragraphs.length || !(narrationSeconds > 0) || scene.start < 0 || scene.start >= paragraphs.length) return null;
  const weights = paragraphs.map((p) => p.length + 1);
  const total = weights.reduce((a, b) => a + b, 0);
  const before = weights.slice(0, scene.start).reduce((a, b) => a + b, 0);
  const through = weights.slice(0, Math.min(paragraphs.length, scene.end + 1)).reduce((a, b) => a + b, 0);
  return { startSeconds: round2((before / total) * narrationSeconds), endSeconds: round2((through / total) * narrationSeconds) };
}

// --- Narradora única: âncoras da sincronia -------------------------------------------------

/**
 * Parágrafos que SEMPRE começam um pedido novo (âncoras da sincronia, numeração de storyParagraphs do texto original):
 * começo e depois do fim da cena principal, imagens do texto (no parágrafo e no seguinte), imagens do modo ouvir
 * (listen_plan) e começo de cada trecho do ambiente. Pedido novo = segundo medido, não interpolado.
 */
export function narrationAnchors(o: {
  paragraphs: readonly string[];
  body: string;
  scene: { start: number; end: number } | null;
  listenPlan: unknown;
  ambientPlan: unknown;
}): Set<number> {
  const total = o.paragraphs.length;
  const out = new Set<number>();
  const add = (p: number) => {
    if (Number.isFinite(p) && p > 0 && p < total) out.add(Math.round(p));
  };
  if (o.scene) {
    add(o.scene.start);
    add(o.scene.end + 1);
  }
  for (const a of assetPositions(o.body)) {
    add(a.afterParagraph);
    add(a.afterParagraph + 1);
  }
  for (const i of parseListenPlan(o.listenPlan)?.images ?? []) add(i.paragraph);
  for (const seg of parseAmbientPlan(o.ambientPlan)?.segments ?? []) {
    const at = locateParagraph([...o.paragraphs], seg.startAnchor, seg.startParagraph);
    add(at >= 0 ? at : seg.startParagraph);
  }
  return out;
}
