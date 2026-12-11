// Variedade de nomes das personagens criadas pela IA. Regras puras (sem banco, sem IA), testáveis.
// O pipeline busca os nomes em uso, injeta o bloco na bíblia, valida a resposta e, se preciso, pede uma correção.

const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/\s+/g, " ").trim();

/** Primeiro nome normalizado (minúsculas, sem acento): "Étienne Moreau" → "etienne". */
export function normalizeFirstName(name: string): string {
  return fold(String(name ?? "")).split(" ")[0] ?? "";
}

/** Nome completo normalizado. */
export function normalizeFullName(name: string): string {
  return fold(String(name ?? ""));
}

/** Sobrenome normalizado (última palavra, só quando há 2 ou mais): "Ana Souza Lima" → "lima"; "Ana" → "". */
export function normalizeSurname(name: string): string {
  const parts = fold(String(name ?? "")).split(" ").filter(Boolean);
  return parts.length >= 2 ? parts[parts.length - 1] : "";
}

/** Inicial normalizada ("Étienne" → "e"). */
export function normalizeInitial(name: string): string {
  return normalizeFirstName(name).charAt(0);
}

export type NameCount = { name: string; count: number };
export type NamesInUse = { firsts: NameCount[]; surnames: NameCount[] };

function tally(entries: { key: string; display: string }[]): NameCount[] {
  const map = new Map<string, { counts: Map<string, number>; total: number }>();
  for (const { key, display } of entries) {
    if (!key) continue;
    const slot = map.get(key) ?? { counts: new Map<string, number>(), total: 0 };
    slot.total++;
    slot.counts.set(display, (slot.counts.get(display) ?? 0) + 1);
    map.set(key, slot);
  }
  return [...map.values()]
    .map((s) => ({ name: [...s.counts.entries()].sort((a, b) => b[1] - a[1])[0][0], count: s.total }))
    .sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, "pt-BR"));
}

const cleanDisplay = (s: string) => String(s ?? "").replace(/\s+/g, " ").trim();

/**
 * Frequência de primeiros nomes e sobrenomes entre os nomes completos já usados (personagens individuais, também
 * rascunho) e as assinaturas dos contos anônimos (`signatures`, só entram nos primeiros nomes e sobrenomes).
 */
export function countNamesInUse(rows: readonly { name: string }[], signatures: readonly string[] = []): NamesInUse {
  const all = [...rows.map((r) => cleanDisplay(r.name)), ...signatures.map(cleanDisplay)].filter(Boolean);
  const firsts = tally(all.map((n) => ({ key: normalizeFirstName(n), display: n.split(" ")[0] })));
  const surnames = tally(
    all
      .filter((n) => n.includes(" "))
      .map((n) => ({ key: normalizeSurname(n), display: n.split(" ").slice(-1)[0] })),
  );
  return { firsts, surnames };
}

export const NAMES_IN_USE_MAX_FIRST = 150;
export const NAMES_IN_USE_MAX_SURNAMES = 60;

/**
 * Bloco da bíblia com os nomes já usados no catálogo (mais frequentes primeiro, compactos numa linha) e a regra de
 * variedade. Vazio quando o catálogo ainda não tem nomes (a regra de variedade dentro da história continua valendo).
 */
