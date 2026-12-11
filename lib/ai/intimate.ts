// Cena íntima das histórias (leve, média e intensa): análise (onde está, quem participa, momentos que viram
// imagem, pontos de efeito sonoro), posição das imagens íntimas e efeitos na narração. Regras puras, testáveis.
// Imagens íntimas (dez/2026): leve 1 (sugestiva); média e intensa 1 POR ATO escolhido pelo admin (lib/ai/acts.ts),
// cada uma no parágrafo em que o seu ato acontece. Histórias antigas, sem atos: média 1, intensa 2.
// Efeitos: leve e média suaves (respiração, suspiro e gemido SUAVE de prazer); intensa com gemidos.
//
// Efeitos na narração (xAI TTS, tts-xai-v1): tags não verbais [breath], [inhale], [exhale], [sigh]
// (documentadas), [moan] (não documentada, sai como gemido curto) e as de embrulho <soft>, <whisper>, <slow>.
// Até nov/2026 cada efeito era um pedido SÓ com a tag ("[sigh]"): ~1,3 s de som solto, que soava como cansaço.
// Desde dez/2026 o som de prazer:
//  - entra NA FALA da personagem quando ela fala naquele parágrafo ("[moan] Não para…"), com o contexto da
//    frase dando a entonação; ou
//  - vira uma micro-vocalização dela ("Hum… [moan]", "[breath] Ah…"), na voz DELA.
// Leve e média usam <soft> e o gemido suave ("moan_soft"); a intensa tem o gemido pleno ("moan").
// As tags vão só no plano de TTS (lib/ai/narration.ts): o texto salvo da história e a amostra não mudam,
// e o narrador nunca recebe efeito.

import type { Intensity } from "@/lib/ai/prompts";
import type { NarrationSegment } from "@/lib/story-text";
import { INTIMATE_EFFECTS_MAX, intimateImageCount } from "@/lib/ai/estimate";
import { choosePoses } from "@/lib/ai/poses";
import { cleanMoodLight } from "@/lib/ai/art-direction";
import { actForImage, MAX_ACTS, posesForAct, preferredPosesForImages } from "@/lib/ai/acts";

// Catálogo de posições das imagens íntimas (poses.ts): re-exportado aqui, onde o resto da cena íntima mora.
export { choosePoses, INTIMATE_POSES, isPoseId, pickPose, poseCatalogText, poseDescription, posesFor, type IntimatePose } from "@/lib/ai/poses";

/**
 * Sons de prazer: respiração ofegante, suspiro, gemido suave (todas as intensidades) e gemido (só intensa).
 * Resultados antigos podem ter "inhale"/"exhale" (viram "breath") e "moan" na leve/média (vira "moan_soft").
 */
export type IntimateSound = "breath" | "sigh" | "moan_soft" | "moan";

/** Segmento da narração com o som de prazer da personagem (só no plano de TTS). */
export type EffectSegment = NarrationSegment & {
  /**
   * Fala: o som entra junto da fala ("[moan] Não para…"). Trecho de fala com texto vazio: micro-vocalização
   * sozinha na voz da personagem ("Hum… [moan]").
   */
  effect?: IntimateSound;
};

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
  /**
   * Posição do casal (id do catálogo, lib/ai/poses.ts), diferente nas imagens da história. Ausente em resultados
   * antigos (antes de dez/2026): a imagem sai só com a descrição.
   */
  pose?: string;
  /** Ato da cena (lib/ai/acts.ts) que a imagem mostra; ausente em resultados antigos ou sem atos escolhidos. */
  act?: string;
  /** Cor e luz deste momento (`mood_light`, inglês curto, sanitizado); ausente em resultados antigos: vale a paleta da história. */
  mood?: string;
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
  /** Atos/posições escolhidos para a cena (ids de lib/ai/acts.ts, em ordem); ausente em histórias antigas. */
  acts?: string[];
  effects: IntimateEffect[];
};

/** Sem acento e minúsculo (para comparar nomes e começos de parágrafo). */
const foldText = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

const SOUNDS: readonly IntimateSound[] = ["breath", "sigh", "moan_soft", "moan"];

const SOFT_SOUNDS: readonly IntimateSound[] = ["breath", "sigh", "moan_soft"];

