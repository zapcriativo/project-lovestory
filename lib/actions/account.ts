"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { withViewer } from "@/lib/db/client";
import { profiles } from "@/lib/db/schema";
import { getSessionUserId } from "@/lib/auth-session";
import type { FormState } from "@/lib/actions/auth";

export async function updateDisplayName(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = z.string().trim().min(2).max(40).safeParse(formData.get("display_name"));
  if (!parsed.success) return { error: "Use entre 2 e 40 caracteres." };

  const userId = await getSessionUserId();
  if (!userId) return { error: "Sessão expirada. Entre novamente." };

  let updated: { id: string }[];
  try {
    updated = await withViewer(userId, (tx) =>
      tx.update(profiles).set({ display_name: parsed.data }).where(eq(profiles.id, userId)).returning({ id: profiles.id }),
    );
  } catch {
    return { error: "Não foi possível salvar." };
  }
  // Nenhuma linha: o perfil não existe mais (sessão órfã, ex.: conta apagada com a aba aberta).
  if (!updated.length) return { error: "Sessão expirada. Entre novamente." };
  revalidatePath("/", "layout");
  return { success: "Nome atualizado." };
}
