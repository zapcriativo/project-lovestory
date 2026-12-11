"use server";

import { eq, sql } from "drizzle-orm";
import { requireAdmin } from "@/lib/data";
import { withViewer } from "@/lib/db/client";
import { characters, story_characters } from "@/lib/db/schema";
import { groupDuplicateFirstNames, type DuplicateFirstName } from "@/lib/ai/names";

/**
 * Relatório SÓ DE LEITURA (admin): primeiros nomes repetidos entre personagens individuais (todas, inclusive rascunho),
 * mais repetidos primeiro. Não renomeia nada. `stories` = histórias ligadas direto à personagem (qualquer status).
 */
export async function listDuplicateCharacterNames(): Promise<DuplicateFirstName[]> {
  const viewer = await requireAdmin();
  const rows = await withViewer(viewer.id, (tx) =>
    tx
      .select({ id: characters.id, name: characters.name, slug: characters.slug, status: characters.status, stories: sql<number>`count(${story_characters.story_id})::int` })
      .from(characters)
      .leftJoin(story_characters, eq(story_characters.character_id, characters.id))
      .where(eq(characters.kind, "individual"))
      .groupBy(characters.id),
  );
  return groupDuplicateFirstNames(rows);
}
