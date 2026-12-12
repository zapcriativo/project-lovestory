import { PORTRAIT_STYLE } from "@/lib/ai/art-direction";
import { eraImageClause } from "@/lib/eras";
import { APPEARANCE_FIDELITY } from "@/lib/ai/ethnicity";

// Retrato de perfil (círculo 1:1) das personagens. Mesma direção de arte das capas,
// mas em busto, sem cenas sugestivas: só adultos, vestidos, sem nudez.

export type PortraitSubject = {
  name: string;
  /** Aparência em inglês (campo `visual`). */
  visual: string;
  age?: number | null;
};

/** Época da história (lib/eras.ts): só para personagens criadas numa história de época (vestuário e retrato coerentes com ela). */
type PortraitEra = { era?: string | null };

export type PortraitInput =
  | ({ kind: "individual" } & PortraitSubject & PortraitEra)
  | ({ kind: "couple"; name: string; members: PortraitSubject[] } & PortraitEra);

// Mesma linguagem das cenas e das íntimas (o bloco único de gouache, pele com textura natural), em busto 1:1 sobre fundo
// liso. A paleta do avatar é fixa: o avatar é da PERSONAGEM, que aparece em várias histórias, e é base das imagens
// íntimas, então não muda com a paleta nem com a luz de cada cena.
const ART_STYLE = [
  PORTRAIT_STYLE,
  "Characters with emotion and personality, in a natural, expressive pose.",
  "Soft directional light with gentle shadows and a cozy atmosphere. Palette of deep warm tones: wine, plum, burnt rose, amber and lilac.",
  "Enough contrast to read well at small thumbnail size.",
  "All characters are clearly adults. Tasteful and sensual, fully clothed or implied, no explicit nudity.",
  "No text, no letters, no title, no watermark.",
].join(" ");

function describe(s: PortraitSubject) {
  const age = s.age ? `${s.age}-year-old adult, ` : "adult, ";
  return `${age}${s.visual.trim()}`;
}

export function buildPortraitPrompt(input: PortraitInput): string {
  const framing =
    input.kind === "couple"
      ? "Square 1:1 profile portrait of two adults together, bust-up, heads close and both faces clearly visible, centered composition that reads well inside a circular crop."
      : "Square 1:1 profile portrait, head and shoulders bust, face centered and clearly visible, composition that reads well inside a circular crop.";
  const subject =
    input.kind === "couple"
      ? `The couple "${input.name}": ${input.members.map((m, i) => `Person ${i + 1} — ${m.name}: ${describe(m)}`).join(". ")}.`
      : `Character "${input.name}": ${describe(input)}.`;
  return [
    framing,
    ART_STYLE,
    "Simple dark plum or wine matte painted background with soft rim light, shallow depth. Fully clothed, no nudity, tasteful. Only adults.",
    eraImageClause(input.era),
    APPEARANCE_FIDELITY,
    subject,
  ].join("\n");
}
