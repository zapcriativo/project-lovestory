"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";

export type FollowResult = { ok: true; via: "free_slot" | "premium" } | { ok: false; error: "free_slots_full" | "unknown" };

export async function followStory(storyId: string): Promise<FollowResult> {
  const id = z.uuid().parse(storyId);
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("follow_story", { p_story: id });
  if (error) {
    return { ok: false, error: error.message.includes("free_slots_full") ? "free_slots_full" : "unknown" };
  }
  revalidatePath("/", "layout");
  return { ok: true, via: data };
}

export async function unfollowStory(storyId: string) {
  const id = z.uuid().parse(storyId);
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  if (!claims?.claims?.sub) return;
  await supabase.from("library_entries").delete().eq("story_id", id).eq("user_id", claims.claims.sub);
  revalidatePath("/", "layout");
}

const progressSchema = z.object({
  storyId: z.uuid(),
  chapterId: z.uuid(),
  position: z.number().min(0).max(1),
});

/** Salva capítulo e posição. Chamado com debounce pelo leitor. */
export async function saveProgress(input: z.infer<typeof progressSchema>) {
  const { storyId, chapterId, position } = progressSchema.parse(input);
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return;

  // Só registra progresso de capítulo que a pessoa consegue ler.
  const { data: canRead } = await supabase.rpc("can_read_chapter", { p_chapter: chapterId });
  if (!canRead) return;

  await supabase.from("reading_progress").upsert(
    { user_id: userId, story_id: storyId, chapter_id: chapterId, position: Math.round(position * 10000) / 10000, updated_at: new Date().toISOString() },
    { onConflict: "user_id,story_id" },
  );
}
