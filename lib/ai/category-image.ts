// Capa das CATEGORIAS gerada com IA (admin): mesmo modelo e estilo das capas de história (Seedream 3:4, 1K, GOUACHE_STYLE,
// sem texto escrito, sem nudez), com a reserva do Qwen em lib/ai/scene-image.ts. Puro (sem rede): prompt, custo e lotes.
// O prompt é em inglês, deriva do nome + descrição (+ briefing) da categoria e NUNCA leva texto explícito: o texto do admin
// passa por `safeCategoryText` (tira termos explícitos pt/en e o que `sanitizeIntimateScene` proíbe) e vira só "inspiração".
import { DEFAULT_COVER_IMAGE_MODEL } from "@/lib/ai/models";
import { imageCostUsd } from "@/lib/ai/estimate";
import { GOUACHE_STYLE, NATURAL_IMPERFECTION, NATURAL_NEGATIVE, SCENE_LIGHT } from "@/lib/ai/art-direction";
import { sanitizeIntimateScene } from "@/lib/venice/intimate-prompt";

/** No máximo quantas capas uma chamada de `generateCategoryImages` gera (em sequência; o Front chama de novo para o resto). */
export const CATEGORY_IMAGES_PER_CALL = 12;

/** Paleta do site (vinho, ameixa e âmbar sobre fundo escuro), sem sobrepor a cor que o tema pedir. */
export const CATEGORY_PALETTE = "Palette: deep wine, plum and warm amber with soft candle-gold highlights on dark, velvety shadows, coherent across the whole set.";

/** Termos explícitos (pt-BR e inglês) que nunca vão ao prompt de imagem, mesmo que o admin os escreva na descrição. */
const EXPLICIT_TERMS = new RegExp(
  `\\b(${[
    "sexo", "sexual\\w*", "oral", "anal", "penetra\\w+", "gozo", "gozar", "orgasm\\w*", "pau", "p[êe]nis", "pinto", "rola", "buceta", "xoxota", "vagina",
    "clit[óo]ris", "seios?", "peitos?", "bunda", "cu", "transa\\w*", "foder", "fod\\w+", "put[ao]s?", "porn\\w*", "nu[as]?", "nudez", "pelad[oa]s?",
    "sex", "sexual", "nude", "naked", "nudity", "cock", "dick", "pussy", "cum", "fuck\\w*", "blowjob", "boobs?", "tits?", "ass", "porn\\w*", "erotic\\w*", "er[óo]tic\\w*",
    // violência, coerção e dor (pt-BR; o equivalente em inglês já sai por sanitizeIntimateScene)
    "chor\\w+", "for[çc]ad[oa]s?", "estupr\\w+", "amarrad[oa]s?", "dor", "menor(es)?", "crian[çc]\\w*", "novinh[oa]s?",
  ].join("|")})\\b`,
  "gi",
);

/** Texto do admin (nome, descrição, briefing) pronto para entrar no prompt: sem explícitos nem o que as regras de imagem proíbem. */
export function safeCategoryText(value: string | null | undefined, max: number): string {
  const text = sanitizeIntimateScene(String(value ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").replace(EXPLICIT_TERMS, " "))
    .replace(/([,;]\s*){2,}/g, ", ")
    .replace(/\s+([,.;])/g, "$1")
    .replace(/\s{2,}/g, " ")
    .replace(/^[\s,.;]+|[\s,;]+$/g, "")
    .trim();
  return text.length > max ? `${text.slice(0, max).replace(/\s+\S*$/, "").trim()}…` : text;
}

/** Composições simbólicas (sem pessoas identificáveis); a escolha é determinística pelo slug, então a mesma categoria repete. */
const MOTIFS = [
  "a close still life of one symbolic object on a table, soft light across it",
  "an empty room at dusk with a single lamp and light falling through a window",
  "a lone silhouette seen far away from behind, small in a large atmospheric landscape",
  "rumpled linen, a window and long shadows, no person in frame",
  "a rain-streaked window at night with warm city lights blurred beyond it",
  "a pair of hands partly in frame holding a simple object, faces out of frame",
  "an open door with warm light spilling into a dark corridor",
  "an abstract composition of draped fabric, candle glow and reflections",
] as const;

function hash(text: string) {
  let h = 5381;
  for (let i = 0; i < text.length; i++) h = (h * 33 + text.charCodeAt(i)) >>> 0;
  return h;
}

export function categoryMotif(seed: string): string {
  return MOTIFS[hash(seed) % MOTIFS.length];
}

export type CategoryImageInput = { slug: string; name: string; description?: string | null; brief_theme?: string | null };

/**
 * Prompt da capa da categoria (inglês). Formato 3:4 + GOUACHE_STYLE logo depois; um motivo visual/atmosférico, sem
 * personagens identificáveis nem pessoas reais; sem texto escrito; sem nudez explícita (mesmas regras das capas).
 */
export function buildCategoryImagePrompt(c: CategoryImageInput): string {
  const name = safeCategoryText(c.name, 60);
  const description = safeCategoryText(c.description, 400);
  const theme = safeCategoryText(c.brief_theme, 200);
  return [
    "Vertical cover illustration for a thematic collection, portrait composition.",
    GOUACHE_STYLE,
    `Visual motif: ${categoryMotif(c.slug || c.name)}. Interpret the theme below as ONE symbolic, atmospheric image (an object, a place, a light, a texture or a distant silhouette) with a clear focal point and a memorable composition that conveys desire, mood and intimacy.`,
    name ? `Theme (inspiration only, in Portuguese; never write it in the image): ${name}.` : "",
    description ? `Mood notes: ${description}` : "",
    theme ? `Extra direction: ${theme}` : "",
    "No identifiable people and no real persons: if a figure appears it is an anonymous adult silhouette seen from behind or partly in frame, faceless.",
    SCENE_LIGHT,
    CATEGORY_PALETTE,
    NATURAL_IMPERFECTION,
    "Enough contrast to read well at small thumbnail size.",
    "Tasteful and sensual, fully clothed or implied, no explicit nudity.",
    "No text anywhere in the image: no letters, no words, no title, no signs with writing, no watermark, no logo, no signature.",
  ]
    .filter(Boolean)
    .join(" ");
}

/** Negativo da capa de categoria: o das capas de história (texto, nudez, menores, plástico, cartoon...) + pessoas com rosto. */
export const CATEGORY_IMAGE_NEGATIVE = `text, letters, words, writing, title, typography, caption, signature, watermark, logo, explicit nudity, genitals, minors, childlike features, deformed hands, extra fingers, blurry, low contrast, photo, recognizable face, celebrity, real person, ${NATURAL_NEGATIVE}`;

/** US$ de uma capa de categoria: 1 imagem no modelo de capa (a reserva Qwen só custa quando o Seedream falha: ver `estimateCategoryImages`). */
export function categoryImageCostUsd(model: string = DEFAULT_COVER_IMAGE_MODEL): number {
  return imageCostUsd(model, 1);
}

/** Parte `ids` em lotes de no máximo CATEGORY_IMAGES_PER_CALL (um `generateCategoryImages` por lote). */
export function categoryBatches<T>(ids: readonly T[], size: number = CATEGORY_IMAGES_PER_CALL): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}
