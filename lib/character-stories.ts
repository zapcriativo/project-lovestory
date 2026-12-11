import "server-only";
import { inArray } from "drizzle-orm";
import type { Tx } from "@/lib/db/client";
import { character_members, story_characters } from "@/lib/db/schema";

/**
 * Para cada personagem, os ids dos casais de que ela faz parte (só individuais têm; casal devolve lista vazia).
 * Base de "o que a individual herda do casal": novelinhas (storyIdsByCharacter) e séries cujo dono é o casal.
 */
export async function couplesOfMembers(tx: Tx, characterIds: string[]): Promise<Map<string, string[]>> {
  const result = new Map<string, string[]>(characterIds.map((id) => [id, []]));
  if (!characterIds.length) return result;
  const memberships = await tx
    .select({ couple_id: character_members.couple_id, member_id: character_members.member_id })
    .from(character_members)
    .where(inArray(character_members.member_id, characterIds));
  for (const m of memberships) result.get(m.member_id)!.push(m.couple_id);
  return result;
}

/**
 * Para cada personagem, os ids das novelinhas ligadas a ela. Uma personagem individual
 * herda as novelinhas dos casais de que faz parte; um casal só tem as vinculadas a ele.
 * Não filtra por status: quem chama filtra pela consulta de novelinhas (e o RLS vale).
 */
export async function storyIdsByCharacter(tx: Tx, characterIds: string[]): Promise<Map<string, Set<string>>> {
  const result = new Map<string, Set<string>>(characterIds.map((id) => [id, new Set<string>()]));
  if (!characterIds.length) return result;

  const couplesOf = await couplesOfMembers(tx, characterIds);

  const lookup = [...new Set([...characterIds, ...[...couplesOf.values()].flat()])];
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

/**
 * Ids das personagens com ao menos uma história de `wantedStoryIds` (ex.: lançadas no idioma e com certa tag), dado o
 * mapa de `storyIdsByCharacter` (individual herda as histórias dos casais de que faz parte; casal só as dele). Pura.
 */
export function characterIdsWithAnyStory(byCharacter: ReadonlyMap<string, ReadonlySet<string>>, wantedStoryIds: ReadonlySet<string>): Set<string> {
  const result = new Set<string>();
  if (!wantedStoryIds.size) return result;
  for (const [characterId, stories] of byCharacter) {
    for (const id of stories) {
      if (wantedStoryIds.has(id)) {
        result.add(characterId);
        break;
      }
    }
  }
  return result;
}
