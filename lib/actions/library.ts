"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import { isSessionOrphaned } from "@/lib/supabase/session";

// Biblioteca (salvar história) e progresso. Sessão da pessoa: o RLS só aceita as próprias linhas e
// histórias que ela enxerga. Não há mais vagas grátis: salvar não muda o que se pode ler.
//
// "session_expired": o token ainda é válido, mas a conta/perfil não existe mais (sessão órfã, ex.: conta
// apagada com a aba aberta). Só é checado quando a escrita falha ou não afeta nada. O front-end leva a
// pessoa para /auth/sair (limpa os cookies e vai para /entrar).

export type FollowResult = { ok: true } | { ok: false; error: "not_signed_in" | "session_expired" | "not_found" | "unknown" };

/** Salva a história na biblioteca (idempotente). */
export async function followStory(storyId: string): Promise<FollowResult> {
  const id = z.uuid().parse(storyId);
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return { ok: false, error: "not_signed_in" };
  const { error } = await supabase.from("library_entries").insert({ user_id: userId, story_id: id });
  // 23505: já estava salva. 42501: RLS (história invisível ou inexistente). 23503: perfil não existe mais.
  if (error && error.code !== "23505") {
    if (await isSessionOrphaned(supabase, userId)) return { ok: false, error: "session_expired" };
    return { ok: false, error: error.code === "42501" ? "not_found" : "unknown" };
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

export type UnfollowResult = { ok: true } | { ok: false; error: "not_signed_in" | "session_expired" | "unknown" };

/** Tira a história da biblioteca (idempotente: se já não estava, ok). */
export async function unfollowStory(storyId: string): Promise<UnfollowResult> {
  const id = z.uuid().parse(storyId);
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return { ok: false, error: "not_signed_in" };
  const { data: removed, error } = await supabase
    .from("library_entries")
    .delete()
    .eq("story_id", id)
    .eq("user_id", userId)
    .select("story_id");
  // Nada apagado é normal (já tinha saído); só então vale conferir se a conta ainda existe.
  if ((error || !removed?.length) && (await isSessionOrphaned(supabase, userId))) return { ok: false, error: "session_expired" };
  if (error) return { ok: false, error: "unknown" };
  revalidatePath("/", "layout");
  return { ok: true };
}

const progressSchema = z
  .object({
    storyId: z.uuid(),
    /** Fração lida do TEXTO COMPLETO (0–1). Na amostra, converta com samplePositionToFull (lib/access.ts). */
    position: z.number().min(0).max(1).optional(),
    /** Segundos ouvidos da narração. */
    audioSeconds: z.number().min(0).max(24 * 3600).optional(),
  })
  .refine((v) => v.position !== undefined || v.audioSeconds !== undefined, "Informe position ou audioSeconds.");

export type SaveProgressResult = { ok: true } | { ok: false; error: "invalid" | "not_signed_in" | "session_expired" | "not_allowed" };

/**
 * Salva onde a pessoa parou (leitura e/ou escuta). Chamado com debounce pelo leitor/player.
 * Só o que vier é atualizado (mandar só `audioSeconds` não zera a leitura).
 */
export async function saveProgress(input: { storyId: string; position?: number; audioSeconds?: number }): Promise<SaveProgressResult> {
  const parsed = progressSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { storyId, position, audioSeconds } = parsed.data;
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return { ok: false, error: "not_signed_in" };

  const row = {
    user_id: userId,
    story_id: storyId,
    updated_at: new Date().toISOString(),
    ...(position !== undefined ? { position: Math.round(position * 10000) / 10000 } : {}),
    ...(audioSeconds !== undefined ? { audio_seconds: Math.round(audioSeconds * 100) / 100 } : {}),
  };
  // RLS: só da própria pessoa e de história que ela enxerga (amostra ou completa).
  const { error } = await supabase.from("reading_progress").upsert(row, { onConflict: "user_id,story_id" });
  if (error) {
    if (await isSessionOrphaned(supabase, userId)) return { ok: false, error: "session_expired" };
    return { ok: false, error: "not_allowed" };
  }
  return { ok: true };
}
