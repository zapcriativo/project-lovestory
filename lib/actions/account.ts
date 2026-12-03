"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { createClient } from "@/lib/supabase/server";
import type { FormState } from "@/lib/actions/auth";

export async function updateDisplayName(_prev: FormState, formData: FormData): Promise<FormState> {
  const parsed = z.string().trim().min(2).max(40).safeParse(formData.get("display_name"));
  if (!parsed.success) return { error: "Use entre 2 e 40 caracteres." };

  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) return { error: "Sessão expirada. Entre novamente." };

  const { data: updated, error } = await supabase.from("profiles").update({ display_name: parsed.data }).eq("id", userId).select("id");
  if (error) return { error: "Não foi possível salvar." };
  // Nenhuma linha: o perfil não existe mais (sessão órfã, ex.: conta apagada com a aba aberta).
  if (!updated?.length) return { error: "Sessão expirada. Entre novamente." };
  revalidatePath("/", "layout");
  return { success: "Nome atualizado." };
}
