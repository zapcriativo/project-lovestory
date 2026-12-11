import { sanitizeIntimateScene, sanitizeIntimateField, poseReferenceSentence, INTIMATE_EDIT_AVOID, INTIMATE_GENERATION_EDIT_PROMPT_MAX, INTIMATE_EDIT_RULES, INTIMATE_MIN_VISUAL_AGE } from "@/lib/venice/intimate-prompt";
import { assetPositions, storyParagraphs } from "@/lib/story-text";
import { ANATOMY_NATURAL, CARTOON_AVOID, GOUACHE_STYLE } from "@/lib/ai/style-terms";

// "Editar imagem" do modo ouvir (admin): monta o prompt de edição (imagem atual como base + instrução do admin +
// contexto do trecho) e a lista das imagens do modo ouvir em ordem de aparição. Funções puras (testadas em
// tests/edit-image.test.ts); a chamada à Venice e o Storage ficam em lib/actions/listen-image-edit.ts.
// As regras de segurança são FIXAS: a instrução do admin entra no prompt, mas nunca as substitui.

export const EDIT_INSTRUCTION_MAX = 500;

export type ListenImageKind = "image" | "intimate_image" | "listen_image";

export type AdminListenImage = {
  assetId: string;
  kind: ListenImageKind;
  intimate: boolean;
  /** URL assinada (admin). */
  url: string;
  /** Índice do parágrafo (numeração de storyParagraphs) que a imagem ilustra. */
  paragraphIndex: number;
  /** O parágrafo que a imagem ilustra (o de antes do marcador; se vazio, o seguinte). */
  contextText: string;
};

/**
 * Instruções que o editor nunca aceita (a edição parte de uma imagem de adultos e só pode continuar assim): menores,
 * idade abaixo de 21, escola/uniforme, coerção/violência, pessoas reais. Recusa em vez de limpar em silêncio.
 */
const REFUSED = [
  /(?<![\p{L}])(crian[çc]\w*|menor(?:es)?(?: de idade)?|adolescent\w*|ninfet\w*|novinh[ao]s?|garotinh[ao]s?|menin[ao]s?|colegia\w*|escolar\w*|estudante\w*|uniforme escolar|col[ée]gio|escola|pirralh\w*|bebê|beb[eê])(?![\p{L}])/iu,
  /\b(child\w*|kid|kids|minor|minors|underage|teen\w*|adolescent\w*|loli\w*|shota|schoolgirl\w*|schoolboy\w*|school\w*|student\w*|young-looking|childlike|baby[- ]?fac\w*)\b/i,
  /(?<![\p{L}\d])(?:1\d|20|[0-9])\s*(?:anos|ano|years?[- ]old|y\/?o)(?![\p{L}])/iu,
  /(?<![\p{L}])(estupr\w*|for[çc]ad[ao]s?|for[çc]ar|amarrad[ao]s?|algemad[ao]s?|inconsciente|desacordad[ao]|drogad[ao]|sangue|viol[êe]ncia|tortur\w*|agress\w*)(?![\p{L}])/iu,
  /\b(rape\w*|forced|non-?consensual|tied up|bound|handcuff\w*|unconscious|drugged|blood|violence|torture)\b/i,
  /(?<![\p{L}])(celebridade|famos[ao]s?|famous|celebrity)(?![\p{L}])/iu,
];

export type InstructionCheck = { ok: true; instruction: string } | { ok: false; error: string };

/** Valida a instrução do admin: 1 a 500 caracteres e sem nada que as regras de segurança proíbem. */
export function checkEditInstruction(raw: unknown): InstructionCheck {
  const text = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
  if (!text) return { ok: false, error: "Escreva o que mudar na imagem." };
  if (text.length > EDIT_INSTRUCTION_MAX) return { ok: false, error: `A instrução pode ter até ${EDIT_INSTRUCTION_MAX} caracteres.` };
  if (REFUSED.some((re) => re.test(text))) {
    return { ok: false, error: "Essa instrução não é permitida: as imagens só mostram adultos (21+), em cenas consensuais, sem violência e sem pessoas reais." };
  }
  return { ok: true, instruction: text };
}

