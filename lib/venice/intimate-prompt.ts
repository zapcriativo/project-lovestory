// Imagem íntima do casal (todas as intensidades; 2 na intensa): uma ilustração erótica e artística
// no ponto do texto onde começa a cena de sexo. Só para quem tem acesso completo (story_assets + Storage
// com can_read_full), nunca em capa, card, OG ou amostra. Capa, cena e avatares seguem com safe_mode e
// sem nudez explícita (cover-prompt.ts); só esta imagem tem o estilo e as regras abaixo.
//
// O que é permitido (decisão de produto, dez/2026): nudez total, inclusive genitais visíveis no desenho,
// e poses eróticas do casal (carícias, corpos entrelaçados, preliminares) — como uma ilustração erótica de
// livro de arte, não pornografia fotográfica.
//
// Regras inegociáveis, que nenhum texto vindo da IA pode mudar (ficam no prompt e no negative prompt):
// - só adultos, com traços e corpos claramente adultos (idade no prompt, mínimo 21) — nada que lembre
//   menores, escola ou uniforme;
// - cena consensual e afetuosa: nada de violência, amarras forçadas, coerção, inconsciência;
// - foco artístico: sem close-up genital/pornográfico, sem penetração em primeiro plano, sem fluidos;
// - nada de pessoas reais ou famosas.

/**
 * Estilo padrão da imagem íntima: aquarela e tinta, pinceladas soltas, respingos, luz quente de vela.
 * Trocar o estilo = trocar esta constante (as regras de segurança ficam em INTIMATE_RULES).
 */
export const INTIMATE_ART_STYLE = [
  "Fine-art erotic illustration in watercolor and ink on textured paper.",
  "Loose, expressive brushstrokes, soft color bleeds, ink splatters and drips, visible paper grain, some areas left unfinished and fading into white.",
  "Warm candlelight as the only light source: amber and honey glow on skin, deep wine, plum and burnt-rose shadows.",
  "Sensual, romantic and intimate mood, like a page from an erotic art book — painterly, never photographic.",
].join(" ");

export const INTIMATE_RULES = [
  "Full nudity is allowed: completely nude adult bodies, breasts and genitals may be naturally visible as part of the artwork, rendered with the same loose painterly style as the rest of the body.",
  "Erotic, sensual poses of the couple: caresses, kisses along the body, bodies intertwined, foreplay, skin against skin, rumpled sheets.",
  "Artistic, not pornographic: no close-up of genitals, no penetration in the foreground, no bodily fluids — the whole couple is in frame and the eroticism comes from the bodies, touch, gaze and breath.",
  "Every person is a mature adult over 21, with clearly adult faces and bodies (adult bone structure, adult proportions, adult body hair where natural).",
  "Mutual, enthusiastic consent and tenderness: both are awake, relaxed, present and affectionate, looking at or reaching for each other. No violence, no restraints, no coercion, no one asleep, drunk or unconscious.",
  "Fictional characters only, no resemblance to real or famous people. No text, no letters, no watermark.",
].join(" ");

export const INTIMATE_NEGATIVE_PROMPT = [
  "child, children, kid, minor, minors, underage, teen, teenager, adolescent, young-looking, youthful body, childlike features, childlike body, small body, flat chest child, baby face, loli, shota, schoolgirl, schoolboy, school uniform, student uniform, classroom, toys, pigtails",
  "genital close-up, extreme close-up, macro, spread legs close-up, penetration close-up, cum, semen, bodily fluids, sex toys, pornographic photo, hardcore",
  "violence, blood, bruises, restraints, ropes, handcuffs, choking, crying, fear, pain, unconscious, sleeping person, drunk, non-consensual",
  "celebrity, famous person, real person likeness",
  "text, letters, typography, watermark, logo, signature, deformed hands, extra fingers, extra limbs, distorted anatomy, blurry, low quality, photo, photorealistic, 3d render, anime",
].join(", ");

export type IntimateSubject = {
  name: string;
  /** Aparência em inglês (campo `visual` da personagem). */
  visual: string;
  age?: number | null;
};

/**
 * Termos que o texto da IA não pode colocar na cena (o negative prompt já pesa contra; aqui sai do prompt).
 * A nudez em si (nude, naked, breasts, genitals) é permitida pelas regras; saem o ato explícito e gírias
 * pornográficas, qualquer coisa que lembre menores e qualquer sinal de coerção.
 */
