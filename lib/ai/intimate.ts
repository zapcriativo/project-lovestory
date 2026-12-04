// Cena íntima das histórias (leve, média e intensa): análise (onde está, quem participa, momentos que viram
// imagem, pontos de efeito sonoro), posição das imagens íntimas e efeitos na narração. Regras puras, testáveis.
// Leve: 1 imagem e poucos efeitos suaves (sem gemido); média: 1 imagem, sem gemido; intensa: 2 imagens
// dentro da cena e gemidos.
//
// Efeitos na narração (testado na Venice com tts-xai-v1, dez/2026): o xAI TTS aceita tags não verbais
// [breath], [inhale], [exhale], [sigh] (documentadas) e [moan] (não documentada, mas sai como gemido
// curto, não é lida em voz alta). Um pedido só com a tag ("[sigh]") devolve ~1,3 s de som. As tags vão nas
// falas da PRÓPRIA personagem (voz dela, feminina ou masculina), nunca no narrador, e só no plano de TTS:
// o texto salvo da história e a amostra não mudam.

import type { Intensity } from "@/lib/ai/prompts";
import type { NarrationSegment } from "@/lib/story-text";
import { INTIMATE_EFFECTS_MAX, intimateImageCount } from "@/lib/ai/estimate";

export type IntimateSound = "breath" | "inhale" | "exhale" | "sigh" | "moan";

export type IntimateEffect = {
  /** Parágrafo (numeração de storyParagraphs) depois do qual o som entra. */
  paragraph: number;
  /** Começo do parágrafo, para achar o lugar de novo se o texto for editado antes de renarrar. */
  anchor: string;
  character: string;
  sound: IntimateSound;
};

/** Momento da cena que vira imagem íntima. */
export type IntimateMoment = {
  /** Parágrafo (numeração de storyParagraphs) depois do qual a imagem entra, segundo a análise. */
  paragraph: number;
  /** Começo do parágrafo (para achar de novo se o texto for editado). */
  anchor: string;
  /** Descrição visual em inglês (passa por sanitizeIntimateScene no prompt da imagem). */
  prompt: string;
};

/** Resultado do passo `intimate_scene` (generation_steps.result). */
export type IntimateScene = {
  found: boolean;
  intensity: Intensity;
  start: number;
  end: number;
  startAnchor: string;
  endAnchor: string;
  participants: string[];
  /** Descrição do 1º momento (compatibilidade com resultados antigos, que só tinham este campo). */
  imagePrompt: string;
  /**
   * Momentos que viram imagem, em ordem: 1 na leve/média, 2 na intensa. Ausente em resultados antigos
   * (antes de dez/2026): use sceneMoments(scene).
   */
  moments?: IntimateMoment[];
  effects: IntimateEffect[];
};

/** Sem acento e minúsculo (para comparar nomes e começos de parágrafo). */
const foldText = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

const SOUNDS: readonly IntimateSound[] = ["breath", "inhale", "exhale", "sigh", "moan"];

const SOFT_SOUNDS: readonly IntimateSound[] = ["breath", "inhale", "exhale", "sigh"];

/** Sons permitidos por intensidade: leve e média só os suaves (sem gemido); intensa tudo. */
export function allowedSounds(intensity: Intensity): readonly IntimateSound[] {
  if (intensity === "intensa") return SOUNDS;
  if (intensity === "media" || intensity === "leve") return SOFT_SOUNDS;
  return [];
}

/** Teto de efeitos na narração: leve 5, média 8, intensa 16. */
export function maxEffects(intensity: Intensity): number {
  return INTIMATE_EFFECTS_MAX[intensity] ?? 0;
}

/** Imagens íntimas pedidas na análise: leve/média 1, intensa 2. */
export const imageCount = (intensity: Intensity) => intimateImageCount(intensity);

const ANCHOR_LENGTH = 60;
export const anchorOf = (paragraph: string) => foldText(paragraph).replace(/\s+/g, " ").trim().slice(0, ANCHOR_LENGTH);

