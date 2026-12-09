"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { withViewer } from "@/lib/db/client";
import { profiles } from "@/lib/db/schema";
import { getSessionUserId } from "@/lib/auth-session";
import type { AccountFormState } from "@/lib/actions/auth";

export async function updateDisplayName(_prev: AccountFormState, formData: FormData): Promise<AccountFormState> {
  const parsed = z.string().trim().min(2).max(40).safeParse(formData.get("display_name"));
  if (!parsed.success) return { error: "display_name_length" };

  const userId = await getSessionUserId();
  if (!userId) return { error: "session_expired" };

  let updated: { id: string }[];
  try {
    updated = await withViewer(userId, (tx) =>
      tx.update(profiles).set({ display_name: parsed.data }).where(eq(profiles.id, userId)).returning({ id: profiles.id }),
    );
  } catch {
    return { error: "save_failed" };
  }
  // Nenhuma linha: o perfil não existe mais (sessão órfã, ex.: conta apagada com a aba aberta).
  if (!updated.length) return { error: "session_expired" };
  revalidatePath("/", "layout");
  return { success: "name_updated" };
}