export function namesInUseBlock(inUse: NamesInUse, limits: { first?: number; surnames?: number } = {}): string {
  const first = inUse.firsts.slice(0, limits.first ?? NAMES_IN_USE_MAX_FIRST);
  const sur = inUse.surnames.slice(0, limits.surnames ?? NAMES_IN_USE_MAX_SURNAMES);
  const used = first.length
    ? `\nNOMES JÁ USADOS NO CATÁLOGO (não repita o primeiro nome nem o sobrenome de nenhum deles em personagem NOVA; vale também para a assinatura do conto anônimo):
Primeiros nomes (mais usados primeiro): ${first.map((n) => n.name).join(", ")}.${sur.length ? `\nSobrenomes: ${sur.map((n) => n.name).join(", ")}.` : ""}`
    : "";
  return `${used}
Variedade de nomes (personagens NOVAS; não se aplica às do elenco existente, que mantêm o nome):
- Use nome completo (nome + sobrenome) próprio e distinto para cada personagem da história; nenhuma inicial repetida entre as personagens da mesma história (contando o elenco existente); varie sonoridade e tamanho dos nomes.
- Evite os nomes "padrão" que a IA repete (Bruna, Caio, Renata, Marina, Clara, Rafael, Tomás, Helena, Lucas, Júlia, Ana, Pedro e semelhantes) e sobrenomes genéricos.
- Escolha nomes coerentes com a origem/país das personagens, com a cidade do cenário, com a ÉPOCA da história (em época passada, nomes daquele tempo e lugar, como Mathilde, Étienne, Giulia, Constança), com a idade e com a classe social.
- Vale em qualquer idioma e em 1ª pessoa/conto anônimo: nomes realistas do lugar, nunca de pessoa real famosa.`;
}

export type NameConflict = {
  /** Posição em `newChars`. */
  index: number;
  name: string;
  reasons: ("existing" | "duplicate" | "initial")[];
};

/**
 * Conflitos de nome das personagens NOVAS de uma bíblia:
 * - "existing": o primeiro nome já existe no catálogo (`existing`);
 * - "duplicate": outra personagem da história (nova antes dela, ou do elenco em `cast`) tem o mesmo primeiro nome;
 * - "initial": a inicial já foi usada por outra personagem da história.
 * O elenco existente (`cast`) NUNCA é marcado: mantém o nome e só reserva primeiro nome e inicial. Quem vem antes na
 * lista ganha o nome; só a seguinte é marcada.
 */
export function findNameConflicts(
  newChars: readonly { name: string }[],
  existing: readonly { name: string }[],
  cast: readonly { name: string }[] = [],
): NameConflict[] {
  const catalog = new Set(existing.map((c) => normalizeFirstName(c.name)).filter(Boolean));
  const takenFirst = new Set(cast.map((c) => normalizeFirstName(c.name)).filter(Boolean));
  const takenInitial = new Set(cast.map((c) => normalizeInitial(c.name)).filter(Boolean));
  const out: NameConflict[] = [];
  newChars.forEach((c, index) => {
    const first = normalizeFirstName(c.name);
    const initial = normalizeInitial(c.name);
    const reasons: NameConflict["reasons"] = [];
    if (first && catalog.has(first)) reasons.push("existing");
    if (first && takenFirst.has(first)) reasons.push("duplicate");
    else if (initial && takenInitial.has(initial)) reasons.push("initial");
    if (reasons.length) out.push({ index, name: c.name, reasons });
    // Mesmo conflitante, o nome entra como ocupado até ser trocado (a correção é validada de novo).
    if (first) takenFirst.add(first);
    if (initial) takenInitial.add(initial);
  });
  return out;
}

/** A assinatura do conto anônimo repete primeiro nome do catálogo (personagens ou outras assinaturas) ou de personagem da história? */
export function signatureConflicts(signatureName: string, existing: readonly { name: string }[], inStory: readonly { name: string }[] = []): boolean {
  const first = normalizeFirstName(signatureName);
  if (!first) return false;
  return [...existing, ...inStory].some((c) => normalizeFirstName(c.name) === first);
}

// --- Aplicar a troca de nomes na bíblia ----------------------------------------------------------------------------

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wordRe = (s: string) => new RegExp(`(?<![\\p{L}\\p{N}])${escapeRe(s)}(?![\\p{L}\\p{N}])`, "gu");

export type Rename = { from: string; to: string };

/**
 * Troca nomes em um texto: nome completo, depois primeiro nome e, quando é exclusivo (`surnameSafe`), o sobrenome
 * sozinho. Por marcadores, para trocas cruzadas (A→B e B→A) não se atropelarem. Só palavras inteiras.
 */
