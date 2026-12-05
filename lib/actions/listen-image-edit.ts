"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { and, eq } from "drizzle-orm";
import { requireAdmin, loadListenImageLayout } from "@/lib/data";
import { withViewer } from "@/lib/db/client";
import { characters, stories, story_assets, story_characters, story_contents } from "@/lib/db/schema";
import { storyParagraphs } from "@/lib/story-text";
import { storage } from "@/lib/storage";
import { signStoryMediaFor } from "@/lib/story-media";
import { editImagesDetailed, veniceEnabled, veniceModels, VeniceBlurredError, VeniceError } from "@/lib/venice/client";
import { buildEditImagePrompt, checkEditInstruction, editAgeAllowed, pickPresentPeople, EDIT_MAX_IMAGES, type EditPerson } from "@/lib/ai/edit-image";
import { getImageEditModels } from "@/lib/ai/edit-models";
import { publicErrorMessage } from "@/lib/safe-error";

// "Editar imagem" do modo ouvir: o admin escreve uma instrução e a IA gera uma nova versão da imagem, que SUBSTITUI a
// atual (mesmo assetId e mesma posição no texto/modo ouvir; só o arquivo muda). Escrito como o admin logado (RLS).
// Nenhuma transação fica aberta durante a chamada à Venice nem ao S3.

const MEDIA_BUCKET = "story-media";
const EXT: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };

export type EditListenImageResult = { ok: true; url: string } | { ok: false; error: string };

const inputSchema = z.object({ storyId: z.uuid(), assetId: z.uuid() });

/**
 * Admin: edita uma imagem do modo ouvir (`image`, `intimate_image` ou `listen_image`) com uma instrução em texto
 * (1 a 500 caracteres; ex.: "deixe ela de vestido vermelho"). `modelId` opcional (um de getImageEditModels(); padrão
 * `veniceModels.intimateEdit()`, qwen-edit-uncensored); imagem íntima só aceita modelo `uncensored`.
 * `recreate` (opcional): não usa a imagem atual (escura/vazia/corrompida), recria a cena só dos avatares e do contexto.
 * Manda ao /image/multi-edit: imagem atual primeiro, depois os avatares das personagens presentes no trecho (parágrafo
 * da imagem e vizinhos; sem ninguém citado, protagonistas), no máximo EDIT_MAX_IMAGES imagens; personagem sem avatar
 * entra só por nome/descrição no prompt. O contexto do trecho vai também nas íntimas, sempre por sanitizeIntimateScene.
 * Íntima com algum participante < 21 anos ou de idade desconhecida é recusada (mesma regra da geração).
 * Íntimas com safe_mode desligado; as outras com safe_mode padrão (ligado). Mantém 1:1. Devolve a URL assinada (1 h).
 * Erros (`error`, em pt-BR): instrução inválida/recusada, modelo inválido, história ou imagem não encontrada, geração
 * desativada (sem VENICE_API_KEY), idade, recusa/borrão da Venice, falha ao salvar.
 */
