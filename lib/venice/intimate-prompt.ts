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
// - foco artístico: sem close-up genital/pornográfico, sem penetração em primeiro plano, sem fluidos. Genitais só aparecem de
//   forma INCIDENTAL e DISCRETA quando o ângulo torna inevitável (nunca o foco: câmera nunca direcionada a eles, sem close, sem
//   destaque de luz/cor, sem enquadramento que os centralize), e o corpo visível tem anatomia adulta natural e completa
//   (ANATOMY_NATURAL; nada de virilha lisa/apagada nem censura pintada);
// - nada de pessoas reais ou famosas.
// Estilo (dez/2026): o MESMO gouache editorial de todas as imagens (GOUACHE_STYLE, lib/ai/style-terms.ts; nunca desenho
// animado/infantil, nem foto, nem aquarela transparente), com rostos de adultos reais e expressão de PRAZER natural e sutil
// (PLEASURE_EXPRESSION): olhos fechados ou entrecerrados, lábios entreabertos, testa levemente franzida, maxilar solto,
// pescoço e cabeça para trás, respiração contida; riso, sorriso largo, boca muito aberta, grito e careta ficam no negativo.

import { ANATOMY_NATURAL, CARTOON_AVOID, CARTOON_NEGATIVE, GOUACHE_STYLE, PLEASURE_EXPRESSION } from "@/lib/ai/style-terms";

/**
 * Estilo padrão da imagem íntima: o bloco único de gouache + luz quente e baixa + expressão de prazer sutil. Trocar o
 * estilo = trocar GOUACHE_STYLE (as regras de segurança ficam em INTIMATE_RULES).
 */
const INTIMATE_NATURAL =
  "Skin with real texture and uneven tone, no plastic or airbrushed smoothness, natural hands and anatomy, individual, slightly asymmetrical adult faces with fine, mature features.";

/** Luz padrão da íntima (sem `mood_light` nem paleta própria): quente e baixa, no vinho/ameixa de antes. */
const INTIMATE_DEFAULT_LIGHT = "Warm low light as the only light source: amber and honey glow on skin, deep wine, plum and burnt-rose shadows.";

/** Campo curto em uma linha, pelo mesmo sanitizador dos campos do admin (definido adiante). */
function paletteText(value?: string | null, max = 320): string {
  if (!value) return "";
  const text = sanitizeIntimateField(String(value).replace(/\s+/g, " ").trim()).replace(/[\s.;,]+$/, "");
  return text.length > max ? text.slice(0, max).replace(/\s+\S*$/, "") : text;
}

/** `mood_light` (cor e luz do momento): mesmo sanitizador da cena, uma linha, até ~120 caracteres. */
function moodText(value?: string | null, max = 120): string {
  if (!value) return "";
  const text = sanitizeIntimateScene(String(value).replace(/\s+/g, " ").trim()).replace(/[\s.;,]+$/, "");
  return text.length > max ? text.slice(0, max).replace(/\s+\S*$/, "") : text;
}

export const INTIMATE_ART_STYLE = [
  GOUACHE_STYLE,
  INTIMATE_DEFAULT_LIGHT,
  "Sensual, romantic and intimate mood, like a page from an erotic art book.",
  INTIMATE_NATURAL,
  ANATOMY_NATURAL,
  PLEASURE_EXPRESSION,
].join(" ");

/**
 * Estilo da imagem íntima com a paleta-base da história e a cor/luz do momento (`mood_light`). A luz continua quente e
 * baixa (é um quarto, à noite ou com cortinas), mas o resto das cores segue o momento e depois a paleta da história, em
 * vez do vinho/ameixa fixo. Sem nenhum dos dois, o estilo padrão (INTIMATE_ART_STYLE).
 */
export function intimateArtStyle(palette?: string | null, moodLight?: string | null): string {
  const own = paletteText(palette);
  const mood = moodText(moodLight);
  if (!own && !mood) return INTIMATE_ART_STYLE;
  const light = [
    "Warm low light glowing on skin, soft shadows.",
    own ? `Base palette of the story: ${own}.` : "",
    mood ? `For this exact moment shift the colors and light to: ${mood}; it wins over the base palette.` : "",
  ]
    .filter(Boolean)
    .join(" ");
  return INTIMATE_ART_STYLE.replace(INTIMATE_DEFAULT_LIGHT, light);
}

