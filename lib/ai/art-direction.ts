// Direção de arte das ilustrações (capa, cena, modo ouvir, avatares e íntimas). Regras puras, sem servidor.
//
// Decisão de produto (dez/2026): UM ilustrador para tudo, em GOUACHE EDITORIAL (`GOUACHE_STYLE`, lib/ai/style-terms.ts):
// pigmento fosco e opaco, lavagens opacas em camadas, pincel seco visível, grão de papel, bordas suaves no cabelo e nítidas em
// olhos e lábios, luz quente com sombras frias refletidas, cabeça quase realista de adultos. É o MESMO bloco, na mesma posição
// do prompt (logo depois da linha de formato), em capa, avatares, cena, modo ouvir, íntimas, "Editar imagem" e "Refazer
// imagens". Não é foto, nem desenho animado/livro infantil, nem aquarela transparente, nem digital liso. Pontos mantidos:
//  - a PALETA-BASE da história (derivada do lugar e do clima na bíblia, gravada em `stories.art_direction` e
//    reaproveitável nas partes de uma série); histórias antigas, sem paleta, caem na paleta antiga (LEGACY_PALETTE);
//  - o AJUSTE DE COR E LUZ POR CENA (`mood_light`): cada imagem recebe a hora, a luz e a cor dominante do seu momento,
//    que valem mais que a paleta-base naquele quadro (noite de chuva = azuis frios e âmbar pontual; fim de tarde =
//    dourados). Sem `mood_light` (histórias antigas), vale a paleta da história. Paleta e luz mudam as CORES dentro do
//    gouache, nunca o estilo;
//  - a COMPOSIÇÃO varia entre as imagens da mesma história (sorteio determinístico por índice, nunca igual à anterior;
//    as íntimas têm 10 ângulos de câmera, sem nenhum focado ou cortado em genitais);
//  - rostos de adultos reais, nada caricatos: olhar de desejo nas cenas comuns e prazer natural e sutil nas íntimas;
//  - imperfeição natural (pele com textura, sem aspecto plástico) no prompt e no negative prompt.
// As regras de segurança (adultos 21+, sem close genital, sem penetração em primeiro plano, sem fluidos) NÃO ficam aqui:
// ficam em intimate-prompt.ts e em SAFETY_RULES, e nada daqui as enfraquece.

import { sanitizeIntimateField, sanitizeIntimateScene } from "@/lib/venice/intimate-prompt";
import { ADULT_FACES, CARTOON_NEGATIVE, DESIRE_GAZE, GOUACHE_STYLE } from "@/lib/ai/style-terms";

export { GOUACHE_STYLE, DESIRE_GAZE };

/** Luz padrão das cenas (a cor e a hora vêm da paleta e do `mood_light`). */
export const SCENE_LIGHT = "Soft directional light with gentle shadows.";

/** Imperfeição natural: contra o aspecto plástico/liso de "render". */
export const NATURAL_IMPERFECTION = `Natural imperfection: skin with real texture and uneven tone, no plastic, waxy or airbrushed smoothness, ${ADULT_FACES}, no render-like sheen, no studio gloss.`;

/** Termos para o negative prompt (capa, avatares, cena e modo ouvir; as íntimas usam INTIMATE_NEGATIVE_PROMPT, que também barra o aspecto de desenho animado). */
export const NATURAL_NEGATIVE = `plastic skin, waxy skin, airbrushed, overly smooth, glossy render, cgi, 3d render, oversaturated, generic stock illustration, watercolor, ${CARTOON_NEGATIVE}`;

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

const MOOD_MAX = 120;

/**
 * Cor e luz DAQUELE momento (`mood_light`): inglês curto (hora do dia, luz e cor dominante), uma linha, até ~120
 * caracteres, pelo mesmo sanitizador do texto de cena (nada de termo proibido vindo da IA).
 */
export function cleanMoodLight(value: unknown, max = MOOD_MAX): string {
  if (typeof value !== "string") return "";
  const text = sanitizeIntimateScene(value.replace(/\s+/g, " ").trim()).replace(/[\s.;,]+$/, "");
  return text.length > max ? text.slice(0, max).replace(/\s+\S*$/, "") : text;
}