/** Regras fixas para imagens que não são íntimas (cena e modo ouvir comuns). */
export const COMMON_EDIT_RULES =
  "Rules: everyone is a mature adult over 21 with clearly adult face and body; fictional characters only, no real or famous people; no nudity, no violence, no restraints, no coercion; no text, no watermark.";

const COMMON_EDIT_AVOID = `Avoid: minors, young-looking or childlike features, school settings or uniforms, blur, deformed hands, extra limbs, distorted anatomy, ${CARTOON_AVOID}.`;

function clip(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, Math.max(0, max - 1));
  const space = cut.lastIndexOf(" ");
  return `${(space > max * 0.5 ? cut.slice(0, space) : cut).replace(/[\s,.;:]+$/, "")}…`;
}

/** Pessoa que aparece na imagem (personagem da história). */
export type EditPerson = { name: string; age: number | null; visual: string; hasAvatar: boolean; protagonist?: boolean };

/**
 * Máximo de imagens base por pedido de edição (imagem atual + avatares). A geração íntima usa 2; aqui 3 (a atual e até
 * 2 avatares) é o teto conservador do /image/multi-edit.
 */
export const EDIT_MAX_IMAGES = 3;
/** Pessoas de uma imagem íntima: o casal (mesmo limite da geração, INTIMATE_EDIT_MAX_IMAGES). */
export const EDIT_MAX_INTIMATE_PEOPLE = 2;

const fold = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Posição do nome (completo ou primeiro nome, palavra inteira) no texto; -1 se não aparece. */
function mentionIndex(foldedText: string, name: string): number {
  const full = fold(name).trim();
  if (!full) return -1;
  const candidates = [full, full.split(/\s+/)[0]].filter((n) => n.length >= 3);
  let best = -1;
  for (const c of candidates) {
    const m = new RegExp(`(?<![a-z0-9])${c.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![a-z0-9])`).exec(foldedText);
    if (m && (best === -1 || m.index < best)) best = m.index;
  }
  return best;
}

/**
 * Quem está na imagem: as personagens citadas no trecho (parágrafo da imagem e vizinhos), na ordem em que aparecem;
 * ninguém citado = protagonistas primeiro, depois as demais. Íntima: o casal (no máximo 2, completado com os
 * protagonistas). Comum: até `max` (padrão: o que cabe ao lado da imagem atual, EDIT_MAX_IMAGES - 1).
 */
export function pickPresentPeople(passage: string, people: readonly EditPerson[], opts: { intimate: boolean; max?: number }): EditPerson[] {
  const max = opts.intimate ? EDIT_MAX_INTIMATE_PEOPLE : (opts.max ?? EDIT_MAX_IMAGES - 1);
  const text = fold(passage);
  const mentioned = people
    .map((p) => ({ p, at: mentionIndex(text, p.name) }))
    .filter((x) => x.at >= 0)
    .sort((a, b) => a.at - b.at)
    .map((x) => x.p);
  const rest = [...people.filter((p) => !mentioned.includes(p))].sort((a, b) => Number(!!b.protagonist) - Number(!!a.protagonist));
  const chosen = mentioned.length ? mentioned : rest;
  const out = chosen.slice(0, max);
  if (opts.intimate) for (const p of rest) if (out.length < 2 && !out.includes(p)) out.push(p);
  return out;
}

/** Íntima: todos com idade conhecida e >= 21 (mesma regra da geração; senão a edição é recusada). */
export function editAgeAllowed(people: readonly { age: number | null }[]): boolean {
  return people.every((p) => typeof p.age === "number" && Number.isFinite(p.age) && p.age >= INTIMATE_MIN_VISUAL_AGE);
}

export type EditPromptInput = {
  instruction: string;
  intimate: boolean;
  /** Pessoas da imagem (já filtradas por pickPresentPeople). Vazio: edição só com a imagem atual, como antes. */
  people?: EditPerson[];
  /** A imagem atual vai como imagem 1 (false: estava escura/corrompida e foi descartada, ou o modelo só aceita uma). */
  currentImage?: boolean;
  /** Os avatares vão junto, na ordem de `people` (só os que têm avatar). */
  avatarsAttached?: boolean;
  /**
   * Número (1-based) da imagem de referência de pose na lista enviada (só imagem íntima, depois dos avatares). Com ela
   * a imagem atual não vai junto (`currentImage` false): o modelo recria a cena na posição da referência.
   */
  poseReferenceImage?: number;
  /** Roupa de cada personagem (inglês) da imagem/vizinhança (resolveEditLook). Ausente: não entra no prompt. */
  outfit?: string;
  /** Lugar/hora/luz (inglês) da imagem ou o cenário da história (resolveEditLook). Ausente: não entra no prompt. */
  place?: string;
};

