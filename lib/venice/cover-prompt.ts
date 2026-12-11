import { eraImageClause, isPeriodEra } from "@/lib/eras";
import { DESIRE_GAZE, GOUACHE_STYLE, NATURAL_IMPERFECTION, NATURAL_NEGATIVE, SCENE_LIGHT, paletteSentence } from "@/lib/ai/art-direction";
import { PLEASURE_EXPRESSION } from "@/lib/ai/style-terms";
import { normalizeCoverStyle, type CoverStyle } from "@/lib/ai/cover-style";
import { sanitizeIntimateScene } from "@/lib/venice/intimate-prompt";

// Direção de arte das capas do Entrelinhas (definida pela equipe de produto): o MESMO gouache editorial das cenas (GOUACHE_STYLE,
// lib/ai/art-direction.ts), logo depois da linha de formato, com a paleta-base da história (sem paleta, a antiga, de vinho/ameixa/âmbar, para histórias já publicadas).
/** Direção de arte da capa com a paleta da história (opcional). */
export function coverArtDirection(palette?: string | null): string {
  return [
    "Vertical book cover illustration, portrait composition.",
    GOUACHE_STYLE,
    "Compose the cover from the specific concept below (a symbolic object, a place, a detail, a silhouette or a moment of the story), with a clear focal point and an unusual, memorable composition that conveys desire and atmosphere. Do NOT default to a couple embracing or kissing face to face: that pose only appears if the concept explicitly asks for it. If characters appear, give them emotion and personality, off-center, in profile, from behind or partly in frame.",
    DESIRE_GAZE,
    SCENE_LIGHT,
    paletteSentence(palette),
    NATURAL_IMPERFECTION,
    "Enough contrast to read well at small thumbnail size.",
    "All characters are clearly adults. Tasteful and sensual, fully clothed or implied, no explicit nudity.",
    "No text anywhere in the image: no letters, no words, no title, no signs with writing, no watermark, no logo, no signature.",
  ].join(" ");
}

/** Direção de arte da capa sem paleta própria (paleta antiga). */
export const COVER_ART_DIRECTION = coverArtDirection();

export const COVER_NEGATIVE_PROMPT = `text, letters, words, writing, title, typography, caption, signature, watermark, logo, explicit nudity, genitals, minors, childlike features, deformed hands, extra fingers, blurry, low contrast, photo, ${NATURAL_NEGATIVE}`;

/**
 * Direção de arte da capa SENSUAL (decisão do PO, dez/2026): sugestiva e elegante, NUNCA explícita. Só descreve roupa, pose,
 * toque, olhar e luz (nenhuma palavra explícita vai ao prompt; o que não pode aparecer fica no negativo, porque modelos de
 * imagem não entendem negação). `restrained` (intensidade leve escolhida de propósito): mais contida (camisa fechada ou
 * entreaberta, ombros). `people` 3 = ménage (duas ou três pessoas sugeridas, sem ato). `period`: figurino de época.
 */
export function coverSensualDirection(palette?: string | null, o: { restrained?: boolean; people?: number; period?: boolean } = {}): string {
  const group = o.people === 3 ? "Two or three adults" : "A couple of adults";
  const clothing = o.restrained
    ? "Restrained and elegant: shirts closed or only half unbuttoned, bare shoulders and collarbones, a slipping strap or a loosened collar, nothing more than a hint."
    : "Semi-undressed in a suggestive, elegant way: a white shirt worn open over a bare male chest, a woman in an unbuttoned white shirt or a dress slipping off one shoulder, delicate lingerie, a sheet draped across the hips; bare shoulders, back, collarbones, arms and legs, with the rest covered by fabric, hands, hair, shadow, pose and camera angle.";
  const period = o.period ? "Period-true semi-undress: a loose linen shirt open at the chest, a loosened corset or lacing, a chemise or petticoat; nothing modern anywhere." : "";
  return [
    "Vertical book cover illustration, 3:4 portrait composition, with a calm open area (wall, curtain, sky or sea) in the upper third where a title can later be placed.",
    GOUACHE_STYLE,
    `Sensual romance cover. ${group}, all clearly adults over 21, in close intimate proximity: touching, leaning into each other, one seated and one standing near, foreheads or shoulders almost touching, hands on skin, lingering gazes. Sensual and suggestive, never explicit.`,
    clothing,
    period,
    "Skin with real warm texture and soft highlights, natural hair, believable fabric folds.",
    DESIRE_GAZE,
    PLEASURE_EXPRESSION,
    "Natural, anatomically correct adult bodies, correct hands with five fingers, no merged or extra limbs.",
    "Warm light of the story's own setting (window light, lamp, sunset) with cool reflected shadows, curtains, sheets or architecture of the place in the frame.",
    paletteSentence(palette),
    NATURAL_IMPERFECTION,
    "Enough contrast to read well at small thumbnail size.",
    "No text anywhere in the image: no letters, no words, no title, no signs with writing, no watermark, no logo, no signature.",
  ]
    .filter(Boolean)
    .join(" ");
}

/** Negativo da capa sensual: o da capa de sempre + o que a mantém sugestiva (sem nudez explícita, sem ato, sem menores). */
export const COVER_SENSUAL_NEGATIVE_PROMPT = `${COVER_NEGATIVE_PROMPT}, frontal nudity, fully nude, nipples, bare breasts, genitals, explicit sex act, sexual intercourse, penetration, fluids, bodily fluids, children, child, minors, teenager, childlike, extra limbs, fused limbs, extra arms, extra legs, missing fingers, malformed hands, text, watermark`;

/** Negativo da capa conforme o estilo (o mesmo vale para a reserva Qwen). */
export function coverNegativePrompt(style?: CoverStyle | string | null): string {
  return normalizeCoverStyle(style) === "sensual" ? COVER_SENSUAL_NEGATIVE_PROMPT : COVER_NEGATIVE_PROMPT;
}

export function buildCoverPrompt(story: {
  title: string;
  brief: string;
  tags: string[];
  palette?: string | null;
  era?: string | null;
  /** "sensual" ou "romantic" (padrão: a capa de sempre). */
  style?: CoverStyle | string | null;
  /** Intensidade da história: na leve, a capa sensual (só se o admin escolheu) é mais contida. */
  intensity?: string | null;
  /** Ménage: duas ou três pessoas sugeridas na capa sensual. */
  menage?: boolean;
}) {
  const sensual = normalizeCoverStyle(story.style) === "sensual";
  // O texto cru (título, briefing) nunca leva termo explícito ao prompt de imagem.
  const title = sanitizeIntimateScene(story.title);
  const brief = sanitizeIntimateScene(story.brief);
  return [
    sensual
      ? coverSensualDirection(story.palette, { restrained: story.intensity === "leve", people: story.menage ? 3 : 2, period: isPeriodEra(story.era) })
      : coverArtDirection(story.palette),
    `Story: "${title}".`,
    story.tags.length ? `Themes: ${story.tags.join(", ")}.` : "",
    eraImageClause(story.era),
    `Cover concept: ${brief}`,
  ]
    .filter(Boolean)
    .join("\n");
}
