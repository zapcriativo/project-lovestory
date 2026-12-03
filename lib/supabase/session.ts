import "server-only";
import type { createClient } from "@/lib/supabase/server";

type ServerClient = Awaited<ReturnType<typeof createClient>>;

/**
 * Sessão órfã: o JWT ainda é válido (getClaims não consulta o Auth), mas a conta/perfil foi apagado.
 * Use só depois que uma escrita falhar (FK/RLS) ou não afetar nada — no caminho feliz não custa nada.
 * O perfil some junto com o usuário (on delete cascade); erro na consulta não conta como sessão órfã.
 */
export async function isSessionOrphaned(supabase: ServerClient, userId: string): Promise<boolean> {
  const { data, error } = await supabase.from("profiles").select("id").eq("id", userId).maybeSingle();
  return !error && !data;
}