/** O estilo gouache traz uma paleta quente-neutra padrão; a da história e a luz da cena a substituem, sem trocar a técnica. */
const PALETTE_WITHIN_STYLE = "These colors and this light replace the default warm-neutral palette of the style; the matte gouache technique stays.";

/**
 * Cor e luz no prompt. A paleta da história é a BASE; o `mood_light` do momento a ajusta nesta imagem e vale mais que
 * ela. Sem `mood_light` (histórias antigas): só a paleta da história. Sem paleta: a paleta antiga (e, com `mood_light`,
 * ele a ajusta do mesmo jeito).
 */
export function paletteSentence(palette?: string | null, moodLight?: string | null): string {
  const base = cleanPalette(palette ?? "");
  const mood = cleanMoodLight(moodLight ?? "");
  if (mood) {
    return `${base ? `Base palette of the story: ${base}` : `Base palette of the story: ${LEGACY_PALETTE}, adapted to the setting`}; for this exact moment shift the colors and light to: ${mood}. The light of this moment wins over the base palette. ${PALETTE_WITHIN_STYLE}`;
  }
  return base
    ? `Color palette of this story (use it consistently, it comes from the place and mood of the story): ${base}. Light follows the place and time of day, not a generic warm glow. ${PALETTE_WITHIN_STYLE}`
    : `Palette of ${LEGACY_PALETTE}, adapted to the setting of the story. Warm points of light. ${PALETTE_WITHIN_STYLE}`;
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
 * Enquadramentos das íntimas (10, a ordem é fixa e o índice sorteia): câmera e ângulo realmente diferentes (por trás de um
 * dos dois, plongée, contra-plongée, perfil, rostos e ombros, plano aberto do quarto, diagonal, pés da cama, reflexo).
 * Regras que ficam em TODOS: o casal permanece legível e nenhum enquadramento foca ou corta em genitais (nada de
 * close/macro dos corpos; o `close` dos rostos é só de rostos e ombros). O texto passa pelo sanitizador do prompt
 * íntimo (shotSentence), então não usa termos que ele corta ("close-up"). 10 e o passo 3 do sorteio são coprimos: o
 * mesmo enquadramento só volta depois de uma volta inteira, nunca em duas imagens seguidas.
 */
export const INTIMATE_COMPOSITIONS = [
  "over-the-shoulder view from behind her, her shoulder and hair in the foreground, his face and the couple readable beyond",
  "over-the-shoulder view from behind him, his back and shoulder in the foreground, her face turned toward the camera",
  "high angle looking down from above the bed (plongée), the couple among the sheets, both faces visible",
  "low angle from the side of the bed looking up at the couple (contre-plongée), lamp light and ceiling above them",
  "side view in profile, the two faces in profile facing each other, the couple filling the frame",
  "tight framing on both faces and shoulders, foreheads close, eyes and lips in focus, the rest softly out of frame",
  "wide shot of the whole bedroom, the couple smaller in the frame among the furniture, window and lamps visible",
  "diagonal composition, the couple laid along a strong diagonal across the frame, camera slightly tilted, part of the room visible",
  "view from the foot of the bed, the couple along the bed, rumpled sheets in the foreground, faces and shoulders as the focal point",
  "the couple seen as a soft reflection in a mirror or a rain-streaked window, the room around them",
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
  return text ? `Composition and camera for this image: ${text}. Follow this camera angle; do not default to a centered, front-on, symmetrical framing.` : "";
}

/**
 * Direção de arte curta para o prompt dos avatares (o MESMO bloco gouache das cenas e das íntimas, fundo liso). Os avatares
 * alimentam as imagens íntimas por edição: o rosto precisa ser o de um adulto real, sensual e nada caricato.
 */
export const PORTRAIT_STYLE = `${GOUACHE_STYLE} ${NATURAL_IMPERFECTION} ${DESIRE_GAZE} Realistic, clearly adult facial structure with a mature, sensual presence.`;
