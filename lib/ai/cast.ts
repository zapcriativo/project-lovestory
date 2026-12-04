import { countryLabel } from "@/lib/format";
import type { Bible } from "@/lib/ai/prompts";

// Regras puras do elenco da geração: reaproveitar personagens existentes, criar as novas
// como rascunho e nunca aceitar menor de idade. Sem acesso a banco (testável).

export type CastStory = { title: string; synopsis: string };

/** Personagem individual já cadastrada, enviada à IA como contexto de continuidade. */
export type CastCharacter = {
  id: string;
  slug: string;
  name: string;
  age: number;
  origin: string | null;
  personality: string;
  visual: string;
  /** Até 3 novelinhas publicadas mais recentes (título + sinopse). */
  stories: CastStory[];
  /** Nome do casal escolhido no elenco do qual ela faz parte, se houver. */
  coupleName?: string | null;
};

type BibleCharacter = Bible["characters"][number];

export const MAX_CAST_STORIES = 3;
export const UNDERAGE_ERROR = "A IA criou personagem menor de idade; gere novamente.";

export function slugify(text: string, fallback = "novelinha") {
  return (
    text
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 60) || fallback
  );
}

/** Primeiro slug livre: `base`, `base-2`, `base-3`... */
export function nextFreeSlug(base: string, taken: ReadonlySet<string>) {
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) {
    const candidate = `${base}-${i}`;
    if (!taken.has(candidate)) return candidate;
  }
}

/** Texto do elenco existente que entra no prompt da bíblia. */
export function formatExistingCast(cast: CastCharacter[]): string {
  return cast
    .map((c) => {
      const origin = c.origin ? ` · origem: ${countryLabel(c.origin)}` : "";
      const couple = c.coupleName ? `\n  Faz parte do casal "${c.coupleName}": escreva como casal quando estiverem juntas.` : "";
      const stories = c.stories.length
        ? c.stories.map((s) => `    • "${s.title}" — ${s.synopsis.replace(/\s+/g, " ").trim()}`).join("\n")
        : "    • (ainda sem novelinhas publicadas)";
      return `- slug="${c.slug}" · ${c.name} · ${c.age} anos${origin}${couple}
  Personalidade: ${c.personality || "(não informada)"}
  Aparência (copie em "visual"): ${c.visual || "(não informada)"}
  Novelinhas anteriores:
${stories}`;
    })
    .join("\n");
}

export type CastAssignment =
  | { type: "existing"; character: CastCharacter; role: "protagonist" | "supporting" }
  | { type: "new"; character: BibleCharacter; role: "protagonist" | "supporting" };

/** Rejeita qualquer personagem sem idade adulta válida. */
export function assertAdultCharacters(characters: BibleCharacter[] | undefined) {
  for (const c of characters ?? []) {
    const age = Number(c.age);
    if (!Number.isFinite(age) || age < 18) throw new Error(UNDERAGE_ERROR);
  }
}

/**
 * Cruza as personagens da bíblia com o elenco escolhido.
 * - `existing_slug` do elenco → vira a personagem do banco (nome, idade e `visual` do banco);
 * - outro caso → personagem nova (rascunho);
 * - quem foi escolhido e a IA esqueceu → erro (a continuidade pediria essa personagem).
 * `characters` volta consolidado, para capas e cenas usarem o `visual` do banco.
 */
export function reconcileCast(bibleCharacters: BibleCharacter[], cast: CastCharacter[]) {
  assertAdultCharacters(bibleCharacters);
  const bySlug = new Map(cast.map((c) => [c.slug, c]));
  const used = new Set<string>();
  const assignments: CastAssignment[] = [];
  const characters: BibleCharacter[] = [];
  let protagonists = 0;

  const roleFor = (preferred: boolean) => {
    if (preferred || protagonists < 2) {
      protagonists++;
      return "protagonist" as const;
    }
    return "supporting" as const;
  };

  for (const c of bibleCharacters) {
    const existing = c.existing_slug ? bySlug.get(c.existing_slug) : undefined;
    if (existing && !used.has(existing.slug)) {
      used.add(existing.slug);
      assignments.push({ type: "existing", character: existing, role: roleFor(true) });
      characters.push({ ...c, name: existing.name, age: existing.age, visual: existing.visual || c.visual, existing_slug: existing.slug });
    } else {
      assignments.push({ type: "new", character: { ...c, existing_slug: null }, role: roleFor(false) });
      characters.push({ ...c, existing_slug: null });
    }
  }

  const missing = cast.filter((c) => !used.has(c.slug));
  if (missing.length) {
    throw new Error(`A IA não incluiu ${missing.map((m) => m.name).join(", ")} no elenco; gere novamente.`);
  }
  return { assignments, characters };
}

const foldName = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

/**
 * Avatar (caminho) de cada participante da cena, na ordem de `names`, para a imagem base do Qwen. Casa pelo NOME
 * COMPLETO; só cai no primeiro nome quando ele identifica uma única personagem (e nenhum outro participante
 * disputa o mesmo primeiro nome). Ambíguo (duas personagens com o mesmo nome ou primeiro nome), sem avatar ou o
 * mesmo avatar para duas pessoas: devolve null — a cena vai ao Seedream em vez de usar a foto errada.
 */
export function matchAvatarPaths(rows: readonly { name: string; avatar_path: string | null }[], names: readonly string[]): string[] | null {
  if (!names.length) return null;
  const firstOf = (n: string) => foldName(n).split(/\s+/)[0];
  const out: string[] = [];
  for (const name of names) {
    const key = foldName(name);
    const exact = rows.filter((r) => foldName(r.name) === key);
    let row: { avatar_path: string | null } | undefined;
    if (exact.length === 1) row = exact[0];
    else if (exact.length === 0) {
      const sameFirst = rows.filter((r) => firstOf(r.name) === firstOf(name));
      const rivals = names.filter((n) => n !== name && firstOf(n) === firstOf(name));
      if (sameFirst.length === 1 && !rivals.length) row = sameFirst[0];
    }
    if (!row?.avatar_path) return null;
    out.push(row.avatar_path);
  }
  return new Set(out).size === out.length ? out : null;
}