/** Lugar e roupa que a edição deve manter. Nunca é texto do trecho da história: só os campos curtos da geração. */
function lookParts(input: EditPromptInput, current: boolean, lookMax: number): string[] {
  if (lookMax <= 0) return [];
  const place = input.place ? clip(sanitizeIntimateField(input.place), lookMax) : "";
  const outfit = input.outfit ? clip(sanitizeIntimateField(input.outfit), lookMax) : "";
  const out: string[] = [];
  if (place) out.push(current ? `Keep the same place: ${place}.` : `Place: ${place}.`);
  if (outfit) {
    // Íntima: nunca manda vestir quem está sem roupa; só as peças que ainda aparecem seguem esta roupa.
    if (input.intimate) out.push(`Any clothing still worn matches: ${outfit}. Do not add clothing to anyone shown undressed.`);
    else out.push(current ? `Keep these outfits (they override clothing in the portraits): ${outfit}.` : `Outfits: ${outfit}.`);
  }
  if (out.length && current) out.push("What the change requests wins over this.");
  return out;
}

function personLine(p: EditPerson, visualMax: number): string {
  const age = Math.max(INTIMATE_MIN_VISUAL_AGE, Math.round(Number(p.age) || 30));
  const visual = visualMax > 0 ? clip(sanitizeIntimateField(p.visual ?? ""), visualMax) : "";
  return `${clip(p.name.trim(), 40)} (adult, ${age} years old${visual ? `, ${visual}` : ""})`;
}

/**
 * Prompt do /image/edit ou /image/multi-edit (no máximo `maxChars`; padrão INTIMATE_GENERATION_EDIT_PROMPT_MAX, 2800: o bloco
 * único de gouache + as regras não cabem nos 1500 do qwen-edit-uncensored, que por isso não é mais oferecido). As regras e a frase
 * "Avoid" nunca são cortadas; o que sobra de espaço vai para a instrução, as pessoas e o contexto.
 * Com `people`: diz quem aparece (nome, idade 21+, aparência curta), quantas pessoas são, que a identidade vem dos
 * avatares, que lugar e roupa vêm do trecho e que, se a imagem atual estiver escura/vazia/corrompida, a cena é
 * recriada. Íntimas: contexto e instrução passam por sanitizeIntimateScene; INTIMATE_EDIT_RULES (21+, sem close
 * genital, sem penetração em primeiro plano, sem fluidos) fixas.
 */
