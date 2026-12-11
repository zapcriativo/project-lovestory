"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { pgErrorCode, withViewer } from "@/lib/db/client";
import { library_entries, reading_progress } from "@/lib/db/schema";
import { getSessionUserId, isSessionOrphaned } from "@/lib/auth-session";

// Biblioteca (salvar história) e progresso. Sessão da pessoa: o RLS só aceita as próprias linhas e
// histórias que ela enxerga. Não há mais vagas grátis: salvar não muda o que se pode ler.
//
// "session_expired": o token ainda é válido, mas a conta/perfil não existe mais (sessão órfã, ex.: conta
// apagada com a aba aberta). Só é checado quando a escrita falha ou não afeta nada. O front-end leva a
// pessoa para /auth/sair (limpa os cookies e volta à home com o pop-up de login).

export type FollowResult = { ok: true } | { ok: false; error: "not_signed_in" | "session_expired" | "not_found" | "unknown" };

/** Salva a história na biblioteca (idempotente). */
export async function followStory(storyId: string): Promise<FollowResult> {
  const id = z.uuid().parse(storyId);
  const userId = await getSessionUserId();
  if (!userId) return { ok: false, error: "not_signed_in" };
  try {
    await withViewer(userId, (tx) => tx.insert(library_entries).values({ user_id: userId, story_id: id }));
  } catch (error) {
    // 23505: já estava salva (ok). 42501: RLS (história invisível ou inexistente). 23503: perfil não existe mais.
    const code = pgErrorCode(error);
    if (code !== "23505") {
      if (await isSessionOrphaned(userId)) return { ok: false, error: "session_expired" };
      return { ok: false, error: code === "42501" ? "not_found" : "unknown" };
    }
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

export type UnfollowResult = { ok: true } | { ok: false; error: "not_signed_in" | "session_expired" | "unknown" };

/** Tira a história da biblioteca (idempotente: se já não estava, ok). */
export async function unfollowStory(storyId: string): Promise<UnfollowResult> {
  const id = z.uuid().parse(storyId);
  const userId = await getSessionUserId();
  if (!userId) return { ok: false, error: "not_signed_in" };
  let removed: { story_id: string }[] = [];
  let failed = false;
  try {
    removed = await withViewer(userId, (tx) =>
      tx
        .delete(library_entries)
        .where(and(eq(library_entries.story_id, id), eq(library_entries.user_id, userId)))
        .returning({ story_id: library_entries.story_id }),
    );
  } catch {
    failed = true;
  }
  // Nada apagado é normal (já tinha saído); só então vale conferir se a conta ainda existe.
  if ((failed || !removed.length) && (await isSessionOrphaned(userId))) return { ok: false, error: "session_expired" };
  if (failed) return { ok: false, error: "unknown" };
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
    /**
     * Idioma da narração a que `audioSeconds` se refere (código de `languages`). Omitido junto com `audioSeconds` =
     * a narração do idioma original da história. Só vale com `audioSeconds`.
     */
    audioLanguage: z.string().regex(/^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/).max(35).optional(),
  })
  .refine((v) => v.position !== undefined || v.audioSeconds !== undefined, "Informe position ou audioSeconds.");

export type SaveProgressResult = { ok: true } | { ok: false; error: "invalid" | "not_signed_in" | "session_expired" | "not_allowed" };

/**
 * Salva onde a pessoa parou (leitura e/ou escuta). Chamado com debounce pelo leitor/player.
 * Só o que vier é atualizado (mandar só `audioSeconds` não zera a leitura). `position` é a fração do texto e vale em qualquer
 * idioma; `audioSeconds` vai com o `audioLanguage` da narração que está tocando (idioma desconhecido: "invalid"/"not_allowed").
 */
export async function saveProgress(input: { storyId: string; position?: number; audioSeconds?: number; audioLanguage?: string }): Promise<SaveProgressResult> {
  const parsed = progressSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "invalid" };
  const { storyId, position, audioSeconds, audioLanguage } = parsed.data;
  const userId = await getSessionUserId();
  if (!userId) return { ok: false, error: "not_signed_in" };

  // numeric vem como string no Drizzle. Só o que veio é atualizado em caso de conflito.
  const changes = {
    updated_at: new Date().toISOString(),
    ...(position !== undefined ? { position: String(Math.round(position * 10000) / 10000) } : {}),
    // `audio_seconds` só vale na narração do mesmo idioma: grava junto o idioma dela (nulo = a do idioma original).
    ...(audioSeconds !== undefined ? { audio_seconds: String(Math.round(audioSeconds * 100) / 100), audio_language: audioLanguage ?? null } : {}),
  };
  try {
    // RLS: só da própria pessoa e de história que ela enxerga (amostra ou completa).
    await withViewer(userId, (tx) =>
      tx
        .insert(reading_progress)
        .values({ user_id: userId, story_id: storyId, ...changes })
        .onConflictDoUpdate({ target: [reading_progress.user_id, reading_progress.story_id], set: changes }),
    );
  } catch {
    if (await isSessionOrphaned(userId)) return { ok: false, error: "session_expired" };
    return { ok: false, error: "not_allowed" };
  }
  return { ok: true };
}
