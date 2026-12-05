"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { eq } from "drizzle-orm";
import { requireAdmin, loadListenImageLayout } from "@/lib/data";
import { withViewer } from "@/lib/db/client";
import { stories, story_assets } from "@/lib/db/schema";
import { storage } from "@/lib/storage";
import { signStoryMediaFor } from "@/lib/story-media";
import { editImagesDetailed, veniceEnabled, veniceModels, VeniceBlurredError, VeniceError } from "@/lib/venice/client";
import { buildEditImagePrompt, checkEditInstruction } from "@/lib/ai/edit-image";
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
 * (1 a 500 caracteres; ex.: "deixe ela de vestido vermelho"). Usa o modelo de edição da Venice
 * (`veniceModels.intimateEdit()`, padrão qwen-edit-uncensored) com a imagem atual como base e o contexto do trecho:
 * íntimas com safe_mode desligado e as regras das imagens íntimas; as outras com safe_mode padrão (ligado).
 * Mantém 1:1. Devolve a URL assinada (1 h) da nova imagem. Erros (`error`, em pt-BR): instrução inválida/recusada,
 * história ou imagem não encontrada, geração desativada (sem VENICE_API_KEY), recusa/borrão da Venice, falha ao salvar.
 */
export async function editListenImage(storyId: string, assetId: string, instruction: string): Promise<EditListenImageResult> {
  const viewer = await requireAdmin();
  const ids = inputSchema.safeParse({ storyId, assetId });
  if (!ids.success) return { ok: false, error: "Imagem inválida." };
  const checked = checkEditInstruction(instruction);
  if (!checked.ok) return { ok: false, error: checked.error };
  if (!veniceEnabled()) return { ok: false, error: "A geração com IA está desativada (defina VENICE_API_KEY)." };

  const layout = await withViewer(viewer.id, (tx) => loadListenImageLayout(tx, ids.data.storyId));
  const image = layout.find((i) => i.assetId.toLowerCase() === ids.data.assetId.toLowerCase());
  if (!image) return { ok: false, error: "Imagem não encontrada nesta história." };

  const media = storage(MEDIA_BUCKET);
  const { data: blob, error: downloadError } = await media.download(image.path);
  if (downloadError || !blob) return { ok: false, error: "Não foi possível ler a imagem atual." };
  const base64 = Buffer.from(await blob.arrayBuffer()).toString("base64");

  let generated;
  try {
    generated = await editImagesDetailed({
      model: veniceModels.intimateEdit(),
      prompt: buildEditImagePrompt({ instruction: checked.instruction, intimate: image.intimate, contextText: image.contextText }),
      images: [base64],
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