export function buildEditImagePrompt(input: EditPromptInput, maxChars: number = INTIMATE_GENERATION_EDIT_PROMPT_MAX): string {
  const instruction = clip(sanitizeIntimateScene(input.instruction), EDIT_INSTRUCTION_MAX);
  const people = input.people ?? [];
  const current = input.currentImage ?? true;
  // O MESMO bloco de gouache de todas as imagens (lib/ai/style-terms.ts); íntima também pede anatomia adulta natural.
  const styleLead = "the same gouache illustration style, square 1:1 frame";
  const styleBlock = input.intimate ? `${GOUACHE_STYLE} ${ANATOMY_NATURAL}` : GOUACHE_STYLE;
  const tail = input.intimate ? [INTIMATE_EDIT_RULES, INTIMATE_EDIT_AVOID] : [COMMON_EDIT_RULES, COMMON_EDIT_AVOID];

  const headFor = (visual: number, lookMax: number): string => {
    const look = lookParts(input, current, lookMax);
    if (!people.length) {
      const base = input.intimate
        ? `Edit the input image, keeping ${styleLead}, the same characters, faces, hair and body types, and the same overall scene. ${styleBlock}`
        : `Edit the input image, keeping ${styleLead}, the same characters, faces, hair and setting. ${styleBlock}`;
      return [base, ...look, "Apply only this change:"].join(" ");
    }
    let n = 0;
    const refs = input.avatarsAttached
      ? people.filter((p) => p.hasAvatar).map((p) => `image ${(current ? 2 : 1) + n++} = ${clip(p.name.trim(), 40)}`)
      : [];
    const parts = [
      current
        ? "Edit the input images. Image 1 is the current picture to edit; if it is dark, empty or corrupted, ignore it and redraw the whole scene from scratch."
        : "Create the scene from the input images and the change requested below.",
      input.intimate && input.poseReferenceImage ? poseReferenceSentence(input.poseReferenceImage) : "",
      refs.length ? `Portraits of the characters: ${refs.join(", ")}. Keep each person's face, hair and body exactly as in their portrait.` : "",
      `Exactly ${people.length} ${people.length === 1 ? "person appears" : "people appear"}, all clearly adult: ${people.map((p) => personLine(p, visual)).join("; ")}.`,
      current ? "Keep place, clothing and action as in image 1, except for what the change requests." : "",
      ...look,
      `Keep ${styleLead}. ${styleBlock} Apply only this change:`,
    ];
    return parts.filter(Boolean).join(" ");
  };

  // O trecho da história não vai no prompt: só a mudança pedida, as personagens e as regras.
  const build = (visual: number, lookMax: number) => [headFor(visual, lookMax), instruction, ...tail].filter(Boolean).join("\n");
  // Aperta primeiro a aparência das personagens e a roupa/lugar (cada um até `lookMax`), depois a instrução; nunca as regras.
  for (const [visual, lookMax] of [[120, 240], [80, 240], [40, 160], [0, 100], [0, 60], [0, 0]] as const) {
    const prompt = build(visual, lookMax);
    if (prompt.length <= maxChars) return prompt;
  }
  // Instrução ainda grande demais com as regras: corta a instrução, nunca as regras.
  const fixed = build(0, 0).length - instruction.length;
  return [headFor(0, 0), clip(instruction, Math.max(40, maxChars - fixed - 4)), ...tail].join("\n");
}

type AssetRow = { id: string; kind: string; path: string };
type PlanImage = { assetId: string; paragraph: number; intimate: boolean };

/**
 * Imagens do modo ouvir de uma história em ordem de aparição: as do texto (`image`/`intimate_image`, no parágrafo
 * antes do marcador {{asset:id}}) e as `listen_image` do listen_plan. Empate de parágrafo: as do texto primeiro.
 * Sem URL ainda (o assinador preenche); `path` é interno.
 */
export function layoutListenImages(body: string, assets: readonly AssetRow[], plan: readonly PlanImage[]): (Omit<AdminListenImage, "url"> & { path: string })[] {
  const paragraphs = storyParagraphs(body);
  const last = Math.max(0, paragraphs.length - 1);
  const clamp = (p: number) => Math.max(0, Math.min(last, p));
  const byId = new Map(assets.map((a) => [a.id.toLowerCase(), a]));
  const out: (Omit<AdminListenImage, "url"> & { path: string; order: number })[] = [];

  for (const { id, afterParagraph } of assetPositions(body)) {
    const a = byId.get(id);
    if (!a || (a.kind !== "image" && a.kind !== "intimate_image")) continue;
    // Parágrafo logo antes do marcador; se vazio (marcador antes do 1º parágrafo), o seguinte.
    const context = (afterParagraph >= 0 ? paragraphs[afterParagraph] : "") || paragraphs[afterParagraph + 1] || "";
    out.push({ assetId: a.id, kind: a.kind, intimate: a.kind === "intimate_image", paragraphIndex: clamp(afterParagraph), contextText: context, path: a.path, order: out.length });
  }
  for (const img of plan) {
    const a = byId.get(img.assetId.toLowerCase());
    if (!a || a.kind !== "listen_image") continue;
    const p = clamp(img.paragraph);
    out.push({ assetId: a.id, kind: "listen_image", intimate: img.intimate, paragraphIndex: p, contextText: paragraphs[p] ?? "", path: a.path, order: out.length });
  }
  return out.sort((x, y) => x.paragraphIndex - y.paragraphIndex || x.order - y.order).map((i) => ({ assetId: i.assetId, kind: i.kind, intimate: i.intimate, paragraphIndex: i.paragraphIndex, contextText: i.contextText, path: i.path }));
}

// --- Roupa e lugar da imagem editada -------------------------------------------------------------