const FORBIDDEN = [
  /\b(cock|dick|pussy|clit\w*|close-?ups?|macro|penetrat\w*|thrust\w*|ejaculat\w*|cum|cumming|semen|squirt\w*|fluids?|intercourse|oral sex|blowjob|fellatio|cunnilingus|spread legs|hardcore|porn\w*)\b/gi,
  /\b(child\w*|kid|kids|minor|minors|underage|teen\w*|adolescent\w*|loli\w*|shota|schoolgirl\w*|schoolboy\w*|school\w*|student\w*|uniforms?|classroom\w*|petite|tiny|little|young-looking|young|younger|youthful\w*|girlish|boyish|baby[- ]?fac\w*|pigtails?|flat[- ]chested|underdeveloped|small-framed)\b/gi,
  // Idades abaixo de 21 escritas na descrição ("19 years old", "18-year-old", "19yo") contradiriam a idade do prompt.
  /\b(1\d|20)[- ]?(years?[- ]old|y\/?o)\b/gi,
  /\b(forced|force|rape\w*|tied|bound|restrain\w*|handcuff\w*|choke\w*|chok\w*|unconscious|asleep|sleeping|drunk|drugged|struggl\w*|cry|crying|cries|cried|pain)\b/gi,
];

/** Limpa a descrição de cena vinda da IA: troca girl/boy por woman/man e tira termos proibidos. */
export function sanitizeIntimateScene(scene: string): string {
  let text = scene.replace(/\bgirls\b/gi, "women").replace(/\bgirl\b/gi, "woman").replace(/\bboys\b/gi, "men").replace(/\bboy\b/gi, "man");
  for (const re of FORBIDDEN) text = text.replace(re, "");
  return text.replace(/\s{2,}/g, " ").replace(/\s+([,.;])/g, "$1").trim();
}

/**
 * Limpa campos editados no admin que entram no prompt (`visual` da personagem e `setting` da cena):
 * mesmas regras da cena, e "woman"/"man" viram "adult woman"/"adult man". Roupas comuns e traços físicos
 * adultos ficam.
 */
export function sanitizeIntimateField(value: string): string {
  return sanitizeIntimateScene(value)
    .replace(/\b(?<!adult )(women|woman|men|man)\b/gi, "adult $1")
    .replace(/^[\s,.;]+|[\s,;]+$/g, "")
    .replace(/,(\s*,)+/g, ",");
}

/** Idade mínima na descrição visual (mesmo que a personagem tenha 18–20 no texto). */
export const INTIMATE_MIN_VISUAL_AGE = 21;

function describe(s: IntimateSubject) {
  const age = Math.max(INTIMATE_MIN_VISUAL_AGE, Math.round(Number(s.age) || 30));
  const decade = age >= 40 ? "in their forties or older" : age >= 30 ? "in their thirties" : "in their twenties";
  const visual = sanitizeIntimateField(s.visual ?? "");
  return `${s.name}: a clearly adult person, ${age} years old (${decade}), adult body${visual ? `, ${visual}` : ""}`;
}

export function buildIntimatePrompt(input: {
  scene: string;
  setting?: string;
  subjects: IntimateSubject[];
  style?: string;
  /** "square" = imagem 1:1 do modo ouvir (as MESMAS regras; só muda o enquadramento). Padrão: horizontal. */
  format?: "wide" | "square";
}): string {
  const setting = input.setting ? sanitizeIntimateField(input.setting) : "";
  return [
    input.format === "square"
      ? "Square composition, balanced centered frame, the whole couple in view."
      : "Horizontal cinematic composition, wide frame, the whole couple in view.",
    input.style ?? INTIMATE_ART_STYLE,
    INTIMATE_RULES,
    input.subjects.length ? `Characters (keep their appearance consistent): ${input.subjects.map(describe).join("; ")}.` : "",
    setting ? `Setting: ${setting}.` : "",
    `Moment: ${sanitizeIntimateScene(input.scene) || "the nude couple entwined in bed by candlelight, foreheads touching, a hand resting on a bare hip, fingers in the other's hair, sheets around them"}`,
  ]
    .filter(Boolean)
    .join("\n");
}