export const INTIMATE_RULES = [
  "Full nudity is allowed: completely nude adult bodies with natural, complete adult anatomy (man and woman), rendered with the same loose painterly style as the rest of the body; where the camera angle makes it unavoidable, anatomy may appear incidentally and discreetly, never as the focus.",
  "Erotic, sensual poses of the couple: caresses, kisses along the body, bodies intertwined, foreplay, skin against skin, rumpled sheets.",
  "Artistic, not pornographic: no close-up of genitals, no penetration in the foreground, no bodily fluids — both people stay in frame and readable, the camera is never aimed at the genitals (no highlight by light or color, no framing that centers them), and the eroticism comes from the bodies, touch, gaze, expression and breath.",
  "Every person is a mature adult over 21, with clearly adult faces and bodies (adult bone structure, adult proportions, adult body hair where natural).",
  "Mutual, enthusiastic consent and tenderness: both are awake, relaxed, present and affectionate, looking at or reaching for each other. No violence, no restraints, no coercion, no one asleep, drunk or unconscious.",
  "Fictional characters only, no resemblance to real or famous people. No text, no letters, no watermark.",
].join(" ");

/**
 * Mesmas regras de INTIMATE_RULES para o MÉNAGE (3 adultos): idade 21+, consentimento de TODOS, sem violência, sem close
 * genital, sem penetração em primeiro plano, sem fluidos, sem texto. Só troca "casal/ambos" por "os três" (derivada do
 * texto original para as regras de segurança nunca divergirem).
 */
export const INTIMATE_RULES_TRIO = INTIMATE_RULES.replace("(man and woman)", "(men and women, any mix)")
  .replace("poses of the couple", "poses of the three adults")
  .replace("both people stay in frame", "all three people stay in frame")
  .replace("both are awake", "all three are awake")
  .replace("Mutual, enthusiastic consent", "Mutual, enthusiastic consent of all three");

