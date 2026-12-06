import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { getAdminStory, readerAssetKind } from "@/lib/data";
import { deleteStoryAsset, removeNarration } from "@/lib/actions/admin";
import { formatDuration } from "@/lib/format";
import { AudioPlayer } from "@/components/audio-player";
import type { ResolvedAsset } from "@/components/story-body";
import { Icon } from "@/components/ui";
import { TextEditor } from "./text-editor";
import { MediaUpload } from "./media-upload";

export const metadata: Metadata = { title: "Editar texto" };

// Texto único da história + narração + som ambiente + mídias de cena.
export default async function EditStoryTextPage({ params }: PageProps<"/admin/historias/[id]/texto">) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const data = await getAdminStory(id);
  if (!data) notFound();
  const { story, body, assets, mediaUrls } = data;
  const urlFor = (p: string) => mediaUrls[p] ?? "";
  const resolved: Record<string, ResolvedAsset> = Object.fromEntries(
    assets.map((a) => [a.id, { kind: readerAssetKind(a.kind), url: urlFor(a.path), caption: a.caption, intimate: a.kind === "intimate_image" }]),
  );
  const ambient = assets.filter((a) => a.kind === "ambient");
  const music = assets.filter((a) => a.kind === "music");
  // Música da cena, faixas do ambiente por trecho e imagens do modo ouvir não têm marcador no texto: ficam fora da lista de mídias de cena.
  const scene = assets.filter((a) => a.kind !== "ambient" && a.kind !== "ambient_scene" && a.kind !== "music" && a.kind !== "listen_image");

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <Link href={`/admin/historias/${id}`} className="inline-flex items-center gap-2 text-sm text-muted hover:text-cream">
          <Icon name="arrow-left" className="size-4" /> {story.title}
        </Link>
        <h1 className="font-serif text-3xl text-cream">Texto da história</h1>
      </div>

      <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_320px]">
        <TextEditor storyId={id} body={body} assets={resolved} hasNarration={Boolean(story.narration_path)} />

        <aside className="space-y-6">
          <details className="rounded-xl border border-line/60 bg-plum p-4 text-sm">
            <summary className="cursor-pointer font-semibold text-cream">Como formatar</summary>
            <ul className="mt-3 space-y-1.5 text-xs text-muted">
              <li>Parágrafos separados por uma linha em branco.</li>
              <li>
                <code className="text-rose">*itálico*</code> e <code className="text-rose">**negrito**</code>
              </li>
              <li>
                <code className="text-rose">## Título</code> para um intertítulo
              </li>
              <li>
                <code className="text-rose">---</code> numa linha própria: troca de cena
              </li>
              <li>
                <code className="text-rose">{"{{asset:…}}"}</code> numa linha própria: imagem ou áudio de cena
              </li>
              <li>A amostra grátis é o começo (~25%), cortada em fim de parágrafo. Mídia nunca aparece nela.</li>
            </ul>
          </details>

          <section aria-labelledby="narration-title" className="space-y-3 rounded-xl border border-line/60 bg-plum p-4">
            <h2 id="narration-title" className="text-sm font-semibold text-cream">
              Narração
            </h2>
            {story.narration_path ? (
              <>
                <AudioPlayer src={urlFor(story.narration_path)} label="Narração" compact />
                {story.narration_seconds ? <p className="text-xs text-muted">Duração: {formatDuration(story.narration_seconds)}</p> : null}
                <form action={removeNarration}>
                  <input type="hidden" name="story_id" value={id} />
                  <button type="submit" className="text-xs text-muted underline-offset-2 hover:text-rose hover:underline">
                    Remover narração
                  </button>
                </form>
              </>
            ) : (
              <p className="text-xs text-muted">Sem narração. Envie um áudio aqui ou narre com IA na seção Vozes.</p>
            )}
            <Link href={`/admin/historias/${id}#vozes`} className="inline-flex items-center gap-1.5 text-xs text-rose hover:underline">
              Vozes e narração com IA <Icon name="arrow-right" className="size-3.5" />
            </Link>
            <MediaUpload storyId={id} purpose="narration" />
          </section>

          <section aria-labelledby="ambient-title" className="space-y-3 rounded-xl border border-line/60 bg-plum p-4">
            <h2 id="ambient-title" className="text-sm font-semibold text-cream">
              Som ambiente
            </h2>
            <p className="text-xs text-muted">Toca em loop, baixinho, junto com a leitura ou a narração. A leitora pode desligar.</p>
            {ambient.map((a) => (
              <div key={a.id} className="space-y-1">
                <AudioPlayer src={urlFor(a.path)} label="Som ambiente" compact />
                <form action={deleteStoryAsset}>
                  <input type="hidden" name="asset_id" value={a.id} />
                  <button type="submit" className="text-xs text-muted underline-offset-2 hover:text-rose hover:underline">
                    Remover som ambiente
                  </button>
                </form>
              </div>
            ))}
            <MediaUpload storyId={id} purpose="ambient" />
            {music.map((a) => (
              <div key={a.id} className="space-y-1 border-t border-line/50 pt-3">
                <AudioPlayer src={urlFor(a.path)} label="Música da cena" compact />
                <form action={deleteStoryAsset}>
                  <input type="hidden" name="asset_id" value={a.id} />
                  <button type="submit" className="text-xs text-muted underline-offset-2 hover:text-rose hover:underline">
                    Remover música da cena
                  </button>
                </form>
              </div>
            ))}
            <Link href={`/admin/historias/${id}#musica`} className="inline-flex items-center gap-1.5 text-xs text-rose hover:underline">
              Música da cena com IA <Icon name="arrow-right" className="size-3.5" />
            </Link>
          </section>

          <section aria-labelledby="scene-title" className="space-y-3 rounded-xl border border-line/60 bg-plum p-4">
            <h2 id="scene-title" className="text-sm font-semibold text-cream">
              Imagens e áudios de cena
            </h2>
            <p className="text-xs text-muted">
              Depois de enviar, cole o código <code className="text-rose">{"{{asset:…}}"}</code> numa linha própria do texto. Só aparece para quem tem
              acesso completo.
            </p>
            {scene.length > 0 && (
              <ul className="space-y-2">
                {scene.map((a) => (
                  <li key={a.id} className="space-y-1 rounded-lg border border-line/50 p-2 text-xs">
                    <p className="text-cream">
                      {a.kind === "intimate_image" ? "Imagem íntima" : a.kind === "image" ? "Imagem" : "Áudio"}
                      {a.caption ? ` · ${a.caption}` : ""}
                      {!body.includes(`{{asset:${a.id}}}`) && <span className="text-amber"> · fora do texto</span>}
                    </p>
                    <code className="block select-all break-all text-rose">{`{{asset:${a.id}}}`}</code>
                    <form action={deleteStoryAsset}>
                      <input type="hidden" name="asset_id" value={a.id} />
                      <button type="submit" className="text-muted underline-offset-2 hover:text-rose hover:underline">
                        Excluir
                      </button>
                    </form>
                  </li>
                ))}
              </ul>
            )}
            <MediaUpload storyId={id} purpose="image" />
            <MediaUpload storyId={id} purpose="audio" />
          </section>
        </aside>
      </div>
    </div>
  );
}
