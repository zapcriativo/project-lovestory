// Prazer Guiado: ilustração de cada ato/passo. Estilo FIXO e próprio (não é o das histórias): desenho só de traços
// (arte de linha em tinta preta, sem cor nem preenchimento), duas figuras com rostos escondidos ou sem detalhe, móvel em
// traço simples, fundo branco. Sem genitália, sem detalhe anatômico, sem texto. 1:1.
// A pose vem de guided_acts.image_prompt (inglês, editável no admin) e passa por sanitizeIntimateField: o texto explícito
// das falas NUNCA entra aqui, e termos proibidos (atos explícitos, menores, coerção) saem do prompt.

import { sanitizeIntimateField } from "@/lib/venice/intimate-prompt";
import { furnitureLabel } from "@/lib/guided/options";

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