/** Sons permitidos por intensidade: leve e média os suaves (com gemido SUAVE); intensa também o gemido pleno. */
export function allowedSounds(intensity: Intensity): readonly IntimateSound[] {
  if (intensity === "intensa") return SOUNDS;
  if (intensity === "media" || intensity === "leve") return SOFT_SOUNDS;
  return [];
}

/**
 * Som da análise (atual ou antiga) → som permitido na intensidade, ou null. "inhale"/"exhale" (antigos) viram
 * "breath"; "moan" na leve/média vira "moan_soft"; "moan_soft" fica.
 */
export function normalizeSound(raw: unknown, intensity: Intensity): IntimateSound | null {
  let sound = String(raw ?? "").trim().toLowerCase();
  if (sound === "inhale" || sound === "exhale") sound = "breath";
  if (sound === "moan" && intensity !== "intensa") sound = "moan_soft";
  const allowed = allowedSounds(intensity);
  return (allowed as readonly string[]).includes(sound) ? (sound as IntimateSound) : null;
}

/** Teto de efeitos na narração: leve 5, média 8, intensa 16. */
export function maxEffects(intensity: Intensity): number {
  return INTIMATE_EFFECTS_MAX[intensity] ?? 0;
}

/** Imagens íntimas das histórias sem atos (geradas antes da escolha de atos): média 1, intensa 2. */
const LEGACY_IMAGE_COUNT: Partial<Record<Intensity, number>> = { media: 1, intensa: 2 };

/**
 * Média/intensa com atos escolhidos: uma imagem íntima POR ATO (decisão de produto, dez/2026), cada uma retratando o
 * seu ato. Leve nunca (1 imagem sugestiva só).
 */
export const imagesPerAct = (intensity: Intensity | string | undefined, acts: readonly string[] | undefined) =>
  (intensity === "media" || intensity === "intensa") && (acts?.length ?? 0) > 0;

/**
 * Imagens íntimas pedidas na análise da cena: leve 1; média/intensa 1 por ato (até MAX_ACTS); sem atos (histórias
 * antigas): média 1, intensa 2. Intensidade desconhecida: 0.
 */
export function imageCount(intensity: Intensity, acts: readonly string[] = []): number {
  if (!intimateImageCount(intensity)) return 0;
  if (imagesPerAct(intensity, acts)) return Math.min(MAX_ACTS, acts.length);
  return LEGACY_IMAGE_COUNT[intensity] ?? 1;
}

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
  /** Formato atual: momentos que viram imagem (leve 1; 1 por ato na média/intensa; sem atos, 1 ou 2). */
  moments?: { paragraph?: number; image_prompt?: string; pose?: string; act?: string; mood_light?: string }[];
  effects?: { paragraph?: number; character?: string; sound?: string }[];
};

/**
 * Valida a resposta da IA contra o texto e o elenco: índices dentro do texto (fim ≥ início), participantes
 * e personagens dos efeitos só do elenco, efeitos dentro da cena, sons da intensidade (gemido na leve/média
 * vira gemido suave; inhale/exhale viram breath), no máximo maxEffects(intensity), em ordem e sem repetir o mesmo parágrafo+personagem.
 * Momentos: até imageCount(intensity), com descrição, em ordem de parágrafo; parágrafo fora da cena (ou
 * repetido) vira o terço correspondente da cena. Faltou momento: usa a descrição de outro (ou a do formato
 * antigo, `image_prompt`) no terço que falta. Cada momento ganha uma `pose` do catálogo, diferente das outras
 * (a IA escolhe; id inexistente ou repetido é trocado por uma que ainda não saiu).
 */
