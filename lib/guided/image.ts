// Prazer Guiado: ilustração de cada ato/passo. Estilo FIXO e próprio (não é o das histórias): desenho só de traços
// (arte de linha, sem preenchimento nem sombreado), duas figuras com rostos escondidos ou sem detalhe, móvel em traço
// simples, sem genitália, sem detalhe anatômico, sem texto. 1:1.
// CORES (dez/2026): o resultado final tem fundo roxo quase preto (GUIDED_BG_HEX, o --color-night do site) e traços rosa
// bem claro (GUIDED_LINE_HEX). O modelo de imagem NÃO acerta cor exata, então o prompt continua pedindo tinta PRETA sobre
// fundo BRANCO (o que ele faz de forma consistente) e o servidor converte por pós-processamento determinístico
// (lib/guided/image-palette.ts, que usa guidedPaletteFromLuma daqui): a luminância vira um degradê entre as duas cores.
// A pose vem de guided_acts.image_prompt (inglês, editável no admin) e passa por sanitizeIntimateField: o texto explícito
// das falas NUNCA entra aqui, e termos proibidos (atos explícitos, menores, coerção) saem do prompt.

import { sanitizeIntimateField } from "@/lib/venice/intimate-prompt";
import { furnitureLabel } from "@/lib/guided/options";

/** Cor final do fundo das ilustrações: igual ao `--color-night` do site (app/globals.css). ÚNICO lugar das cores. */
export const GUIDED_BG_HEX = "#1a0f16";
/** Cor final dos traços: rosa bem claro, quase branco (combina com `--color-rose`/`--color-cream`). */
export const GUIDED_LINE_HEX = "#fbe6ee";

export type Rgb = readonly [number, number, number];
export function hexToRgb(hex: string): Rgb {
  const n = Number.parseInt(hex.replace("#", ""), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** Mediana da luminância a partir da qual a imagem é considerada de fundo claro (a gerada pelo modelo: preto sobre branco). */
const LIGHT_MEDIAN = 128;
/** Folga (fração da faixa) onde ruído do fundo ainda vira cor de fundo exata; e onde o traço já vira cor de traço cheia. */
const DEAD_ZONE = 0.04;
const MIN_RANGE = 48;

/**
 * Mapeia a luminância (1 byte por pixel, 0 = preto, 255 = branco) da arte preta sobre branco para as duas cores do
 * Prazer Guiado. Branco de referência = mediana (o fundo é a maior parte da imagem; a arte é só traço); preto de
 * referência = 0,5% mais escuro. Entre os dois, mistura linear (mantém o antialiasing suave). Imagem que JÁ tem fundo
 * escuro (mediana < 128) não é tocada: `converted: false` (é o que torna a conversão idempotente).
 */
export function guidedPaletteFromLuma(luma: Uint8Array): { converted: boolean; rgb: Uint8Array } {
  const n = luma.length;
  const hist = new Uint32Array(256);
  for (let i = 0; i < n; i++) hist[luma[i]]++;
  const percentile = (p: number) => {
    const target = Math.max(1, Math.ceil(n * p));
    let acc = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (acc >= target) return v;
    }
    return 255;
  };
  const median = n ? percentile(0.5) : 0;
  if (!n || median < LIGHT_MEDIAN) return { converted: false, rgb: new Uint8Array(0) };
  const white = median;
  const black = Math.min(percentile(0.005), white - MIN_RANGE);
  const span = white - black;
  const [br, bg, bb] = hexToRgb(GUIDED_BG_HEX);
  const [lr, lg, lb] = hexToRgb(GUIDED_LINE_HEX);
  // Tabela de 256 entradas: cada luminância vira uma cor.
  const lut = new Uint8Array(256 * 3);
  for (let v = 0; v < 256; v++) {
    const raw = (white - v) / span;
    const t = Math.min(1, Math.max(0, (raw - DEAD_ZONE) / (1 - 2 * DEAD_ZONE)));
    lut[v * 3] = Math.round(br + (lr - br) * t);
    lut[v * 3 + 1] = Math.round(bg + (lg - bg) * t);
    lut[v * 3 + 2] = Math.round(bb + (lb - bb) * t);
  }
  const rgb = new Uint8Array(n * 3);
  for (let i = 0; i < n; i++) {
    const v = luma[i] * 3;
    rgb[i * 3] = lut[v];
    rgb[i * 3 + 1] = lut[v + 1];
    rgb[i * 3 + 2] = lut[v + 2];
  }
  return { converted: true, rgb };
}

export const GUIDED_ACT_STYLE = [
  "Minimalist black ink line art on a pure white background, like an elegant hand-drawn instruction illustration: confident continuous contour lines of varying thickness, no color, no fill, no shading.",
  "Exactly two adult figures drawn only with simple flowing outlines: the woman has long hair, the man has short hair; their faces are hidden, turned away, pressed together or left blank, with no facial detail.",
  "Bodies are graceful simplified outlines with no anatomical detail: no genitals, no nipples, no body hair.",
  "Any furniture is drawn with a few simple matching ink lines.",
  "Plain pure white background, generous empty margin, centered composition, the whole pose fully visible in frame.",
  "No text, no letters, no numbers, no labels, no arrows, no logo, no watermark.",
].join(" ");

export const GUIDED_ACT_NEGATIVE = [
  "genitals, penis, vagina, nipples, explicit nudity, close-up, bodily fluids",
  "detailed face, facial features, eyes, mouth, realistic skin, photo, photorealistic, 3d render, painting, color, colored fill, flat color shapes, pencil shading, hatching, crosshatching, gradient background, shadows, scenery, room interior",
  "child, minor, teen, childlike body, small body, school uniform",
  "violence, restraints, ropes, handcuffs, choking, pain",
  "text, letters, words, numbers, caption, label, arrow, logo, watermark, signature, extra limbs, extra fingers, distorted anatomy, more than two people",
].join(", ");

/** Limite da pose no prompt (o resto do prompt é o estilo fixo). */
export const GUIDED_POSE_MAX = 600;

/** Prompt da ilustração: estilo fixo + pose sanitizada (+ móvel, se a pose não diz). */
export function guidedActImagePrompt(act: { name: string; image_prompt: string; furniture?: readonly string[] }): string {
  const clean = sanitizeIntimateField(act.image_prompt.replace(/\s+/g, " ").trim());
  const pose = clean.length > GUIDED_POSE_MAX ? clean.slice(0, GUIDED_POSE_MAX).replace(/\s+\S*$/, "") : clean;
  const furniture = (act.furniture ?? []).filter(Boolean);
  const mentionsFurniture = /\b(bed|sofa|couch|chair|table|floor|rug|shower|wall)\b/i.test(pose);
  const place = !mentionsFurniture && furniture.length ? `Furniture: ${furniture.map(FURNITURE_EN).join(" or ")}.` : "";
  return [
    GUIDED_ACT_STYLE,
    `Pose of the couple (consenting adults, both clearly adult bodies, affectionate and relaxed): ${pose || "a woman and a man embracing tenderly"}.`,
    place,
    "Square 1:1.",
  ]
    .filter(Boolean)
    .join(" ");
}

const FURNITURE_NAMES: Record<string, string> = { cama: "a bed", sofa: "a sofa", cadeira: "a chair", mesa: "a table", chao: "a rug on the floor", chuveiro: "a shower" };
function FURNITURE_EN(id: string) {
  return FURNITURE_NAMES[id] ?? furnitureLabel(id);
}
