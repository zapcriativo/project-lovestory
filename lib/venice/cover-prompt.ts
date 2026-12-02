// Direção de arte das capas do Entrelinhas (definida pela equipe de produto).
export const COVER_ART_DIRECTION = [
  "Vertical book cover illustration, portrait composition.",
  "Digital illustration with the look of an editorial painting: delicate, expressive brushwork, refined finish and subtle details.",
  "Characters with emotion and personality, in a suggestive, narrative scene that conveys intimacy and closeness — never a generic pose.",
  "Cinematic lighting with soft shadows, warm points of light and a cozy atmosphere.",
  "Palette dominated by deep warm tones: wine, plum, burnt rose, amber and lilac, adapted to the setting of the story.",
  "Enough contrast to read well at small thumbnail size.",
  "All characters are clearly adults. Tasteful and sensual, fully clothed or implied, no explicit nudity.",
  "No text, no letters, no title, no watermark.",
].join(" ");

export const COVER_NEGATIVE_PROMPT =
  "text, letters, typography, watermark, logo, explicit nudity, genitals, minors, childlike features, deformed hands, extra fingers, blurry, low contrast, photo, 3d render";

export function buildCoverPrompt(story: { title: string; brief: string; tags: string[] }) {
  return [
    COVER_ART_DIRECTION,
    `Story: "${story.title}".`,
    story.tags.length ? `Themes: ${story.tags.join(", ")}.` : "",
    `Scene: ${story.brief}`,
  ]
    .filter(Boolean)
    .join("\n");
}
