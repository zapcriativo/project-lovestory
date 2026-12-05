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
  /\b(cock|dick|pussy|close-?ups?|macro|penetrat\w*|thrust\w*|ejaculat\w*|cum|cumming|semen|squirt\w*|fluids?|intercourse|oral sex|blowjob|fellatio|cunnilingus|spread legs|hardcore|porn\w*)\b/gi,
  // Vocabulário dos atos e partes do corpo explícitas (o TEXTO da história é explícito; a imagem nunca recebe isso).
  // Inglês: \b basta (só ASCII).
  /\b(fuck\w*|suck\w*|lick\w*|orgasm\w*|anal|doggy\w*|cowgirl|69|sixty-?nine|handjob|deep-?throat\w*|creampie|going down on|giving head|eating (?:her|him|them) out|head ?job|rimming|pounding|riding|sex acts?|sexual acts?|genitals? contact|bj|ass|asses|tits|boobs|balls|erect\w*|spank\w*|nipples?|penis(?:es)?|vagina\w*)\b/gi,
  // Português: \b não enxerga acento (fodê-la, chupá-lo, clitóris), então os limites são de letra Unicode. Os radicais
  // (chup, fod, goz…) pegam o verbo inteiro, com acento, e o pronome enclítico (-la, -lo, -las, -los, -se…) sai junto.
  // Palavras legítimas ficam: "rolar", "pintor", "Paulo", "paulista", "peito" (só "peitos"), "gozo" só como radical de gozar.
  /(?<![\p{L}])(?:(?:chup|fod|goz|penetr|ejacul|clit|ere[cçt]|mamil|boquet|p[êe]nis|vagin)\p{L}*|buceta|boceta|xoxota|xereca|piroca|caralho|porra|punheta|pau|bunda|peitos|gostosa|rola|pinto|sexo oral)(?![\p{L}])(?:-(?:la|lo|las|los|se|me|te|lhe|lhes|nos)(?![\p{L}]))?/giu,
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

export type IntimatePromptInput = {
  scene: string;
  /**
   * Descrição em inglês da posição do casal (poseDescription do catálogo de lib/ai/poses.ts). Passa pelo mesmo
   * sanitizador da cena. Vazia: a imagem fica só com a cena.
   */
  pose?: string;
  setting?: string;
  subjects: IntimateSubject[];
  style?: string;
  /** "square" = imagem 1:1 do modo ouvir (as MESMAS regras; só muda o enquadramento). Padrão: horizontal. */
  format?: "wide" | "square";
  /**
   * Só no prompt de edição (Qwen): uma imagem de referência de pose vai junto dos avatares (a última imagem base).
   * O texto manda copiar APENAS a posição dos corpos; identidade, roupa, cenário e estilo seguem os avatares e o prompt.
   */
  poseReference?: boolean;
};

export function buildIntimatePrompt(input: IntimatePromptInput): string {
  const setting = input.setting ? sanitizeIntimateField(input.setting) : "";
  const pose = input.pose ? sanitizeIntimateScene(input.pose) : "";
  return [
    input.format === "square"
      ? "Square composition, balanced centered frame, the whole couple in view."
      : "Horizontal cinematic composition, wide frame, the whole couple in view.",
    input.style ?? INTIMATE_ART_STYLE,
    INTIMATE_RULES,
    input.subjects.length ? `Characters (keep their appearance consistent): ${input.subjects.map(describe).join("; ")}.` : "",
    setting ? `Setting: ${setting}.` : "",
    pose ? `Pose of the couple: ${pose}.` : "",
    `Moment: ${sanitizeIntimateScene(input.scene) || "the nude couple entwined in bed by candlelight, foreheads touching, a hand resting on a bare hip, fingers in the other's hair, sheets around them"}`,
  ]
    .filter(Boolean)
    .join("\n");
}

// --- Prompt curto do Qwen Edit Uncensored (parte dos avatares) -------------------------------------------------------

/** Limite do prompt do qwen-edit-uncensored (promptCharacterLimit); as regras abaixo NUNCA são cortadas para caber. */
export const INTIMATE_EDIT_PROMPT_MAX = 1500;

/**
 * As mesmas regras inegociáveis de INTIMATE_RULES, condensadas para caber no limite do Qwen: só adultos (21+),
 * consentimento e afeto, sem violência/amarras/coerção, sem pessoas reais, casal inteiro em quadro, sem close
 * genital, sem penetração em primeiro plano, sem fluidos. A nudez continua permitida (arte erótica pintada).
 */
export const INTIMATE_EDIT_RULES =
  "Rules: everyone is a mature adult over 21 with clearly adult face and body and adult proportions; mutual enthusiastic consent and tenderness, both awake, relaxed and affectionate, no one asleep, drunk or unconscious; no violence, restraints, coercion or fear; fictional characters only, no real or famous people; the whole couple in frame, no genital close-up, no penetration in the foreground, no bodily fluids; no text, no watermark.";

/**
 * O endpoint de edição não tem negative_prompt: o equivalente vai no texto, em uma frase curta ("Avoid: …"). Ela
 * também nunca é cortada (como as regras); o que sobra do limite vai para a posição, as personagens, o lugar e a cena.
 */
