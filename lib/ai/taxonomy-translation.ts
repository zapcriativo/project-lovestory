import "server-only";
import { sql } from "drizzle-orm";
import type { Tx } from "@/lib/db/client";

// Traduções de taxonomia (categoria, série, personagem, tag): campos de cada tipo, leitura do original e gravação.
// Identificadores SQL vêm só desta tabela fixa (nunca de entrada de usuária).

export const TAXONOMY_KINDS = ["category", "series", "character", "tag"] as const;
export type TaxonomyKind = (typeof TAXONOMY_KINDS)[number];

type Config = {
  /** Tabela do original e a de traduções. */
  base: string;
  translations: string;
  fk: string;
  /** Campos editáveis da tradução (coluna igual nas duas tabelas, salvo `sourceOf`). */
  fields: readonly string[];
  /** Campos que a IA traduz (nome de personagem fica de fora: é nome próprio). */
  aiFields: readonly string[];
  /** Campos obrigatórios na tradução manual (vazio não vale). */
  required: readonly string[];
  /** Coluna do original que alimenta cada campo (padrão: mesma). */
  sourceOf?: Readonly<Record<string, string>>;
  /** Frase de contexto para a IA. */
  context: string;
};

export const TAXONOMY_CONFIG: Readonly<Record<TaxonomyKind, Config>> = {
  category: {
    base: "categories",
    translations: "category_translations",
    fk: "category_id",
    fields: ["name", "description", "cover_alt"],
    aiFields: ["name", "description", "cover_alt"],
    required: ["name"],
    context: "Nome, descrição e texto alternativo da capa de uma categoria (tema) de um catálogo de histórias eróticas para adultos.",
  },
  series: {
    base: "series",
    translations: "series_translations",
    fk: "series_id",
    fields: ["title", "synopsis", "cover_alt"],
    aiFields: ["title", "synopsis", "cover_alt"],
    required: ["title"],
    context: "Título, sinopse e texto alternativo da capa de uma série de histórias eróticas para adultos.",
  },
  character: {
    base: "characters",
    translations: "character_translations",
    fk: "character_id",
    fields: ["name", "bio", "avatar_alt"],
    aiFields: ["bio", "avatar_alt"],
    required: [],
    context: "Biografia e texto alternativo do avatar de uma personagem fictícia adulta de histórias eróticas. Nomes próprios não se traduzem.",
  },
  tag: {
    base: "tags",
    translations: "tag_translations",
    fk: "tag_id",
    fields: ["name"],
    aiFields: ["name"],
    required: ["name"],
    context: "Nome curto de uma tag de um catálogo de histórias eróticas para adultos.",
  },
};

const id = (name: string) => sql.identifier(name);

/** Campos do original (null onde a coluna é nula), ou null se o registro não existe. */
export async function readTaxonomySource(tx: Tx, kind: TaxonomyKind, rowId: string): Promise<Record<string, string> | null> {
  const c = TAXONOMY_CONFIG[kind];
  const cols = sql.join(c.fields.map((f) => sql`${id(f)}::text as ${id(f)}`), sql`, `);
  const { rows } = await tx.execute<Record<string, string | null>>(sql`select ${cols} from ${id("public")}.${id(c.base)} where id = ${rowId}::uuid`);
  const row = rows[0];
  if (!row) return null;
  return Object.fromEntries(c.fields.map((f) => [f, row[f] ?? ""]));
}

/** Traduções existentes (campos preenchidos) por idioma. */
export async function readTaxonomyTranslations(tx: Tx, kind: TaxonomyKind, rowId: string): Promise<Map<string, Record<string, string>>> {
  const c = TAXONOMY_CONFIG[kind];
  const cols = sql.join(c.fields.map((f) => sql`${id(f)}::text as ${id(f)}`), sql`, `);
  const { rows } = await tx.execute<Record<string, string | null>>(sql`select language, ${cols} from ${id("public")}.${id(c.translations)} where ${id(c.fk)} = ${rowId}::uuid`);
  return new Map(rows.map((r) => [String(r.language), Object.fromEntries(c.fields.map((f) => [f, r[f] ?? ""]))]));
}

/** Grava (upsert) os campos informados da tradução; os demais ficam como estão. */
export async function writeTaxonomyTranslation(tx: Tx, kind: TaxonomyKind, rowId: string, language: string, values: Record<string, string>) {
  const c = TAXONOMY_CONFIG[kind];
  const entries = c.fields.filter((f) => f in values).map((f) => [f, values[f]] as const);
  if (!entries.length) return;
  const nullable = new Set(["cover_alt", "avatar_alt", "name"]);
  const cell = (f: string, v: string) => (nullable.has(f) && !v.trim() ? null : v);
  const colList = sql.join([id(c.fk), id("language"), ...entries.map(([f]) => id(f))], sql`, `);
  const valList = sql.join([sql`${rowId}::uuid`, sql`${language}`, ...entries.map(([f, v]) => sql`${cell(f, v)}`)], sql`, `);
  const setList = sql.join([...entries.map(([f]) => sql`${id(f)} = excluded.${id(f)}`), sql`updated_at = now()`], sql`, `);
  await tx.execute(
    sql`insert into ${id("public")}.${id(c.translations)} (${colList}) values (${valList}) on conflict (${id(c.fk)}, ${id("language")}) do update set ${setList}`,
  );
}

export async function removeTaxonomyTranslation(tx: Tx, kind: TaxonomyKind, rowId: string, language: string): Promise<number> {
  const c = TAXONOMY_CONFIG[kind];
  const { rows } = await tx.execute(sql`delete from ${id("public")}.${id(c.translations)} where ${id(c.fk)} = ${rowId}::uuid and language = ${language} returning 1`);
  return rows.length;
}
