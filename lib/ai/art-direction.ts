// Direção de arte das ilustrações (capa, cena, modo ouvir, avatares e íntimas). Regras puras, sem servidor.
//
// Decisão de produto (dez/2026): o estilo continua AQUARELA, mas as imagens não podem parecer "AI slop": nada de
// "digital painting / cinematic lighting" genérico, paleta fixa vinho/ameixa/âmbar e casal sempre centrado.
//  - o estilo é aquarela de verdade (lavagens translúcidas, papel texturizado, bordas soltas, pigmento que sangra);
//  - a PALETA é da história (derivada do lugar e do clima na bíblia, gravada em `stories.art_direction` e reaproveitável
//    nas partes de uma série); histórias antigas, sem paleta, caem na paleta antiga (LEGACY_PALETTE);
//  - a COMPOSIÇÃO varia entre as imagens da mesma história (sorteio determinístico por índice, nunca igual à anterior);
//  - imperfeição natural (pele com textura, sem aspecto plástico) no prompt e no negative prompt.
// As regras de segurança (adultos 21+, sem close genital, sem penetração em primeiro plano, sem fluidos) NÃO ficam aqui:
// ficam em intimate-prompt.ts e em SAFETY_RULES, e nada daqui as enfraquece.

import { sanitizeIntimateField } from "@/lib/venice/intimate-prompt";

/** Estilo: aquarela ilustrada, nunca fotográfica nem pintura digital lisa. */
export const WATERCOLOR_STYLE =
  "Hand-painted watercolor illustration on textured cold-press paper: translucent layered washes, soft wet-on-wet color bleeds, pigment pooling and blooming at the edges, loose uneven edges that dissolve into bare paper, visible brushstrokes and paper grain, fine ink linework only where it helps. Editorial and painterly, hand-made and slightly imperfect, never photographic.";

/** Imperfeição natural: contra o aspecto plástico/liso de "render". */
export const NATURAL_IMPERFECTION =
  "Natural imperfection: skin with real texture and uneven tone, no plastic, waxy or airbrushed smoothness, natural hands and individual, slightly asymmetrical faces, no render-like sheen, no studio gloss.";

/** Termos para o negative prompt (capa, cena e modo ouvir; as íntimas usam INTIMATE_NEGATIVE_PROMPT, que também os leva). */
export const NATURAL_NEGATIVE =
  "plastic skin, waxy skin, airbrushed, overly smooth, glossy render, cgi, 3d render, digital painting, oversaturated, generic stock illustration";

/** Paleta antiga (vinho/ameixa/âmbar): só para histórias já publicadas, que não têm paleta própria. */
export const LEGACY_PALETTE = "deep warm tones: wine, plum, burnt rose, amber and lilac";

const PALETTE_MAX = 320;

/**
 * Paleta / direção de arte da história: texto livre em inglês (cores com nome de pigmento + luz do lugar). Uma linha,
 * sem excesso e pelo mesmo sanitizador das imagens (nada de termo proibido vindo do admin ou da IA).
 */
export function cleanPalette(value: unknown, max = PALETTE_MAX): string {
  if (typeof value !== "string") return "";
  const text = sanitizeIntimateField(value.replace(/\s+/g, " ").trim()).replace(/[\s.;,]+$/, "");
  return text.length > max ? text.slice(0, max).replace(/\s+\S*$/, "") : text;
}

/** Frase da paleta no prompt: a da história; sem ela (história antiga), a paleta antiga. */
export function paletteSentence(palette?: string | null): string {
  const own = cleanPalette(palette ?? "");
  return own
    ? `Color palette of this story (use it consistently, it comes from the place and mood of the story): ${own}. Light follows the place and time of day, not a generic warm glow.`
    : `Palette of ${LEGACY_PALETTE}, adapted to the setting of the story.`;
}

/**
 * Enquadramentos das ilustrações de cena (capa não entra: tem retrato vertical próprio). A ordem é fixa; o índice sorteia.
 * Nenhum precisa de rosto frontal: personagem fora do centro, de costas e de perfil também valem.
 */
export const SCENE_COMPOSITIONS = [
  "close-up on faces and hands, shallow depth, the background reduced to soft washes",
  "medium shot from the waist up, characters off-center on a rule-of-thirds line",
  "wide establishing shot, the place dominates the frame and the characters are small in it",
  "low camera angle looking up at the characters, the ceiling or sky visible",
  "high angle looking down from above, the characters seen among the furniture or street",
  "over-the-shoulder view, one character large in the foreground, the other further away",
  "characters in profile or from behind, off-center, generous empty space on one side",
  "detail of an object from the scene in the foreground, the characters softly painted behind it",
] as const;

/**
 * Enquadramentos das íntimas: sempre o casal inteiro em quadro, sem close de corpo nem de genitais. Variam câmera e
 * ângulo, nunca a regra.
 */
export const INTIMATE_COMPOSITIONS = [
  "medium shot, the couple off-center, camera slightly above, the whole couple in frame",
  "wide shot from a low angle at the foot of the bed, the whole couple in frame",
  "side view in profile, the couple filling the frame, the whole couple in view",
  "high angle looking gently down, the whole couple in frame with the room around them",
] as const;

/**
 * Enquadramento da imagem de número `index` (0, 1, 2…) da história, sorteado de forma determinística (passo 3 pela
 * lista: só repete depois de uma volta inteira e NUNCA igual ao da imagem anterior). `seed` desloca o começo (ex.: o
 * mesmo índice em histórias diferentes não precisa coincidir).
 */
export function compositionFor(index: number, kind: "scene" | "intimate" = "scene", seed = 0): string {
  const list = kind === "intimate" ? INTIMATE_COMPOSITIONS : SCENE_COMPOSITIONS;
  const i = Math.max(0, Math.floor(Number(index) || 0));
  const s = Math.max(0, Math.floor(Number(seed) || 0));
  return list[(i * 3 + s) % list.length];
}

/** Frase do enquadramento no prompt (ou vazia, sem enquadramento). */
export function compositionSentence(shot?: string | null): string {
  const text = (shot ?? "").replace(/\s+/g, " ").trim();
  return text ? `Composition and camera for this image: ${text}. Do not default to a centered, symmetrical couple.` : "";
}

/** Direção de arte curta para o prompt dos avatares (mesma linguagem das cenas e das íntimas, fundo liso). */
export const PORTRAIT_STYLE = `${WATERCOLOR_STYLE} ${NATURAL_IMPERFECTION}`;
