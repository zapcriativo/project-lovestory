import "server-only";
import { eq } from "drizzle-orm";
import { characterAvatarUrl } from "@/lib/data";
import { withViewer } from "@/lib/db/client";
import { guided_narrators } from "@/lib/db/schema";
import { storage } from "@/lib/storage";

// Avatar da narradora do Prazer Guiado: retrato vestido, público (rota /media), no mesmo bucket lógico das fotos de
// personagem, numa pasta própria `guia-<id>/` para não colidir com as personagens. Nenhuma transação fica aberta no upload.

const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

export async function storeImageAvatar(
  adminId: string,
  narratorId: string,
  bytes: Uint8Array | Buffer,
  mime: string,
): Promise<{ ok: true; avatarUrl: string } | { ok: false; error: string }> {
  const [n] = await withViewer(adminId, (tx) =>
    tx.select({ name: guided_narrators.name, old: guided_narrators.avatar_path, alt: guided_narrators.avatar_alt }).from(guided_narrators).where(eq(guided_narrators.id, narratorId)).limit(1),
  );
  if (!n) return { ok: false, error: "Narradora não encontrada." };
  const path = `guia-${narratorId}/${Date.now()}.${EXT[mime] ?? "webp"}`;
  const bucket = storage("character-avatars");
  const { error } = await bucket.upload(path, bytes, { contentType: mime });
  if (error) return { ok: false, error: "Falha ao salvar o avatar." };
  const saved = await withViewer(adminId, (tx) =>
    tx
      .update(guided_narrators)
      .set({ avatar_path: path, avatar_alt: n.alt || `Retrato de ${n.name}, a narradora` })
      .where(eq(guided_narrators.id, narratorId))
      .returning({ id: guided_narrators.id }),
  ).catch(() => []);
  if (!saved.length) {
    await bucket.remove([path]);
    return { ok: false, error: "Falha ao registrar o avatar." };
  }
  if (n.old) await bucket.remove([n.old]);
  return { ok: true, avatarUrl: characterAvatarUrl(path)! };
}