/** Cena vazia (história sem cena íntima ou intensidade leve). */
export function noScene(intensity: Intensity): IntimateScene {
  return { found: false, intensity, start: -1, end: -1, startAnchor: "", endAnchor: "", participants: [], imagePrompt: "", moments: [], effects: [] };
}

type RawAnalysis = {
  has_scene?: boolean;
  start_paragraph?: number;
  end_paragraph?: number;
  participants?: unknown[];
  /** Formato antigo (1 imagem): descrição solta. */
  image_prompt?: string;
  /** Formato atual: momentos que viram imagem (1 na leve/média, 2 na intensa). */
  moments?: { paragraph?: number; image_prompt?: string }[];
  effects?: { paragraph?: number; character?: string; sound?: string }[];
};

/**
 * Valida a resposta da IA contra o texto e o elenco: índices dentro do texto (fim ≥ início), participantes
 * e personagens dos efeitos só do elenco, efeitos dentro da cena, sons da intensidade (gemido na leve/média
 * vira suspiro), no máximo maxEffects(intensity), em ordem e sem repetir o mesmo parágrafo+personagem.
 * Momentos: até imageCount(intensity), com descrição, em ordem de parágrafo; parágrafo fora da cena (ou
 * repetido) vira o terço correspondente da cena. Faltou momento: usa a descrição de outro (ou a do formato
 * antigo, `image_prompt`) no terço que falta.
 */
export function normalizeIntimateAnalysis(raw: RawAnalysis, paragraphs: string[], cast: string[], intensity: Intensity): IntimateScene {
  const allowed = allowedSounds(intensity);
  if (!allowed.length || !raw?.has_scene || !paragraphs.length) return noScene(intensity);
  const last = paragraphs.length - 1;
  const clamp = (n: unknown) => Math.max(0, Math.min(last, Math.round(Number(n))));
  if (!Number.isFinite(Number(raw.start_paragraph))) return noScene(intensity);
  const start = clamp(raw.start_paragraph);
  const end = Number.isFinite(Number(raw.end_paragraph)) ? Math.max(start, clamp(raw.end_paragraph)) : Math.min(last, start + 6);

  const byName = new Map(cast.map((n) => [foldText(n).trim(), n]));
  const byFirst = new Map(cast.map((n) => [foldText(n).trim().split(/\s+/)[0], n]));
  const castName = (name: unknown) => {
    const key = foldText(String(name ?? "")).trim();
    return byName.get(key) ?? byFirst.get(key.split(/\s+/)[0]) ?? null;
  };
  const participants = [...new Set((raw.participants ?? []).map(castName).filter((n): n is string => Boolean(n)))];

  const seen = new Set<string>();
  const effects: IntimateEffect[] = [];
  for (const e of [...(raw.effects ?? [])].sort((a, b) => Number(a.paragraph) - Number(b.paragraph))) {
    if (effects.length >= maxEffects(intensity)) break;
    const p = Number(e.paragraph);
    if (!Number.isFinite(p) || p < start || p > end) continue;
    const character = castName(e.character);
    if (!character || (participants.length && !participants.includes(character))) continue;
    let sound = String(e.sound ?? "") as IntimateSound;
    if (sound === "moan" && !allowed.includes("moan")) sound = "sigh";
    if (!allowed.includes(sound)) continue;
    const key = `${p}:${character}`;
    if (seen.has(key)) continue;
    seen.add(key);
    effects.push({ paragraph: p, anchor: anchorOf(paragraphs[p]), character, sound });
  }

  const moments = normalizeMoments(raw, paragraphs, start, end, imageCount(intensity));
  return {
    found: true,
    intensity,
    start,
    end,
    startAnchor: anchorOf(paragraphs[start]),
    endAnchor: anchorOf(paragraphs[end]),
    participants,
    imagePrompt: moments[0]?.prompt ?? String(raw.image_prompt ?? "").trim(),
    moments,
    effects,
  };
}

/**
 * Posição padrão da imagem `k` (0, 1…) de `count` na cena [start, end]: 1 imagem → começo da cena (como
 * sempre foi); 2 → ao fim do 1º terço e ao fim do 2º terço da cena.
 */