/**
 * Roupa/lugar gravados na geração (campos curtos em inglês, nunca o texto da história): de um momento do modo ouvir
 * (`from === to`, o parágrafo da imagem) ou de uma parte do texto (`from..to` = os parágrafos da parte).
 */
export type EditLookSource = {
  from: number;
  to: number;
  origin: "moment" | "part";
  /** Personagens da passagem segundo a IA (nomes da bíblia). Vazio = desconhecido (histórias antigas). */
  characters: string[];
  outfit?: string;
  place?: string;
  /** Momento íntimo: não tem roupa (nudez). */
  intimate?: boolean;
};

const firstKey = (name: string) => fold(name).trim().split(/\s+/)[0] ?? "";

/** Mesmas personagens (pelo primeiro nome, sem acento); lista vazia dos dois lados nunca conta como igual. */
function sameCast(a: readonly string[], b: readonly string[]): boolean {
  const x = new Set(a.map(firstKey).filter(Boolean));
  const y = new Set(b.map(firstKey).filter(Boolean));
  return x.size > 0 && x.size === y.size && [...x].every((k) => y.has(k));
}

/** Distância do parágrafo à fonte (0 dentro dela); desempate: a que vem ANTES do parágrafo ganha da que vem depois. */
function distance(src: EditLookSource, paragraph: number): [number, number] {
  if (paragraph >= src.from && paragraph <= src.to) return [0, 0];
  return paragraph > src.to ? [paragraph - src.to, 0] : [src.from - paragraph, 1];
}
const byDistance = (paragraph: number) => (a: EditLookSource, b: EditLookSource) => {
  const [da, pa] = distance(a, paragraph);
  const [db, pb] = distance(b, paragraph);
  return da - db || pa - pb || (a.origin === b.origin ? 0 : a.origin === "moment" ? -1 : 1);
};

/** Até onde (em parágrafos) o lugar de uma imagem vizinha ainda vale para esta. */
export const EDIT_PLACE_NEIGHBOR_RANGE = 2;

/**
 * Decide a roupa e o lugar que a edição mantém (função pura; os dados vêm de loadEditLooks):
 *  - lugar: o do momento da própria imagem (mesmo parágrafo); senão o da imagem vizinha a até 2 parágrafos; senão o da
 *    parte do texto que contém o parágrafo; senão o `setting` da bíblia; senão nada.
 *  - roupa: a do momento de cena da própria imagem (mesmo parágrafo); senão a da imagem de cena (ou parte do texto) mais
 *    próxima, preferindo a anterior, com as MESMAS personagens presentes; senão nada. Imagem íntima não tem roupa
 *    própria: só herda a de uma cena vestida com as mesmas personagens (o prompt diz "roupa que ainda aparece", nunca vestir).
 * Histórias antigas/manuais (sem esses dados) devolvem objeto vazio.
 */
export function resolveEditLook(o: {
  paragraph: number;
  intimate: boolean;
  /** Nomes das personagens presentes na imagem (pickPresentPeople). */
  people: readonly string[];
  sources: readonly EditLookSource[];
  /** `setting` da bíblia da história. */
  setting?: string | null;
}): { outfit?: string; place?: string } {
  const sorted = [...o.sources].sort(byDistance(o.paragraph));
  const own = sorted.filter((s) => s.origin === "moment" && s.from === o.paragraph && s.to === o.paragraph);

  const place =
    own.find((s) => s.place && Boolean(s.intimate) === o.intimate)?.place ??
    own.find((s) => s.place)?.place ??
    sorted.find((s) => s.origin === "moment" && s.place && distance(s, o.paragraph)[0] <= EDIT_PLACE_NEIGHBOR_RANGE)?.place ??
    sorted.find((s) => s.origin === "part" && s.place && distance(s, o.paragraph)[0] === 0)?.place ??
    (o.setting?.trim() || undefined);

  const dressed = sorted.filter((s) => s.outfit && !s.intimate);
  const outfit =
    (o.intimate ? undefined : own.find((s) => s.outfit && !s.intimate)?.outfit) ??
    dressed.find((s) => sameCast(s.characters, o.people))?.outfit;

  return { ...(outfit ? { outfit } : {}), ...(place ? { place } : {}) };
}