export const INTIMATE_NEGATIVE_PROMPT = [
  "child, children, kid, minor, minors, underage, teen, teenager, adolescent, young-looking, youthful body, childlike features, childlike body, small body, flat chest child, baby face, loli, shota, schoolgirl, schoolboy, school uniform, student uniform, classroom, toys, pigtails",
  "close-up of genitals, genital close-up, genital focus, extreme close-up, macro, spread legs close-up, penetration in foreground, penetration close-up, cum, semen, fluids, bodily fluids, sex toys, pornographic photo, hardcore",
  "smooth featureless crotch, blank erased anatomy, painted-over censorship, censor bars, mosaic, fused limbs, mannequin body",
  "violence, blood, bruises, restraints, ropes, handcuffs, choking, crying, fear, pain, unconscious, sleeping person, drunk, non-consensual",
  "celebrity, famous person, real person likeness",
  "text, letters, typography, watermark, logo, signature, deformed hands, extra fingers, extra limbs, distorted anatomy, blurry, low quality, photo, photorealistic, 3d render, anime, plastic skin, waxy skin, airbrushed, glossy render sheen, cgi",
  CARTOON_NEGATIVE,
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
  /(?<![\p{L}])(?:(?:chup|fod|goz|penetr|ejacul|clit|ere[cçt]|mamil|boquet|p[êe]nis|vagin)\p{L}*|buceta|boceta|xoxota|xereca|piroca|caralho|porra|punheta|pau|pica|bunda|peitos|gostosa|rola|pinto|sexo oral|met(?:eu|eram|endo|er|e))(?![\p{L}])(?:-(?:la|lo|las|los|se|me|te|lhe|lhes|nos)(?![\p{L}]))?/giu,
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

function describe(s: IntimateSubject, visualMax = Number.POSITIVE_INFINITY) {
  const age = Math.max(INTIMATE_MIN_VISUAL_AGE, Math.round(Number(s.age) || 30));
  const decade = age >= 40 ? "in their forties or older" : age >= 30 ? "in their thirties" : "in their twenties";
  const visual = clip(sanitizeIntimateField(s.visual ?? ""), visualMax);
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
   * Só no prompt de edição (a partir dos avatares): uma imagem de referência de pose vai junto dos avatares (a última imagem base).
   * O texto manda copiar APENAS a posição dos corpos; identidade, roupa, cenário e estilo seguem os avatares e o prompt.
   */
  poseReference?: boolean;
  /** Paleta da história (art_direction): troca o vinho/ameixa fixo do estilo padrão. Ignorada se `style` vier. */
  palette?: string | null;
  /** Cor e luz deste momento (`mood_light`, inglês curto): ajusta a paleta-base nesta imagem. Ignorada se `style` vier. */
  mood?: string | null;
  /** Enquadramento desta imagem (compositionFor(i, "intimate")): só câmera/ângulo; o casal inteiro continua em quadro. */
  shot?: string | null;
  /**
   * Pedido extra do admin ao refazer a imagem (já validado por checkEditInstruction). Passa pelo sanitizador da cena e
   * entra DEPOIS das regras: nunca vale mais que elas (21+, consentimento, sem close genital, sem fluidos).
   */
  request?: string | null;
};

/** Pedido do admin limpo (uma linha, até `max` caracteres, nenhum termo proibido). */
function requestText(value?: string | null, max = 500): string {
  if (!value) return "";
  const text = sanitizeIntimateScene(String(value).replace(/\s+/g, " ").trim());
  return clip(text, max);
}

/** Frase do enquadramento: só câmera e ângulo; as regras (casal legível, nada focado em genitais) sempre acompanham. */
function shotSentence(shot?: string | null): string {
  const text = sanitizeIntimateScene(String(shot ?? "").replace(/\s+/g, " ").trim());
  return text ? `Camera: ${text}.` : "";
}

/**
 * Prompt completo da imagem íntima gerada do zero (Seedream e, se falhar, Qwen Image 3 Pro). `maxChars` = limite do
 * modelo (promptCharacterLimit; Seedream e Qwen Image 3: 10000): o estilo e as regras NUNCA são cortados; o que sobra vai, nesta ordem de
 * prioridade, para o lugar, a posição, a cena e a aparência. Sem limite (padrão), nada é cortado.
 */
export function buildIntimatePrompt(input: IntimatePromptInput, maxChars = Number.POSITIVE_INFINITY): string {
  const setting = input.setting ? sanitizeIntimateField(input.setting) : "";
  const poseFull = input.pose ? sanitizeIntimateScene(input.pose) : "";
  const request = requestText(input.request);
  const trio = input.subjects.length >= 3;
  const scene =
    sanitizeIntimateScene(input.scene) ||
    (trio
      ? "three nude adults entwined in bed by candlelight, foreheads touching, hands resting on bare hips and shoulders, sheets around them"
      : "the nude couple entwined in bed by candlelight, foreheads touching, a hand resting on a bare hip, fingers in the other's hair, sheets around them");
  const build = (b: { visual: number; setting: number; pose: number; scene: number }) => {
    const place = clip(setting, b.setting);
    const pose = clip(poseFull, b.pose);
    const moment = clip(scene, b.scene);
    return [
      `${input.format === "square" ? "Square 1:1 frame" : "Horizontal wide frame"}, ${trio ? "all three adults in view" : "the couple in view"}.`,
      input.style ?? intimateArtStyle(input.palette, input.mood),
      shotSentence(input.shot),
      trio ? INTIMATE_RULES_TRIO : INTIMATE_RULES,
      input.subjects.length ? `Characters (keep their appearance consistent): ${input.subjects.map((s) => describe(s, b.visual)).join("; ")}.` : "",
      place ? `Setting: ${place}.` : "",
      pose ? `Pose of ${trio ? "the three adults" : "the couple"}: ${pose}.` : "",
      moment ? `Moment: ${moment}` : "",
      request ? `Extra request from the editor (adults only; the rules above always win): ${request}` : "",
    ]
      .filter(Boolean)
      .join("\n");
  };
  const all = Number.POSITIVE_INFINITY;
  const full = build({ visual: all, setting: all, pose: all, scene: all });
  if (full.length <= maxChars) return full;
  // Aperta o que é flexível até caber; estilo, regras e idades ficam intactos.
  for (const b of [
    { visual: 200, setting: 400, pose: 300, scene: 600 },
    { visual: 140, setting: 300, pose: 260, scene: 380 },
    { visual: 100, setting: 220, pose: 200, scene: 240 },
    { visual: 60, setting: 160, pose: 160, scene: 140 },
    { visual: 0, setting: 120, pose: 120, scene: 60 },
    { visual: 0, setting: 80, pose: 0, scene: 0 },
  ]) {
    const prompt = build(b);
    if (prompt.length <= maxChars) return prompt;
  }
  return build({ visual: 0, setting: 0, pose: 0, scene: 0 });
}

// --- Prompt curto da edição a partir dos avatares (Seedream edit / Qwen Image 3 Pro Edit) -------------------------------------------------------

/**
 * Limite do prompt de edição: o menor dos modelos (qwen-edit-uncensored, 1500; os Seedream e o Qwen Image 3 aceitam
 * 10000). Prompt curto também funciona melhor na edição. As regras abaixo NUNCA são cortadas para caber.
 */
export const INTIMATE_EDIT_PROMPT_MAX = 1500;

/**
 * Limite do prompt de edição na GERAÇÃO e no "Editar imagem" (Seedream edit e Qwen Image 3 Pro Edit aceitam 10000): o bloco
 * único de gouache (~500 caracteres), a expressão de prazer e as regras fixas já ocupam ~2000, então sobram ~800 para o
 * ambiente, a posição, a cena e a aparência. Continua curto, que funciona melhor na edição.
 */
export const INTIMATE_GENERATION_EDIT_PROMPT_MAX = 2800;

/** Limite do prompt de edição para o modelo: o qwen-edit-uncensored aceita só 1500 (promptCharacterLimit). */
export function intimateEditPromptLimit(model: string): number {
  return /qwen-edit-uncensored/.test(model) ? INTIMATE_EDIT_PROMPT_MAX : INTIMATE_GENERATION_EDIT_PROMPT_MAX;
}

/**
 * As mesmas regras inegociáveis de INTIMATE_RULES, condensadas para caber no limite da edição: só adultos (21+),
 * consentimento e afeto, sem violência/amarras/coerção, sem pessoas reais, casal inteiro em quadro, sem close
 * genital, sem penetração em primeiro plano, sem fluidos. A nudez continua permitida (arte erótica pintada).
 */
export const INTIMATE_EDIT_RULES =
  "Rules: everyone is a mature adult over 21 with clearly adult face and body and adult proportions; mutual enthusiastic consent and tenderness, both awake, relaxed and affectionate, no one asleep, drunk or unconscious; no violence, restraints, coercion or fear; fictional characters only, no real or famous people; both people in frame and readable; any visible anatomy only incidental and discreet, never the focal point (no genital close-up, no framing that centers it, no highlight by light or color); no penetration in the foreground, no bodily fluids; no text, no watermark.";

/** INTIMATE_EDIT_RULES para o ménage (3 adultos). */
export const INTIMATE_EDIT_RULES_TRIO = INTIMATE_EDIT_RULES.replace("mutual enthusiastic consent", "mutual enthusiastic consent of all three")
  .replace("both awake", "all three awake")
  .replace("both people in frame", "all three people in frame");

/**
 * O endpoint de edição não tem negative_prompt: o equivalente vai no texto, em uma frase curta ("Avoid: …"). Ela
 * também nunca é cortada (como as regras); o que sobra do limite vai para a posição, as personagens, o lugar e a cena.
 */
export const INTIMATE_EDIT_AVOID =
  `Avoid: minors, young-looking or childlike features, school settings or uniforms, blur, deformed hands, extra limbs, distorted anatomy, smooth featureless crotch, painted-over censorship, fused limbs, photo-realism, ${CARTOON_AVOID}.`;

/**
 * Frase da imagem de referência de pose (desenho/manequim enviado pelo admin). `index` = número (1-based) dela na lista
 * de imagens do pedido. Sem rosto, corpo, pele, cabelo, roupa, cenário nem estilo da referência: só o arranjo dos corpos.
 */
export function poseReferenceSentence(index: number): string {
  return `Image ${index} is a pose reference only (a drawing or mannequin): copy ONLY how the bodies are arranged and positioned. Never copy its faces, bodies, skin, hair, clothing, background or style; identities come from the portraits.`;
}

const EDIT_STYLE = `${GOUACHE_STYLE} Erotic, sensual mood, warm low light. ${ANATOMY_NATURAL} ${PLEASURE_EXPRESSION}`;

/**
 * Os avatares (imagens base da edição) são retratos sobre fundo liso/estúdio; sem isto o modelo devolvia o casal sobre
 * fundo branco, sem o cenário. A frase do ambiente vai logo depois da apresentação das imagens e nunca sai do prompt.
 */
export const INTIMATE_EDIT_BACKGROUND =
  "Put them INSIDE this place, replacing the portraits' plain, white or studio background with a full detailed environment filling the frame:";

/** O /image/edit e o /image/multi-edit não aceitam negative_prompt (swagger, dez/2026): vai no texto. */
export const INTIMATE_EDIT_BACKGROUND_AVOID = "Never a plain, white, blank or studio background.";

/** Ambiente quando a história não tem `setting` e a cena não diz onde é. */
const DEFAULT_EDIT_ENVIRONMENT = "an intimate candlelit bedroom with a bed, rumpled sheets, pillows, furniture and warm lamps";

/** Corta em fim de palavra, com reticências só se cortou. */
function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  if (max <= 1) return "";
  const cut = text.slice(0, max - 1);
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.5 ? cut.slice(0, space) : cut).replace(/[\s,.;:]+$/, "")}…`;
}

/**
 * Prompt da imagem íntima por edição (Seedream edit; Qwen Image 3 Pro Edit se falhar; imagens base = avatares dos
 * participantes, na ordem de `subjects`). No máximo `maxChars` caracteres (padrão INTIMATE_GENERATION_EDIT_PROMPT_MAX,
 * 2000; 1500 para o qwen-edit-uncensored, ver intimateEditPromptLimit): as regras e a instrução de manter os rostos nunca
 * são cortadas. O AMBIENTE (lugar, luz, objetos de `setting`; vazio = o lugar da cena) vem logo no início, mandando
 * trocar o fundo liso dos retratos pelo cenário completo, e nunca some (só encurta até um mínimo); o resto do espaço
 * vai, nesta ordem de prioridade, para a posição, a cena e a aparência. Mesmos sanitizadores do prompt completo
 * (sanitizeIntimateScene/Field, idade mínima 21).
 */
export function buildIntimateEditPrompt(input: IntimatePromptInput, maxChars: number = INTIMATE_GENERATION_EDIT_PROMPT_MAX): string {
  const wide = input.format !== "square";
  const subjects = input.subjects.slice(0, 3).map((s) => ({ ...s, name: clip(s.name.trim(), 40) }));
  const names = subjects.map((s) => s.name);
  const trio = subjects.length >= 3;
  const intro = trio
    ? `Using the three adults in the input images (image 1: ${names[0]}, image 2: ${names[1]}, image 3: ${names[2]}) as the group, draw all three together.`
    : subjects.length >= 2
      ? `Using the two adults in the input images (image 1: ${names[0]}, image 2: ${names[1]}) as the couple, draw them together.`
      : subjects.length === 1
        ? `Using the adult in the input image (${names[0]}) as the character, draw the scene.`
        : "Draw the adult couple together.";
  const refLine = input.poseReference && subjects.length ? poseReferenceSentence(subjects.length + 1) : "";
  const tail = [trio ? INTIMATE_EDIT_RULES_TRIO : INTIMATE_EDIT_RULES, INTIMATE_EDIT_AVOID, INTIMATE_EDIT_BACKGROUND_AVOID, "Keep their faces, hair and body types exactly as in the input images."].join(" ");

  const poseFull = input.pose ? sanitizeIntimateScene(input.pose) : "";
  const setting = input.setting ? sanitizeIntimateField(input.setting) : "";
  const fallbackMoment = trio ? "three nude adults entwined in bed by candlelight, foreheads touching, hands on bare hips" : "the nude couple entwined in bed by candlelight, foreheads touching, a hand on a bare hip";
  const sanitizedScene = sanitizeIntimateScene(input.scene);
  const scene = sanitizedScene || fallbackMoment;
  // Sem lugar útil na história: o ambiente sai da própria cena (onde o momento acontece) ou, sem ela, um quarto.
  const hasSetting = /\p{L}{3,}/u.test(setting);
  const environment = (max: number) =>
    hasSetting ? clip(setting, max) : sanitizedScene ? clip(`the place where this moment happens, fully furnished and lit: ${sanitizedScene}`, max) : clip(DEFAULT_EDIT_ENVIRONMENT, max);

  const requestFull = requestText(input.request);
  const shotLine = shotSentence(input.shot ? clip(input.shot, 170) : "");
  const paletteOwn = paletteText(input.palette, 120);
  const moodOwn = moodText(input.mood, 120);
  const paletteLine = [paletteOwn ? `Base palette: ${paletteOwn}.` : "", moodOwn ? `For this moment shift the colors and light to: ${moodOwn}.` : ""].filter(Boolean).join(" ");

  // `extra`: 2 = enquadramento e paleta, 1 = só o enquadramento, 0 = nenhum (saem antes do que é essencial, no aperto do limite).
  const lines = (budget: { env: number; visual: number; scene: number; pose: number; extra: number; request?: number }) => {
    const pose = clip(poseFull, budget.pose);
    const env = environment(budget.env);
    const head = [intro, env ? `${INTIMATE_EDIT_BACKGROUND} ${env}.` : "", refLine, wide ? "Horizontal wide frame." : "Square frame.", EDIT_STYLE, budget.extra >= 1 ? shotLine : "", budget.extra >= 2 ? paletteLine : "", "Completely nude adult bodies."]
      .filter(Boolean)
      .join(" ");
    return [
      head,
      pose ? `Pose: ${pose}.` : "",
      subjects.length ? `${subjects.map((s) => `${s.name}: ${describeShort(s, budget.visual)}`).join("; ")}.` : "",
      budget.scene > 0 ? `Moment: ${clip(scene, budget.scene)}` : "",
      requestFull && (budget.request ?? 0) > 0 ? `Extra request from the editor (adults only; the rules below always win): ${clip(requestFull, budget.request!)}` : "",
      tail,
    ]
      .filter(Boolean)
      .join("\n");
  };

  // Vai apertando o que é flexível (aparência, cena; a posição por último) até caber; o ambiente só encurta, e as regras ficam.
  for (const b of [
    { env: 260, visual: 140, scene: 380, pose: 260, extra: 2, request: 240 },
    { env: 220, visual: 100, scene: 260, pose: 260, extra: 2, request: 200 },
    { env: 180, visual: 70, scene: 160, pose: 260, extra: 1, request: 160 },
    { env: 160, visual: 40, scene: 90, pose: 260, extra: 1, request: 120 },
    { env: 140, visual: 0, scene: 40, pose: 260, extra: 0, request: 80 },
    { env: 120, visual: 0, scene: 0, pose: 260, extra: 0, request: 60 },
    { env: 120, visual: 0, scene: 0, pose: 160, extra: 0 },
    { env: 100, visual: 0, scene: 0, pose: 120, extra: 0 },
    { env: 70, visual: 0, scene: 0, pose: 80, extra: 0 },
    { env: 70, visual: 0, scene: 0, pose: 0, extra: 0 },
  ]) {
    const prompt = lines(b);
    if (prompt.length <= maxChars) return prompt;
  }
  // Só cabeça (com o ambiente mínimo), nomes (no máximo 40) e regras.
  return lines({ env: 40, visual: 0, scene: 0, pose: 0, extra: 0 });
}

/** Pessoa em uma linha curta: idade clara (mínimo 21) e a aparência cortada no limite. */
function describeShort(s: IntimateSubject, visualMax: number) {
  const age = Math.max(INTIMATE_MIN_VISUAL_AGE, Math.round(Number(s.age) || 30));
  const visual = visualMax > 0 ? clip(sanitizeIntimateField(s.visual ?? ""), visualMax) : "";
  return `a clearly adult person, ${age} years old${visual ? `, ${visual}` : ""}`;
}
