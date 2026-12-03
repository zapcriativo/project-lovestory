"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { isSessionOrphaned } from "@/lib/supabase/session";

export type FollowCharacterResult = { following: boolean; error?: "not_signed_in" | "session_expired" | "not_found" | "unknown" };

/**
 * Segue ou deixa de seguir uma personagem. Não ocupa vaga grátis nem mexe na biblioteca.
 * Usa a sessão da pessoa: o RLS só deixa seguir personagem visível e só nas próprias linhas.
 */
export async function toggleFollowCharacter(characterId: string): Promise<FollowCharacterResult> {
  const id = z.uuid().parse(characterId);
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return { following: false, error: "not_signed_in" };

  const { data: removed, error: deleteError } = await supabase
    .from("character_follows")
    .delete()
    .eq("user_id", userId)
    .eq("character_id", id)
    .select("character_id");
  if (deleteError) {
    if (await isSessionOrphaned(supabase, userId)) return { following: false, error: "session_expired" };
    return { following: false, error: "unknown" };
  }

  let following = false;
  if (!removed?.length) {
    const { error } = await supabase.from("character_follows").insert({ user_id: userId, character_id: id });
    // 23505: outra aba seguiu ao mesmo tempo, o resultado é o mesmo. Outro erro: personagem invisível ou inexistente.
    if (error && error.code !== "23505") {
      // Sessão órfã (conta apagada): o RLS/FK recusa; confere só neste caminho de erro.
      if (await isSessionOrphaned(supabase, userId)) return { following: false, error: "session_expired" };
      return { following: false, error: error.code === "42501" ? "not_found" : "unknown" };
    }
    following = true;
  }

  const { data: character } = await supabase.from("characters").select("slug").eq("id", id).maybeSingle();
  if (character) revalidatePath(`/personagem/${character.slug}`);
  revalidatePath("/descobrir");
  revalidatePath("/biblioteca");
  return { following };
}
