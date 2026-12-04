"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { pgErrorCode, withViewer } from "@/lib/db/client";
import { character_follows, characters } from "@/lib/db/schema";
import { getSessionUserId, isSessionOrphaned } from "@/lib/auth-session";

export type FollowCharacterResult = { following: boolean; error?: "not_signed_in" | "session_expired" | "not_found" | "unknown" };

/**
 * Segue ou deixa de seguir uma personagem. Não ocupa vaga grátis nem mexe na biblioteca.
 * Usa a sessão da pessoa: o RLS só deixa seguir personagem visível e só nas próprias linhas.
 */
export async function toggleFollowCharacter(characterId: string): Promise<FollowCharacterResult> {
  const id = z.uuid().parse(characterId);
  const userId = await getSessionUserId();
  if (!userId) return { following: false, error: "not_signed_in" };

  const state = { phase: "delete" as "delete" | "insert" };
  let result: { following: boolean; slug: string | null };
  try {
    // Tudo numa transação: apaga; se nada foi apagado, segue.
    result = await withViewer(userId, async (tx) => {
      const removed = await tx
        .delete(character_follows)
        .where(and(eq(character_follows.user_id, userId), eq(character_follows.character_id, id)))
        .returning({ character_id: character_follows.character_id });
      let following = false;
      if (!removed.length) {
        state.phase = "insert";
        await tx.insert(character_follows).values({ user_id: userId, character_id: id });
        following = true;
      }
      const [character] = await tx.select({ slug: characters.slug }).from(characters).where(eq(characters.id, id)).limit(1);
      return { following, slug: character?.slug ?? null };
    });
  } catch (error) {
    const code = pgErrorCode(error);
    // 23505: outra aba seguiu ao mesmo tempo, o resultado é o mesmo (a transação foi desfeita: nada a revalidar).
    if (state.phase === "insert" && code === "23505") return { following: true };
    // Sessão órfã (conta apagada): o RLS/FK recusa; confere só neste caminho de erro.
    if (await isSessionOrphaned(userId)) return { following: false, error: "session_expired" };
    if (state.phase === "delete") return { following: false, error: "unknown" };
    // Insert recusado: personagem invisível ou inexistente (RLS 42501).
    return { following: false, error: code === "42501" ? "not_found" : "unknown" };
  }

  if (result.slug) revalidatePath(`/personagem/${result.slug}`);
  revalidatePath("/descobrir");
  revalidatePath("/biblioteca");
  return { following: result.following };
}