export function sceneSlot(start: number, end: number, k: number, count: number) {
  return count <= 1 ? start : start + Math.floor(((end - start) * (k + 1)) / (count + 1));
}

function normalizeMoments(raw: RawAnalysis, paragraphs: string[], start: number, end: number, count: number): IntimateMoment[] {
  if (count <= 0) return [];
  const given = (Array.isArray(raw.moments) ? raw.moments : [])
    .map((m) => ({ paragraph: Number(m?.paragraph), prompt: String(m?.image_prompt ?? "").trim() }))
    .filter((m) => m.prompt);
  const fallbackPrompt = given[0]?.prompt ?? String(raw.image_prompt ?? "").trim();
  const out: { paragraph: number; prompt: string }[] = [];
  for (let k = 0; k < count; k++) {
    const m = given[k];
    const slot = sceneSlot(start, end, k, count);
    const inScene = m && Number.isFinite(m.paragraph) && m.paragraph >= start && m.paragraph <= end;
    let paragraph = inScene ? Math.round(m.paragraph) : slot;
    // Em ordem e sem repetir: o próximo fica depois do anterior (se couber na cena).
    const prev = out[out.length - 1];
    if (prev && paragraph <= prev.paragraph) paragraph = Math.min(end, Math.max(slot, prev.paragraph + 1));
    out.push({ paragraph, prompt: m?.prompt || given[given.length - 1]?.prompt || fallbackPrompt });
  }
  return out.map((m) => ({ ...m, anchor: anchorOf(paragraphs[m.paragraph] ?? "") }));
}

/**
 * Momentos de um resultado salvo de `intimate_scene`. Resultados antigos (sem `moments`) viram um momento
 * só, no começo da cena, com a descrição de `imagePrompt`.
 */
export function sceneMoments(scene: IntimateScene): IntimateMoment[] {
  if (Array.isArray(scene.moments) && scene.moments.length) return scene.moments;
  return [{ paragraph: scene.start, anchor: scene.startAnchor, prompt: scene.imagePrompt ?? "" }];
}

/**
 * Acha o parágrafo pelo começo do texto (o texto pode ter sido editado). Se o índice salvo ainda bate, fica
 * ele; senão, o parágrafo com o mesmo começo mais perto do índice salvo (parágrafos repetidos não confundem).
 * Sem âncora: o índice salvo, se existir. Não achou: -1.
 */
export function locateParagraph(paragraphs: string[], anchor: string, fallback: number): number {
  if (!anchor) return fallback >= 0 && fallback < paragraphs.length ? fallback : -1;
  const anchors = paragraphs.map(anchorOf);
  const nearest = (match: (a: string) => boolean) => {
    let best = -1;
    anchors.forEach((a, i) => {
      if (match(a) && (best === -1 || Math.abs(i - fallback) < Math.abs(best - fallback))) best = i;
    });
    return best;
  };
  const exact = nearest((a) => a === anchor);
  if (exact !== -1) return exact;
  const prefix = anchor.slice(0, 30);
  return nearest((a) => a.startsWith(prefix));
}

/**
 * Onde a imagem íntima entra (depois de qual parágrafo): no começo da cena, mas sempre DEPOIS da amostra
 * grátis (`sampleParagraphs` parágrafos) e, se der sem sair da cena, depois da imagem suave (parágrafo
 * `sceneImageAfter`, -1 se não houver) com ao menos um parágrafo entre as duas.
 */
export function intimateImageParagraph(o: { start: number; end: number; total: number; sampleParagraphs: number; sceneImageAfter: number }): number {
  const last = o.total - 1;
  const afterSample = o.sampleParagraphs; // índice do 1º parágrafo fora da amostra
  let at = Math.max(o.start, afterSample);
  if (o.sceneImageAfter >= 0 && at <= o.sceneImageAfter + 1) {
    const afterScene = o.sceneImageAfter + 2;
    if (afterScene <= Math.max(o.end, at)) at = afterScene;
  }
  return Math.max(0, Math.min(last, at));
}