export function normalizeIntimateAnalysis(raw: RawAnalysis, paragraphs: string[], cast: string[], intensity: Intensity, acts: readonly string[] = [], narrator?: string, menage = false): IntimateScene {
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
  // 1ª pessoa: o nome da narradora quase não aparece no texto ("eu"), então a IA pode esquecê-la; numa cena com menos de
  // duas pessoas ela entra (quem observa a cena de fora, com duas pessoas já listadas, não é incluída).
  const narratorName = narrator ? castName(narrator) : null;
  if (narratorName && !participants.includes(narratorName) && participants.length < (menage ? 3 : 2)) participants.unshift(narratorName);

  const seen = new Set<string>();
  const effects: IntimateEffect[] = [];
  for (const e of [...(raw.effects ?? [])].sort((a, b) => Number(a.paragraph) - Number(b.paragraph))) {
    if (effects.length >= maxEffects(intensity)) break;
    const p = Number(e.paragraph);
    if (!Number.isFinite(p) || p < start || p > end) continue;
    const character = castName(e.character);
    if (!character || (participants.length && !participants.includes(character))) continue;
    const sound = normalizeSound(e.sound, intensity);
    if (!sound) continue;
    const key = `${p}:${character}`;
    if (seen.has(key)) continue;
    seen.add(key);
    effects.push({ paragraph: p, anchor: anchorOf(paragraphs[p]), character, sound });
  }

  const moments = imagesPerAct(intensity, acts)
    ? normalizeActMoments(raw, paragraphs, start, end, acts.slice(0, MAX_ACTS), participants.length || cast.length)
    : normalizeMoments(raw, paragraphs, start, end, imageCount(intensity, acts), participants.length || cast.length, acts);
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
    ...(acts.length ? { acts: [...acts] } : {}),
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

function normalizeMoments(raw: RawAnalysis, paragraphs: string[], start: number, end: number, count: number, people?: number, acts: readonly string[] = []): IntimateMoment[] {
  if (count <= 0) return [];
  const given = (Array.isArray(raw.moments) ? raw.moments : [])
    .map((m) => ({
      paragraph: Number(m?.paragraph),
      prompt: String(m?.image_prompt ?? "").trim(),
      pose: typeof m?.pose === "string" ? m.pose : "",
      act: typeof m?.act === "string" ? m.act.trim() : "",
      mood: cleanMoodLight(m?.mood_light),
    }))
    .filter((m) => m.prompt);
  const fallbackPrompt = given[0]?.prompt ?? String(raw.image_prompt ?? "").trim();
  // Com atos escolhidos, a pose combina com o ato da imagem (o que a IA indicou, ou o da posição na cena).
  const hinted = given.slice(0, count).map((m) => m.act);
  const poses = choosePoses({ count, requested: given.slice(0, count).map((m) => m.pose), people, preferred: preferredPosesForImages(acts, count, hinted) });
  const out: { paragraph: number; prompt: string; pose: string; act?: string; mood?: string }[] = [];
  for (let k = 0; k < count; k++) {
    const m = given[k];
    const slot = sceneSlot(start, end, k, count);
    const inScene = m && Number.isFinite(m.paragraph) && m.paragraph >= start && m.paragraph <= end;
    let paragraph = inScene ? Math.round(m.paragraph) : slot;
    // Em ordem e sem repetir: o próximo fica depois do anterior (se couber na cena).
    const prev = out[out.length - 1];
    if (prev && paragraph <= prev.paragraph) paragraph = Math.min(end, Math.max(slot, prev.paragraph + 1));
    const act = acts.length ? (hinted[k] && acts.includes(hinted[k]) ? hinted[k] : actForImage(acts, k, count)) : undefined;
    out.push({ paragraph, prompt: m?.prompt || given[given.length - 1]?.prompt || fallbackPrompt, pose: poses[k], ...(act ? { act } : {}), ...(m?.mood ? { mood: m.mood } : {}) });
  }
  return out.map((m) => ({ ...m, anchor: anchorOf(paragraphs[m.paragraph] ?? "") }));
}

/**
 * Um momento POR ATO (média/intensa com atos), na ordem dos atos: o momento k mostra o ato k. O momento da IA de cada
 * ato é o que traz o id dele (`act`); sem isso, o da mesma posição na lista; sem nenhum, a descrição de outro. O
 * parágrafo é o que a IA indicou para aquele ato, se estiver dentro da cena; senão a fração k da cena (sceneSlot).
 * Em ordem e sem repetir parágrafo (quando a cena comporta). A pose de cada imagem vem das poses do ato (lib/ai/acts.ts)
 * e é diferente das outras.
 */
function normalizeActMoments(raw: RawAnalysis, paragraphs: string[], start: number, end: number, acts: readonly string[], people?: number): IntimateMoment[] {
  const count = acts.length;
  if (!count) return [];
  const given = (Array.isArray(raw.moments) ? raw.moments : [])
    .map((m) => ({
      paragraph: Number(m?.paragraph),
      prompt: String(m?.image_prompt ?? "").trim(),
      pose: typeof m?.pose === "string" ? m.pose : "",
      act: typeof m?.act === "string" ? m.act.trim() : "",
      mood: cleanMoodLight(m?.mood_light),
    }))
    .filter((m) => m.prompt);
  const fallbackPrompt = given[0]?.prompt ?? String(raw.image_prompt ?? "").trim();
  const used = new Set<number>();
  // 1º: o momento que diz o id do ato; 2º: o da mesma posição que não disse um ato da lista; 3º: qualquer um que sobrou.
  const picked = acts.map((act) => {
    const i = given.findIndex((g, j) => !used.has(j) && g.act === act);
    if (i !== -1) used.add(i);
    return i;
  });
  picked.forEach((i, k) => {
    if (i !== -1) return;
    const same = given[k] && !used.has(k) && !acts.includes(given[k].act) ? k : given.findIndex((g, j) => !used.has(j) && !acts.includes(g.act));
    if (same !== -1) {
      used.add(same);
      picked[k] = same;
    }
  });
  const chosen = picked.map((i) => (i === -1 ? undefined : given[i]));
  const poses = choosePoses({ count, requested: chosen.map((m) => m?.pose), people, preferred: acts.map((id) => [...posesForAct(id)]) });
  const out: { paragraph: number; prompt: string; pose: string; act: string; mood?: string }[] = [];
  acts.forEach((act, k) => {
    const m = chosen[k];
    const slot = sceneSlot(start, end, k, count);
    const inScene = m && Number.isFinite(m.paragraph) && m.paragraph >= start && m.paragraph <= end;
    let paragraph = inScene ? Math.round(m.paragraph) : slot;
    const prev = out[out.length - 1];
    if (prev && paragraph <= prev.paragraph) paragraph = Math.min(end, Math.max(slot, prev.paragraph + 1));
    out.push({ paragraph, prompt: m?.prompt || given[given.length - 1]?.prompt || fallbackPrompt, pose: poses[k], act, ...(m?.mood ? { mood: m.mood } : {}) });
  });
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
 *  - 1 imagem (leve e histórias antigas): intimateImageParagraph (começo da cena), como sempre.
 *  - 2 ou mais (1 por ato na média/intensa; 2 na intensa antiga): nos parágrafos dos momentos (`wanted`, já
 *    relocalizados no texto atual; -1 = não achou → a fração k da cena), sempre DEPOIS da amostra grátis, dentro da
 *    cena quando der, longe da imagem suave (ao menos um parágrafo entre elas) e com ao menos um parágrafo entre duas
 *    íntimas. Se a cena não comporta todas assim, aceita íntimas em parágrafos seguidos; ainda sem lugar, as últimas vão
 *    para os parágrafos logo depois da cena; sem parágrafo nenhum, ficam de fora (as do fim da lista: o índice de cada
 *    posição continua batendo com o do momento).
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
  // `gap`: distância mínima entre duas íntimas (2 = um parágrafo no meio; 1 = seguidas). `strict`: não sai da cena.
  const place = (gap: number, strict: boolean): number[] => {
    const out: number[] = [];
    for (const [k, w] of o.wanted.entries()) {
      let p = w >= lo && w <= hi ? w : Math.max(lo, sceneSlot(o.start, o.end, k, count));
      const prev = out[out.length - 1];
      const min = prev === undefined ? lo : prev + gap;
      if (p < min) p = min;
      if (nearScene(p)) {
        const after = o.sceneImageAfter + 2;
        const before = o.sceneImageAfter - 2;
        if (after <= Math.max(hi, min)) p = Math.max(p, after);
        else if (before >= min) p = before;
      }
      if (p > hi) {
        if (strict) break;
        p = prev === undefined ? hi : Math.max(prev + 1, Math.min(hi, p));
      }
      p = Math.min(last, p);
      if (prev !== undefined && p <= prev) break; // sem lugar: as que faltam ficam de fora
      out.push(p);
    }
    return out;
  };
  const roomy = place(2, true);
  if (roomy.length === count) return roomy;
  const tight = place(1, true);
  if (tight.length === count) return tight;
  return place(2, false);
}

/**
 * Põe os sons de prazer da cena íntima na narração (só no plano de TTS). Para cada efeito (depois do
 * parágrafo `paragraph`, da personagem `character`):
 *  - se a personagem FALA nesse parágrafo, o som entra na última fala dela ali (`effect` no segmento): a frase
 *    dá contexto e a entonação sai de prazer, não de cansaço;
 *  - senão, entra depois do parágrafo um trecho de fala dela só com o som (texto vazio + `effect`), que o
 *    plano vira micro-vocalização ("Hum… [moan]").
 * Quem não tem voz própria (cairia no narrador) fica sem efeito. A pausa que vinha depois do parágrafo passa
 * para depois do som. Puro: devolve uma lista nova, com ids renumerados.
 */
export function applyIntimateEffects(
  segments: NarrationSegment[],
  effects: { paragraph: number; character: string; sound: IntimateSound }[],
  voices: ReadonlyMap<string, string>,
): EffectSegment[] {
  if (!effects.length) return segments;
  const out: EffectSegment[] = segments.map((s) => ({ ...s }));
  const standalone = new Map<number, { character: string; sound: IntimateSound }[]>();
  for (const e of effects) {
    if (!voices.has(e.character)) continue;
    // Última fala da personagem no parágrafo que ainda não tem som.
    let speech = -1;
    out.forEach((s, i) => {
      if (s.paragraph === e.paragraph && s.kind === "speech" && s.speaker === e.character && !s.effect && s.text.trim()) speech = i;
    });
    if (speech !== -1) out[speech].effect = e.sound;
    else standalone.set(e.paragraph, [...(standalone.get(e.paragraph) ?? []), e]);
  }
  if (!standalone.size) return out.map((s, id) => ({ ...s, id }));

  const result: EffectSegment[] = [];
  out.forEach((s, i) => {
    const next = out[i + 1];
    const lastOfParagraph = s.paragraph !== undefined && next?.paragraph !== s.paragraph;
    const list = lastOfParagraph ? standalone.get(s.paragraph!) : undefined;
    if (!list?.length) {
      result.push(s);
      return;
    }
    result.push({ ...s, breakAfter: "none" });
    list.forEach((e, j) => {
      result.push({
        id: 0,
        speaker: e.character,
        kind: "speech",
        text: "",
        effect: e.sound,
        paragraph: s.paragraph,
        breakAfter: j === list.length - 1 ? s.breakAfter : "none",
      });
    });
  });
  return result.map((s, id) => ({ ...s, id }));
}

/**
 * Cena íntima principal para o leitor/player (story_contents.main_scene resolvida). Parágrafos na numeração de
 * storyParagraphs (inclusive). Segundos na narração atual; null quando não há narração ou a marcação é de
 * outra narração. `estimated`: segundos estimados pela proporção do texto (narração gravada antes da marcação).
 */
export type ReaderMainScene = {
  startParagraph: number;
  endParagraph: number;
  startSeconds: number | null;
  endSeconds: number | null;
  estimated: boolean;
};

/**
 * Resolve a marcação gravada contra o texto atual (acha os parágrafos de novo pelo começo, se o texto foi
 * editado) e a narração atual (segundos só se forem desta narração). Marcação ausente/inválida: null.
 */
export function resolveMainScene(raw: unknown, paragraphs: string[], narrationPath: string | null | undefined): ReaderMainScene | null {
  if (!raw || typeof raw !== "object" || !paragraphs.length) return null;
  const m = raw as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);
  const startSaved = num(m.startParagraph);
  const endSaved = num(m.endParagraph);
  if (startSaved === null || endSaved === null) return null;
  const start = locateParagraph(paragraphs, typeof m.startAnchor === "string" ? m.startAnchor : "", startSaved);
  if (start < 0) return null;
  const endFound = locateParagraph(paragraphs, typeof m.endAnchor === "string" ? m.endAnchor : "", endSaved);
  const end = Math.max(start, endFound < 0 ? start + (endSaved - startSaved) : endFound);
  const sameNarration = Boolean(narrationPath) && m.narrationPath === narrationPath;
  const startSeconds = sameNarration ? num(m.startSeconds) : null;
  const endSeconds = sameNarration ? num(m.endSeconds) : null;
  const timed = startSeconds !== null && endSeconds !== null && endSeconds >= startSeconds;
  return {
    startParagraph: start,
    endParagraph: Math.min(paragraphs.length - 1, end),
    startSeconds: timed ? startSeconds : null,
    endSeconds: timed ? endSeconds : null,
    estimated: timed ? m.estimated === true : false,
  };
}