export function renameInText(text: string, renames: readonly (Rename & { surnameSafe?: boolean })[]): string {
  if (!text) return text;
  let out = text;
  const swaps: { token: string; to: string }[] = [];
  const stash = (re: RegExp, to: string) => {
    const token = `\uE000${swaps.length}\uE001`;
    swaps.push({ token, to });
    out = out.replace(re, token);
  };
  for (const r of renames) {
    const fromFirst = r.from.split(/\s+/)[0];
    const toFirst = r.to.split(/\s+/)[0];
    const fromParts = r.from.split(/\s+/);
    const toParts = r.to.split(/\s+/);
    stash(wordRe(r.from), r.to);
    if (fromFirst) stash(wordRe(fromFirst), toFirst);
    if (r.surnameSafe && fromParts.length >= 2 && toParts.length >= 2) {
      stash(wordRe(fromParts[fromParts.length - 1]), toParts[toParts.length - 1]);
    }
  }
  return out.replace(/\uE000(\d+)\uE001/g, (m, d: string) => swaps[Number(d)]?.to ?? m);
}

/** Aplica as trocas em todos os textos da bíblia (título, chamada, sinopse, cenário, roteiro, personagens, capa) e no narrador. A assinatura não entra. */
export function applyRenamesToBible<T extends { characters: { name: string; description?: string; visual?: string }[]; parts: { outline: string }[]; narrator?: string }>(
  bible: T,
  renames: readonly Rename[],
): T {
  if (!renames.length) return bible;
  const surnameCount = new Map<string, number>();
  for (const c of bible.characters) {
    const s = normalizeSurname(c.name);
    if (s) surnameCount.set(s, (surnameCount.get(s) ?? 0) + 1);
  }
  const rich = renames.map((r) => ({ ...r, surnameSafe: (surnameCount.get(normalizeSurname(r.from)) ?? 0) === 1 }));
  const fix = (s: unknown) => (typeof s === "string" ? renameInText(s, rich) : s);
  const b = bible as unknown as Record<string, unknown>;
  for (const key of ["title", "subtitle", "synopsis", "setting", "tone", "cover_brief", "cover_alt"]) {
    if (key in b) b[key] = fix(b[key]);
  }
  bible.parts = bible.parts.map((p) => ({ ...p, outline: fix(p.outline) as string }));
  const renamed = new Map(renames.map((r) => [normalizeFullName(r.from), r.to]));
  bible.characters = bible.characters.map((c) => ({
    ...c,
    name: renamed.get(normalizeFullName(c.name)) ?? c.name,
    description: c.description !== undefined ? (fix(c.description) as string) : c.description,
    visual: c.visual !== undefined ? (fix(c.visual) as string) : c.visual,
  }));
  if (bible.narrator) bible.narrator = renamed.get(normalizeFullName(bible.narrator)) ?? bible.narrator;
  return bible;
}

// --- Pedido de correção (uma chamada barata de texto) --------------------------------------------------------------

export const nameFixSchema = {
  name: "nomes_corrigidos",
  schema: {
    type: "object",
    additionalProperties: false,
    required: ["names", "signature"],
    properties: {
      names: {
        type: "array",
        items: {
          type: "object",
          additionalProperties: false,
          required: ["old", "new"],
          properties: { old: { type: "string" }, new: { type: "string" } },
        },
      },
      signature: { type: "string" },
    },
  },
} as const;

export type NameFixInput = {
  conflicts: { name: string; age: number; description: string }[];
  /** Quando a assinatura do conto anônimo precisa de outro nome. */
  signatureName?: string;
  setting: string;
  language: string;
  /** Nomes proibidos: catálogo (mais usados) + as demais personagens da história. */
  forbiddenFirstNames: string[];
  keepNames: string[];
  era?: string;
};