/**
 * Onde entram as imagens íntimas (depois de quais parágrafos), em ordem crescente e sem repetir.
 *  - 1 imagem (leve/média e histórias antigas): intimateImageParagraph (começo da cena), como sempre.
 *  - 2 imagens (intensa): nos parágrafos dos momentos (`wanted`, já relocalizados no texto atual; -1 = não
 *    achou → terço da cena), sempre DEPOIS da amostra grátis, dentro da cena quando der, longe da imagem
 *    suave (ao menos um parágrafo entre elas) e com ao menos um parágrafo entre as duas íntimas. Cena curta
 *    demais para separar: a 2ª vai para o parágrafo seguinte; sem parágrafo seguinte, fica uma imagem só.
 */
export function intimateImageParagraphs(o: {
  wanted: number[];
  start: number;
  end: number;
  total: number;
  sampleParagraphs: number;
  sceneImageAfter: number;
}): number[] {
  const count = o.wanted.length;
  if (count === 0 || o.total <= 0) return [];
  if (count === 1) return [intimateImageParagraph(o)];
  const last = o.total - 1;
  const lo = Math.max(0, Math.min(last, Math.max(o.start, o.sampleParagraphs)));
  const hi = Math.max(lo, Math.min(last, o.end));
  const nearScene = (p: number) => o.sceneImageAfter >= 0 && Math.abs(p - o.sceneImageAfter) <= 1;
  const out: number[] = [];
  o.wanted.forEach((w, k) => {
    let p = w >= lo && w <= hi ? w : Math.max(lo, sceneSlot(o.start, o.end, k, count));
    const prev = out[out.length - 1];
    const min = prev === undefined ? lo : prev + 2;
    if (p < min) p = min;
    if (nearScene(p)) {
      const after = o.sceneImageAfter + 2;
      const before = o.sceneImageAfter - 2;
      if (after <= Math.max(hi, min)) p = Math.max(p, after);
      else if (before >= min) p = before;
    }
    if (p > hi) p = prev === undefined ? hi : Math.max(prev + 1, Math.min(hi, p));
    p = Math.min(last, p);
    if (prev !== undefined && p <= prev) return; // sem lugar: fica uma imagem a menos
    out.push(p);
  });
  return out;
}

/** Tag do xAI para o som. */
export const soundTag = (sound: IntimateSound) => `[${sound}]`;

/**
 * Põe os efeitos da cena íntima na narração: depois do último trecho do parágrafo indicado entra um trecho
 * de fala da personagem só com a tag (ex.: "[sigh]"), com a voz DELA. Quem não tem voz própria (cairia no
 * narrador) fica sem efeito. A pausa que vinha depois do parágrafo passa para depois do efeito.
 * Puro: devolve uma lista nova, com ids renumerados.
 */
export function applyIntimateEffects(
  segments: NarrationSegment[],
  effects: { paragraph: number; character: string; sound: IntimateSound }[],
  voices: ReadonlyMap<string, string>,
): NarrationSegment[] {
  if (!effects.length) return segments;
  const byParagraph = new Map<number, { character: string; sound: IntimateSound }[]>();
  for (const e of effects) {
    if (!voices.has(e.character)) continue;
    byParagraph.set(e.paragraph, [...(byParagraph.get(e.paragraph) ?? []), e]);
  }
  const out: NarrationSegment[] = [];
  segments.forEach((s, i) => {
    const next = segments[i + 1];
    const lastOfParagraph = s.paragraph !== undefined && next?.paragraph !== s.paragraph;
    const list = lastOfParagraph ? byParagraph.get(s.paragraph!) : undefined;
    if (!list?.length) {
      out.push({ ...s });
      return;
    }
    out.push({ ...s, breakAfter: "none" });
    list.forEach((e, j) => {
      out.push({
        id: 0,
        speaker: e.character,
        kind: "speech",
        text: soundTag(e.sound),
        paragraph: s.paragraph,
        breakAfter: j === list.length - 1 ? s.breakAfter : "none",
      });
    });
  });
  return out.map((s, id) => ({ ...s, id }));
}
