import { CINEMATIC_LIGHT, DRAWN_STYLE, NATURAL_IMPERFECTION, NATURAL_NEGATIVE, paletteSentence } from "@/lib/ai/art-direction";

// Direção de arte das capas do Entrelinhas (definida pela equipe de produto): ilustração digital pintada (lib/ai/art-direction.ts),
// com a paleta-base da história (sem paleta, a antiga, de vinho/ameixa/âmbar, para histórias já publicadas).
/** Direção de arte da capa com a paleta da história (opcional). */
export function coverArtDirection(palette?: string | null): string {
  return [
    "Vertical book cover illustration, portrait composition.",
    DRAWN_STYLE,
    "Characters with emotion and personality, in a suggestive, narrative scene that conveys intimacy and closeness — never a generic pose; vary the framing, characters may be off-center, in profile or from behind.",
    CINEMATIC_LIGHT,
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

export function buildCoverPrompt(story: { title: string; brief: string; tags: string[]; palette?: string | null }) {
  return [
    coverArtDirection(story.palette),
    `Story: "${story.title}".`,
    story.tags.length ? `Themes: ${story.tags.join(", ")}.` : "",
    `Scene: ${story.brief}`,
  ]
    .filter(Boolean)
    .join("\n");
}
