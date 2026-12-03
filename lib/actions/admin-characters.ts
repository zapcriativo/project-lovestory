"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { requireAdmin } from "@/lib/data";
import { createClient } from "@/lib/supabase/server";
import { buildPortraitPrompt } from "@/lib/venice/portrait-prompt";
import { generateImages, veniceEnabled } from "@/lib/venice/client";
import type { FormState } from "@/lib/actions/auth";

// Escritas com a sessão da pessoa: o RLS só deixa passar admin.

const IMAGE_TYPES = ["image/png", "image/jpeg", "image/webp"];
const MAX_AVATAR_BYTES = 10 * 1024 * 1024;

const characterSchema = z
  .object({
    id: z.uuid().optional().or(z.literal("")),
    name: z.string().trim().min(1, "Nome obrigatório.").max(80),
    slug: z
      .string()
      .trim()
      .toLowerCase()
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, "Slug só com letras minúsculas, números e hífen."),
    kind: z.enum(["individual", "couple"]),
    origin_country: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^([A-Z]{2})?$/, "Origem deve ser um código de país de 2 letras (ex.: BR).")
      .optional()
      .default(""),
    age: z.string().trim().optional().default(""),
    bio: z.string().trim().max(2000).optional().default(""),
    personality: z.string().trim().max(2000).optional().default(""),
    visual: z.string().trim().max(1000).optional().default(""),
    status: z.enum(["draft", "published"]),
    sort_order: z.coerce.number().int().min(-1000).max(100000).optional().default(0),
    avatar_alt: z.string().trim().max(200).optional().default(""),
  })
  .superRefine((v, ctx) => {
    if (v.kind === "individual") {
      const age = Number(v.age);
      if (!v.age || !Number.isInteger(age) || age < 18 || age > 120) {
        ctx.addIssue({ code: "custom", path: ["age"], message: "Idade obrigatória e de 18 anos ou mais." });
      }
    }
  });

/**
 * Cria/atualiza personagem. Campos do formulário: id (vazio = nova), name, slug, kind, origin_country (ISO-2),
 * age (≥18, só individual), bio, personality, visual, status, sort_order, avatar_alt e `member_ids` repetido
 * (exatamente 2 individuais quando kind = couple). Casal não guarda origem nem idade.
 */
export async function saveCharacter(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  const raw = Object.fromEntries([...formData.entries()].filter(([k]) => k !== "member_ids"));
  const parsed = characterSchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Confira os campos." };
  const { id, age, origin_country, avatar_alt, ...fields } = parsed.data;
  const memberIds = [...new Set(formData.getAll("member_ids").map(String).filter(Boolean))];

  const supabase = await createClient();
  if (fields.kind === "couple") {
    if (memberIds.length !== 2 || !memberIds.every((m) => z.uuid().safeParse(m).success)) {
      return { error: "Escolha exatamente 2 personagens individuais para formar o casal." };
    }
    if (id && memberIds.includes(id)) return { error: "Um casal não pode ser membro de si mesmo." };
    const { data: members } = await supabase.from("characters").select("id, kind").in("id", memberIds);
    if ((members ?? []).length !== 2 || members!.some((m) => m.kind !== "individual")) {
      return { error: "Casal só aceita personagens individuais." };
    }
  }

  const row = {
    ...fields,
    origin_country: fields.kind === "couple" ? null : origin_country || null,
    age: fields.kind === "couple" ? null : Number(age),
    avatar_alt: avatar_alt || null,
  };
  const { data, error } = id
    ? await supabase.from("characters").update(row).eq("id", id).select("id").single()
    : await supabase.from("characters").insert(row).select("id").single();
  if (error) {
    if (error.code === "23505") return { error: "Já existe uma personagem com esse slug." };
    if (error.code === "23514") return { error: error.message.includes("vínculos") ? "Esta personagem já tem vínculos de casal; não dá para mudar o tipo." : "Confira os campos: idade 18+ e origem com 2 letras." };
    return { error: "Não foi possível salvar." };
  }

  const characterId = data.id;
  await supabase.from("character_members").delete().eq("couple_id", characterId);
  if (fields.kind === "couple") {
    const { error: memberError } = await supabase
      .from("character_members")
      .insert(memberIds.map((member_id) => ({ couple_id: characterId, member_id })));
    if (memberError) return { error: "Não foi possível vincular os membros do casal." };
  }

  revalidatePath("/", "layout");
  if (!id) redirect(`/admin/personagens/${characterId}`);
  return { success: "Personagem salva." };
}

export async function deleteCharacter(formData: FormData) {
  await requireAdmin();
  const id = z.uuid().parse(formData.get("id"));
  const supabase = await createClient();
  const { data: character } = await supabase.from("characters").select("avatar_path").eq("id", id).maybeSingle();
  await supabase.from("characters").delete().eq("id", id);
  if (character?.avatar_path) await supabase.storage.from("character-avatars").remove([character.avatar_path]);
  revalidatePath("/", "layout");
  redirect("/admin/personagens");
}