export const INTIMATE_EDIT_AVOID =
  "Avoid: minors, young-looking or childlike features, school settings or uniforms, blur, deformed hands, extra limbs, distorted anatomy, photo-realism, anime.";

/**
 * Frase da imagem de referência de pose (desenho/manequim enviado pelo admin). `index` = número (1-based) dela na lista
 * de imagens do pedido. Sem rosto, corpo, pele, cabelo, roupa, cenário nem estilo da referência: só o arranjo dos corpos.
 */
export function poseReferenceSentence(index: number): string {
  return `Image ${index} is a pose reference only (a drawing or mannequin): copy ONLY how the bodies are arranged and positioned. Never copy its faces, bodies, skin, hair, clothing, background or style; identities come from the portraits.`;
}

const EDIT_STYLE = "Fine-art erotic illustration, watercolor and ink on textured paper, loose expressive brushstrokes, ink splatters, warm candlelight, sensual and romantic, painterly, never photographic.";

/** Corta em fim de palavra, com reticências só se cortou. */
function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  if (max <= 1) return "";
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.5 ? cut.slice(0, space) : cut).replace(/[\s,.;:]+$/, "")}…`;
}

/**
 * Prompt da imagem íntima para o Qwen Edit Uncensored (imagens base = avatares dos participantes, na ordem de
 * `subjects`). No máximo INTIMATE_EDIT_PROMPT_MAX caracteres: as regras e a instrução de manter os rostos nunca
 * são cortadas; o que sobra de espaço vai, nesta ordem de prioridade, para a posição, as personagens, o lugar e a
 * cena. Mesmos sanitizadores do prompt completo (sanitizeIntimateScene/Field, idade mínima 21).
 */
export function buildIntimateEditPrompt(input: IntimatePromptInput): string {
  const wide = input.format !== "square";
  const subjects = input.subjects.slice(0, 2).map((s) => ({ ...s, name: clip(s.name.trim(), 40) }));
  const names = subjects.map((s) => s.name);
  const intro =
    subjects.length >= 2
      ? `Using the two adults in the input images (image 1: ${names[0]}, image 2: ${names[1]}) as the couple, draw them together.`
      : subjects.length === 1
        ? `Using the adult in the input image (${names[0]}) as the character, draw the scene.`
        : "Draw the adult couple together.";
  const refLine = input.poseReference && subjects.length ? poseReferenceSentence(subjects.length + 1) : "";
  const head = [intro, refLine, EDIT_STYLE, wide ? "Horizontal cinematic wide frame." : "Square centered frame.", "Completely nude adult bodies painted in the same loose style."].filter(Boolean).join(" ");
  const tail = [INTIMATE_EDIT_RULES, INTIMATE_EDIT_AVOID, "Keep their faces, hair and body types exactly as in the input images."].join(" ");

  const poseFull = input.pose ? sanitizeIntimateScene(input.pose) : "";
  const setting = input.setting ? sanitizeIntimateField(input.setting) : "";
  const fallbackMoment = "the nude couple entwined in bed by candlelight, foreheads touching, a hand on a bare hip";
  const scene = sanitizeIntimateScene(input.scene) || fallbackMoment;

  const lines = (budget: { visual: number; setting: number; scene: number; pose?: number }) => {
    const pose = clip(poseFull, budget.pose ?? 260);
    return [
      head,
      pose ? `Pose: ${pose}.` : "",
      subjects.length ? `${subjects.map((s) => `${s.name}: ${describeShort(s, budget.visual)}`).join("; ")}.` : "",
      setting && clip(setting, budget.setting) ? `Setting: ${clip(setting, budget.setting)}.` : "",
      budget.scene > 0 ? `Moment: ${clip(scene, budget.scene)}` : "",
      tail,
    ]
      .filter(Boolean)
      .join("\n");
  };

  // Vai apertando o que é flexível (cena, lugar, aparência) até caber; as regras ficam intactas.
  for (const b of [
    { visual: 140, setting: 140, scene: 380 },
    { visual: 100, setting: 90, scene: 260 },
    { visual: 70, setting: 50, scene: 160 },
    { visual: 40, setting: 0, scene: 90 },
    { visual: 0, setting: 0, scene: 40 },
    { visual: 0, setting: 0, scene: 0, pose: 160 },
    { visual: 0, setting: 0, scene: 0, pose: 80 },
  ]) {
    const prompt = lines(b);
    if (prompt.length <= INTIMATE_EDIT_PROMPT_MAX) return prompt;
  }
  // Sem lugar, aparência, cena nem posição: só cabeça, nomes (no máximo 40) e regras: sempre cabe.
  return lines({ visual: 0, setting: 0, scene: 0, pose: 0 });
}

/** Pessoa em uma linha curta: idade clara (mínimo 21) e a aparência cortada no limite. */
function describeShort(s: IntimateSubject, visualMax: number) {
  const age = Math.max(INTIMATE_MIN_VISUAL_AGE, Math.round(Number(s.age) || 30));
  const visual = visualMax > 0 ? clip(sanitizeIntimateField(s.visual ?? ""), visualMax) : "";
  return `a clearly adult person, ${age} years old${visual ? `, ${visual}` : ""}`;
}
