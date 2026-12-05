"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { count, eq } from "drizzle-orm";
import { requireAdmin, type ActReferenceView } from "@/lib/data";
import { pgErrorCode, withViewer } from "@/lib/db/client";
import { act_references } from "@/lib/db/schema";
import { isActId } from "@/lib/ai/acts";
import { MAX_ACT_REFERENCES } from "@/lib/ai/act-reference";
import { BUCKET_RULES, storage } from "@/lib/storage";
import { SIGNED_URL_TTL_SECONDS } from "@/lib/story-media";

// Imagens de referência de pose por ato (admin). Só copiam a POSIÇÃO dos corpos na geração/edição de imagens
// íntimas (lib/ai/act-reference.ts). Arquivos no bucket privado `act-references`; escritas como o admin logado (RLS).

const BUCKET = "act-references";
const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

export type UploadActReferenceResult = { ok: true; reference: ActReferenceView } | { ok: false; error: string };
export type DeleteActReferenceResult = { ok: true } | { ok: false; error: string };

/** Confere os primeiros bytes: o `type` do arquivo vem do navegador e não é confiável. */
function sniffMime(bytes: Uint8Array): string | null {
  const ascii = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
  if (bytes.length >= 8 && bytes[0] === 0x89 && ascii(1, 4) === "PNG") return "image/png";
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes.length >= 12 && ascii(0, 4) === "RIFF" && ascii(8, 12) === "WEBP") return "image/webp";
  return null;
}

/**
 * Admin: sobe uma imagem de referência de pose de um ato. `formData`: `actId` (id de lib/ai/acts.ts) e `file`
 * (PNG, JPG ou WEBP, até 10 MB). Cada ato aceita até MAX_ACT_REFERENCES (5). Devolve a referência com URL assinada (1 h).
 * Erros (`error`, pt-BR): ato inválido, sem arquivo, formato, tamanho, limite de 5, falha ao salvar.
 */
export async function uploadActReference(formData: FormData): Promise<UploadActReferenceResult> {
  const viewer = await requireAdmin();
  const actId = z.string().trim().safeParse(formData.get("actId"));
  if (!actId.success || !isActId(actId.data)) return { ok: false, error: "Ato inválido." };
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { ok: false, error: "Escolha uma imagem." };
  const rules = BUCKET_RULES[BUCKET];
  if (!rules.mimes.includes(file.type)) return { ok: false, error: "Use PNG, JPG ou WEBP." };
  if (file.size > rules.maxBytes) return { ok: false, error: "A imagem pode ter até 10 MB." };
  const bytes = new Uint8Array(await file.arrayBuffer());
  const mime = sniffMime(bytes);
  if (!mime) return { ok: false, error: "O arquivo não é uma imagem PNG, JPG ou WEBP válida." };

  const [current] = await withViewer(viewer.id, (tx) => tx.select({ n: count() }).from(act_references).where(eq(act_references.act_id, actId.data)));
  if ((current?.n ?? 0) >= MAX_ACT_REFERENCES) return { ok: false, error: `Este ato já tem ${MAX_ACT_REFERENCES} imagens de referência. Apague uma para subir outra.` };

  const bucket = storage(BUCKET);
  const path = `${actId.data}/${randomUUID()}.${EXT[mime]}`;
  const { error: uploadError } = await bucket.upload(path, bytes, { contentType: mime });
  if (uploadError) return { ok: false, error: "Falha ao salvar a imagem." };

  let created: { id: string; created_at: string } | undefined;
  try {
    [created] = await withViewer(viewer.id, (tx) =>
      tx.insert(act_references).values({ act_id: actId.data, path, created_by: viewer.id }).returning({ id: act_references.id, created_at: act_references.created_at }),
    );
  } catch (e) {
    await bucket.remove([path]);
    // 23514 = trigger de limite (corrida entre dois envios do mesmo ato).
    if (pgErrorCode(e) === "23514") return { ok: false, error: `Este ato já tem ${MAX_ACT_REFERENCES} imagens de referência. Apague uma para subir outra.` };
    return { ok: false, error: "Falha ao registrar a imagem." };
  }
  if (!created) {
    await bucket.remove([path]);
    return { ok: false, error: "Falha ao registrar a imagem." };
  }
  const url = (await bucket.signedUrls([path], SIGNED_URL_TTL_SECONDS)).get(path);
  if (!url) return { ok: false, error: "Imagem salva, mas não foi possível gerar o link. Atualize a página." };
  revalidatePath("/admin", "layout");
  return { ok: true, reference: { id: created.id, url, createdAt: created.created_at } };
}

/** Admin: apaga uma referência (a linha e o arquivo). Erros (pt-BR): id inválido, referência não encontrada. */
export async function deleteActReference(referenceId: string): Promise<DeleteActReferenceResult> {
  const viewer = await requireAdmin();
  const id = z.uuid().safeParse(referenceId);
  if (!id.success) return { ok: false, error: "Referência inválida." };
  const [deleted] = await withViewer(viewer.id, (tx) => tx.delete(act_references).where(eq(act_references.id, id.data)).returning({ path: act_references.path }));
  if (!deleted) return { ok: false, error: "Referência não encontrada." };
  await storage(BUCKET).remove([deleted.path]);
  revalidatePath("/admin", "layout");
  return { ok: true };
}
