import "server-only";
import { inArray } from "drizzle-orm";
import type { Tx } from "@/lib/db/client";
import { character_members, story_characters } from "@/lib/db/schema";

/**
 * Para cada personagem, os ids das novelinhas ligadas a ela. Uma personagem individual
 * herda as novelinhas dos casais de que faz parte; um casal só tem as vinculadas a ele.
 * Não filtra por status: quem chama filtra pela consulta de novelinhas (e o RLS vale).
 */
export async function storyIdsByCharacter(tx: Tx, characterIds: string[]): Promise<Map<string, Set<string>>> {
  const result = new Map<string, Set<string>>(characterIds.map((id) => [id, new Set<string>()]));
  if (!characterIds.length) return result;

  const memberships = await tx
    .select({ couple_id: character_members.couple_id, member_id: character_members.member_id })
    .from(character_members)
    .where(inArray(character_members.member_id, characterIds));
  const couplesOf = new Map<string, string[]>();
  for (const m of memberships) couplesOf.set(m.member_id, [...(couplesOf.get(m.member_id) ?? []), m.couple_id]);

  const lookup = [...new Set([...characterIds, ...memberships.map((m) => m.couple_id)])];
  const links = await tx
    .select({ story_id: story_characters.story_id, character_id: story_characters.character_id })
    .from(story_characters)
    .where(inArray(story_characters.character_id, lookup));
  const direct = new Map<string, Set<string>>();
  for (const l of links) {
    if (!direct.has(l.character_id)) direct.set(l.character_id, new Set());
    direct.get(l.character_id)!.add(l.story_id);
  }

  for (const id of characterIds) {
    const set = result.get(id)!;
    for (const s of direct.get(id) ?? []) set.add(s);
    for (const couple of couplesOf.get(id) ?? []) for (const s of direct.get(couple) ?? []) set.add(s);
  }
  return result;
}
