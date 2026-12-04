import "server-only";
import type { createClient } from "@/lib/supabase/server";

// Foto de perfil das personagens: grava no Storage (bucket público character-avatars). Usado pela action
// do admin (upload/escolha manual) e pelo pipeline de geração (avatares automáticos das personagens
// novas). Sempre com o cliente da sessão do admin: o RLS de `characters`
// e a policy "character-avatars: admin write" só deixam o admin escrever.

type Supabase = Awaited<ReturnType<typeof createClient>>;

export const AVATAR_BUCKET = "character-avatars";

export type StoredAvatar = { ok: true; path: string } | { ok: false; error: string };

/**
 * Salva a imagem como foto de perfil: `{characterId}/{Date.now()}.{ext}`, grava avatar_path,
 * preenche avatar_alt ("Foto de perfil de {nome}") se estiver vazio e apaga o arquivo antigo.
 */
export async function storeCharacterAvatar(
  supabase: Supabase,
  characterId: string,
  data: Blob | Buffer,
  ext: string,
  contentType: string,
): Promise<StoredAvatar> {
  const { data: character } = await supabase.from("characters").select("name, avatar_path, avatar_alt").eq("id", characterId).maybeSingle();
  if (!character) return { ok: false, error: "Personagem não encontrada." };

  const path = `${characterId}/${Date.now()}.${ext}`;
  const bucket = supabase.storage.from(AVATAR_BUCKET);
  const { error } = await bucket.upload(path, data, { contentType, upsert: false });
  if (error) return { ok: false, error: "Falha ao salvar a foto." };

  const { error: updateError } = await supabase
    .from("characters")
    .update({ avatar_path: path, avatar_alt: character.avatar_alt || `Foto de perfil de ${character.name}` })
    .eq("id", characterId);
  if (updateError) {
    await bucket.remove([path]);
    return { ok: false, error: "Falha ao registrar a foto." };
  }
  if (character.avatar_path) await bucket.remove([character.avatar_path]);
  return { ok: true, path };
}
