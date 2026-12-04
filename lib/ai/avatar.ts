import "server-only";
import { eq } from "drizzle-orm";
import { withViewer } from "@/lib/db/client";
import { characters } from "@/lib/db/schema";
import { storage } from "@/lib/storage";

// Foto de perfil das personagens: grava no Storage (bucket público character-avatars). Usado pela action
// do admin (upload/escolha manual) e pelo pipeline de geração (avatares automáticos das personagens
// novas). O banco é escrito como a admin logada (`withViewer`): o RLS de `characters` só deixa o admin escrever.
// Nenhuma transação fica aberta durante o upload: lê, sobe o arquivo, e só então grava o caminho.

export const AVATAR_BUCKET = "character-avatars";

export type StoredAvatar = { ok: true; path: string } | { ok: false; error: string };

/**
 * Salva a imagem como foto de perfil: `{characterId}/{Date.now()}.{ext}`, grava avatar_path,
 * preenche avatar_alt ("Foto de perfil de {nome}") se estiver vazio e apaga o arquivo antigo.
 */
export async function storeCharacterAvatar(
  viewerId: string,
  characterId: string,
  data: Blob | Buffer,
  ext: string,
  contentType: string,
): Promise<StoredAvatar> {
  const [character] = await withViewer(viewerId, (tx) =>
    tx
      .select({ name: characters.name, avatar_path: characters.avatar_path, avatar_alt: characters.avatar_alt })
      .from(characters)
      .where(eq(characters.id, characterId))
      .limit(1),
  );
  if (!character) return { ok: false, error: "Personagem não encontrada." };

  const path = `${characterId}/${Date.now()}.${ext}`;
  const bucket = storage(AVATAR_BUCKET);
  const { error } = await bucket.upload(path, data, { contentType, upsert: false });
  if (error) return { ok: false, error: "Falha ao salvar a foto." };

  let updated: { id: string }[] = [];
  try {
    updated = await withViewer(viewerId, (tx) =>
      tx
        .update(characters)
        .set({ avatar_path: path, avatar_alt: character.avatar_alt || `Foto de perfil de ${character.name}` })
        .where(eq(characters.id, characterId))
        .returning({ id: characters.id }),
    );
  } catch {
    /* tratado abaixo */
  }
  if (!updated.length) {
    await bucket.remove([path]);
    return { ok: false, error: "Falha ao registrar a foto." };
  }
  if (character.avatar_path) await bucket.remove([character.avatar_path]);
  return { ok: true, path };
}
