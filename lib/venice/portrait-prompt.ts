import { COVER_ART_DIRECTION } from "@/lib/venice/cover-prompt";

// Retrato de perfil (círculo 1:1) das personagens. Mesma direção de arte das capas,
// mas em busto, sem cenas sugestivas: só adultos, vestidos, sem nudez.

export type PortraitSubject = {
  name: string;
  /** Aparência em inglês (campo `visual`). */
  visual: string;
  age?: number | null;
};

export type PortraitInput =
  | ({ kind: "individual" } & PortraitSubject)
  | { kind: "couple"; name: string; members: PortraitSubject[] };

// Reaproveita a paleta e o acabamento das capas; troca o enquadramento vertical de capa por busto 1:1.
const ART_STYLE = COVER_ART_DIRECTION.replace("Vertical book cover illustration, portrait composition.", "")
  .replace("in a suggestive, narrative scene that conveys intimacy and closeness — never a generic pose.", "in a natural, expressive pose.")
  .trim();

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
    "Simple dark plum or wine background with soft rim light, shallow depth. Fully clothed, no nudity, tasteful. Only adults.",
    subject,
  ].join("\n");
}