export async function editListenImage(storyId: string, assetId: string, instruction: string, modelId?: string, recreate?: boolean): Promise<EditListenImageResult> {
  const viewer = await requireAdmin();
  const ids = inputSchema.safeParse({ storyId, assetId });
  if (!ids.success) return { ok: false, error: "Imagem inválida." };
  const checked = checkEditInstruction(instruction);
  if (!checked.ok) return { ok: false, error: checked.error };
  if (!veniceEnabled()) return { ok: false, error: "A geração com IA está desativada (defina VENICE_API_KEY)." };

  const models = await getImageEditModels();
  const requested = typeof modelId === "string" && modelId.trim() ? modelId.trim() : undefined;
  const picked = requested ? models.find((m) => m.id === requested) : undefined;
  if (requested && !picked) return { ok: false, error: "Modelo de edição inválido. Escolha um da lista." };
  const model = requested ?? veniceModels.intimateEdit();
  const modelInfo = picked ?? models.find((m) => m.id === model);

  const layout = await withViewer(viewer.id, (tx) => loadListenImageLayout(tx, ids.data.storyId));
  const image = layout.find((i) => i.assetId.toLowerCase() === ids.data.assetId.toLowerCase());
  if (!image) return { ok: false, error: "Imagem não encontrada nesta história." };
  if (image.intimate && picked && !picked.uncensored) return { ok: false, error: "Imagens íntimas só podem ser editadas com um modelo sem censura (uncensored)." };

  // Quem está na cena: personagens da história citadas no trecho (parágrafo da imagem e vizinhos).
  const { body, cast } = await withViewer(viewer.id, async (tx) => {
    const [content] = await tx.select({ body: story_contents.body }).from(story_contents).where(eq(story_contents.story_id, ids.data.storyId)).limit(1);
    const rows = await tx
      .select({ name: characters.name, age: characters.age, visual: characters.visual, avatar_path: characters.avatar_path, role: story_characters.role })
      .from(story_characters)
      .innerJoin(characters, eq(characters.id, story_characters.character_id))
      .where(and(eq(story_characters.story_id, ids.data.storyId), eq(characters.kind, "individual")));
    return { body: content?.body ?? "", cast: rows };
  });
  const paragraphs = storyParagraphs(body);
  const passage = paragraphs.slice(Math.max(0, image.paragraphIndex - 1), image.paragraphIndex + 2).join("\n\n") || image.contextText;
  const candidates: (EditPerson & { avatarPath: string | null })[] = cast.map((c) => ({
    name: c.name,
    age: c.age,
    visual: c.visual,
    hasAvatar: Boolean(c.avatar_path),
    protagonist: c.role === "protagonist",
    avatarPath: c.avatar_path,
  }));
  const people = pickPresentPeople(passage, candidates, { intimate: image.intimate, max: 3 }) as typeof candidates;
  if (image.intimate && (!people.length || !editAgeAllowed(people))) {
    return { ok: false, error: "Não dá para editar esta imagem íntima: todas as personagens da cena precisam ter idade cadastrada de 21 anos ou mais." };
  }

  const media = storage(MEDIA_BUCKET);
  const useCurrent = !recreate || !people.some((p) => p.avatarPath);
  const multi = modelInfo?.multiImage ?? true;
  const bases: string[] = [];
  if (useCurrent) {
    const { data: blob, error: downloadError } = await media.download(image.path);
    if (downloadError || !blob) return { ok: false, error: "Não foi possível ler a imagem atual." };
    bases.push(Buffer.from(await blob.arrayBuffer()).toString("base64"));
  }
  // Avatares das personagens presentes (só em modelo multi-imagem), até o limite de imagens; falha ao ler = sem avatar.
  const avatarPeople: typeof people = [];
  if (multi) {
    const bucket = storage("character-avatars");
    for (const p of people) {
      if (!p.avatarPath || bases.length >= EDIT_MAX_IMAGES) continue;
      const { data, error } = await bucket.download(p.avatarPath);
      if (error || !data) continue;
      bases.push(Buffer.from(await data.arrayBuffer()).toString("base64"));
      avatarPeople.push(p);
    }
  }
  const promptPeople: EditPerson[] = people.map((p) => ({ ...p, hasAvatar: avatarPeople.includes(p) }));

  let generated;
  try {
    generated = await editImagesDetailed({
      model,
      prompt: buildEditImagePrompt({
        instruction: checked.instruction,
        intimate: image.intimate,
        contextText: image.contextText,
        people: promptPeople,
        currentImage: useCurrent,
        avatarsAttached: avatarPeople.length > 0,
      }),
      images: bases,
      aspect: "1:1",
      safeMode: !image.intimate,
      rejectBlurred: true,
    });
  } catch (e) {
    if (e instanceof VeniceBlurredError) return { ok: false, error: "A Venice devolveu a imagem borrada duas vezes. Tente reescrever a instrução." };
    if (e instanceof VeniceError) return { ok: false, error: e.message };
    return { ok: false, error: publicErrorMessage(e, "Não foi possível editar a imagem.") };
  }
  const [edited] = generated.images;
  if (!edited) return { ok: false, error: "A Venice não devolveu a imagem editada." };

  const path = `${ids.data.storyId}/${randomUUID()}.${EXT[edited.mime] ?? "png"}`;
  const { error: uploadError } = await media.upload(path, Buffer.from(edited.base64, "base64"), { contentType: edited.mime });
  if (uploadError) return { ok: false, error: "Falha ao salvar a nova imagem." };

  let updated: { id: string }[] = [];
  try {
    updated = await withViewer(viewer.id, (tx) => tx.update(story_assets).set({ path }).where(eq(story_assets.id, image.assetId)).returning({ id: story_assets.id }));
  } catch {
    /* tratado abaixo */
  }
  if (!updated.length) {
    await media.remove([path]);
    return { ok: false, error: "Falha ao registrar a nova imagem." };
  }
  await media.remove([image.path]);

  const [story] = await withViewer(viewer.id, (tx) => tx.select({ slug: stories.slug }).from(stories).where(eq(stories.id, ids.data.storyId)).limit(1));
  revalidatePath(`/admin/historias/${ids.data.storyId}`);
  if (story) revalidatePath(`/historia/${story.slug}`);
  revalidatePath("/ler/[slug]", "page");

  const urls = await signStoryMediaFor(viewer.id, [path]);
  const url = urls.get(path);
  if (!url) return { ok: false, error: "Imagem salva, mas não foi possível gerar o link. Atualize a página." };
  return { ok: true, url };
}