// --- Foto de perfil -----------------------------------------------------------------------

function extension(file: File) {
  const fromName = file.name.split(".").pop()?.toLowerCase();
  return fromName && /^[a-z0-9]{2,5}$/.test(fromName) ? fromName : "bin";
}

async function storeAvatar(characterId: string, data: Blob, ext: string, contentType: string): Promise<FormState> {
  const supabase = await createClient();
  const { data: character } = await supabase.from("characters").select("name, avatar_path, avatar_alt").eq("id", characterId).maybeSingle();
  if (!character) return { error: "Personagem não encontrada." };

  const path = `${characterId}/${Date.now()}.${ext}`;
  const { error } = await supabase.storage.from("character-avatars").upload(path, data, { contentType, upsert: false });
  if (error) return { error: "Falha ao salvar a foto." };

  await supabase
    .from("characters")
    .update({ avatar_path: path, avatar_alt: character.avatar_alt || `Foto de perfil de ${character.name}` })
    .eq("id", characterId);
  if (character.avatar_path) await supabase.storage.from("character-avatars").remove([character.avatar_path]);
  revalidatePath("/", "layout");
  return { success: "Foto atualizada." };
}

/** Campos: character_id, file (png/jpeg/webp, até 10 MB). */
export async function uploadCharacterAvatar(_prev: FormState, formData: FormData): Promise<FormState> {
  await requireAdmin();
  const characterId = z.uuid().parse(formData.get("character_id"));
  const file = formData.get("file");
  if (!(file instanceof File) || file.size === 0) return { error: "Escolha uma imagem." };
  if (!IMAGE_TYPES.includes(file.type)) return { error: "Use PNG, JPG ou WEBP." };
  if (file.size > MAX_AVATAR_BYTES) return { error: "Imagem grande demais (máximo 10 MB)." };
  return storeAvatar(characterId, file, extension(file), file.type);
}

export type GeneratedAvatars = { images: string[]; prompt: string } | { error: string };

/** Gera 2 retratos 1:1 na Venice (data URLs) a partir da aparência cadastrada; o casal usa a aparência dos dois membros. */
export async function generateCharacterAvatars(characterId: string): Promise<GeneratedAvatars> {
  await requireAdmin();
  if (!veniceEnabled()) return { error: "Configure VENICE_API_KEY para gerar fotos." };
  const id = z.uuid().parse(characterId);

  const supabase = await createClient();
  const { data: character } = await supabase.from("characters").select("name, kind, age, visual").eq("id", id).maybeSingle();
  if (!character) return { error: "Personagem não encontrada." };

  let prompt: string;
  if (character.kind === "couple") {
    const { data: links } = await supabase.from("character_members").select("member:characters!character_members_member_id_fkey(name, age, visual)").eq("couple_id", id);
    const members = (links ?? []).flatMap((l) => (l.member ? [l.member] : []));
    if (members.length < 2 || members.some((m) => !m.visual.trim())) {
      return { error: "Cadastre os 2 membros do casal, cada um com a aparência (visual), antes de gerar a foto." };
    }
    prompt = buildPortraitPrompt({ kind: "couple", name: character.name, members });
  } else {
    if (!character.visual.trim()) return { error: "Preencha a aparência (visual) antes de gerar a foto." };
    prompt = buildPortraitPrompt({ kind: "individual", name: character.name, age: character.age, visual: character.visual });
  }

  try {
    const images = await generateImages(prompt, { variants: 2, aspect: "1:1" });
    if (!images.length) return { error: "A Venice não devolveu imagens. Tente de novo." };
    return { images: images.map((img) => `data:${img.mime};base64,${img.base64}`), prompt };
  } catch (e) {
    return { error: e instanceof Error ? e.message : "Falha ao gerar a foto." };
  }
}

/** Salva como foto de perfil uma das opções devolvidas por generateCharacterAvatars. */
export async function saveGeneratedCharacterAvatar(characterId: string, dataUrl: string): Promise<FormState> {
  await requireAdmin();
  const id = z.uuid().parse(characterId);
  const match = dataUrl.match(/^data:(image\/(webp|png|jpeg));base64,([A-Za-z0-9+/=]+)$/);
  if (!match) return { error: "Imagem inválida." };
  const bytes = Buffer.from(match[3], "base64");
  if (bytes.byteLength > MAX_AVATAR_BYTES) return { error: "Imagem grande demais." };
  return storeAvatar(id, new Blob([bytes], { type: match[1] }), match[2] === "jpeg" ? "jpg" : match[2], match[1]);
}