export function nameFixPrompt(input: NameFixInput) {
  const list = input.conflicts.map((c) => `- ${c.name} (${c.age} anos): ${c.description.slice(0, 220)}`).join("\n");
  return [
    {
      role: "system" as const,
      content: `Você escolhe nomes de personagens fictícias adultas para histórias. Responda somente com JSON válido no formato pedido.`,
    },
    {
      role: "user" as const,
      content: `Estas personagens NOVAS precisam de outro nome completo (nome + sobrenome), porque o atual repete um nome já usado no catálogo ou na própria história:
${list}
${input.signatureName ? `\nA assinatura do conto anônimo ("${input.signatureName}") também precisa de outro nome fictício (só o nome, como "Sidney").` : ""}
Cenário: ${input.setting}.${input.era ? `\nÉpoca: ${input.era}.` : ""}
Idioma da história: ${input.language}.

Regras:
- Nome completo coerente com a origem/país, a cidade do cenário, a época, a idade e a classe social de cada personagem; realista, nunca de pessoa real famosa.
- NÃO use nenhum destes primeiros nomes (já em uso): ${input.forbiddenFirstNames.join(", ") || "(nenhum)"}.
- Também não repita o primeiro nome nem a inicial destas personagens que ficam: ${input.keepNames.join(", ") || "(nenhuma)"}; e use iniciais diferentes entre os novos nomes.
- Evite nomes "padrão" de IA (Bruna, Caio, Renata, Marina, Clara, Rafael, Tomás, Helena, Lucas, Júlia, Ana, Pedro).

Devolva JSON: {"names": [{"old": "<nome atual exato>", "new": "<novo nome completo>"}], "signature": "<novo nome da assinatura ou vazio>"}.`,
    },
  ];
}

/** Lê a resposta de correção; ignora pares inválidos (sem nome atual conhecido, igual ao atual ou sem sobrenome). */
export function parseNameFix(raw: unknown, known: readonly string[]): { renames: Rename[]; signature: string } {
  const obj = (raw && typeof raw === "object" ? raw : {}) as { names?: unknown; signature?: unknown };
  const byKey = new Map(known.map((k) => [normalizeFullName(k), k]));
  const renames: Rename[] = [];
  const seenTo = new Set<string>();
  for (const item of Array.isArray(obj.names) ? obj.names : []) {
    const it = (item ?? {}) as { old?: unknown; new?: unknown };
    const from = byKey.get(normalizeFullName(String(it.old ?? "")));
    const to = cleanDisplay(String(it.new ?? "")).replace(/^["“”'«»]+|["“”'«»]+$/g, "").slice(0, 80);
    if (!from || !to || normalizeFullName(from) === normalizeFullName(to)) continue;
    if (seenTo.has(normalizeFullName(to))) continue;
    seenTo.add(normalizeFullName(to));
    renames.push({ from, to });
  }
  const signature = cleanDisplay(String(obj.signature ?? "")).replace(/^["“”'«»]+|["“”'«»]+$/g, "").slice(0, 60);
  return { renames, signature };
}

// --- Relatório de duplicatas (só leitura) --------------------------------------------------------------------------

export type DuplicateFirstName = {
  firstName: string;
  count: number;
  characters: { id: string; name: string; slug: string; status: string; stories: number }[];
};

/** Agrupa personagens pelo primeiro nome normalizado e devolve só os repetidos (2+), mais repetidos primeiro. Pura. */
export function groupDuplicateFirstNames(rows: readonly { id: string; name: string; slug: string; status: string; stories: number }[]): DuplicateFirstName[] {
  const groups = new Map<string, typeof rows[number][]>();
  for (const r of rows) {
    const key = normalizeFirstName(r.name);
    if (!key) continue;
    groups.set(key, [...(groups.get(key) ?? []), r]);
  }
  return [...groups.values()]
    .filter((g) => g.length > 1)
    .map((g) => ({
      firstName: g[0].name.split(/\s+/)[0],
      count: g.length,
      characters: [...g].sort((a, b) => b.stories - a.stories || a.name.localeCompare(b.name, "pt-BR")),
    }))
    .sort((a, b) => b.count - a.count || a.firstName.localeCompare(b.firstName, "pt-BR"));
}
