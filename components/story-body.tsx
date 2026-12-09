/* eslint-disable @next/next/no-img-element -- URLs assinadas e temporárias; não passam pelo otimizador. */
import { Fragment } from "react";
import Link from "next/link";
import type { Block } from "@/lib/story-text";
import type { InlineImage } from "@/lib/data";
import { AudioPlayer } from "@/components/audio-player";
import { IntimateImage } from "@/components/intimate-image";
import { Icon } from "@/components/ui";
import { createT, type Translator } from "@/lib/i18n/translate";
import ptBR from "@/messages/pt-BR";

// Este componente roda no servidor (leitor) e no client (editor do admin, que é em português). Por isso o tradutor
// vem por prop: o leitor passa o `getT()`; sem ele, vale o português.
const defaultT = createT(ptBR, "pt-BR");

/** `intimate`: imagem íntima do casal — aparece desfocada até a leitora tocar para ver. */
export type ResolvedAsset = { kind: "image" | "audio" | "ambient"; url: string; caption: string | null; intimate?: boolean };

/** Imagem do modo ouvir no meio do texto, quadrada 1:1, logo depois do parágrafo que ela ilustra. */
function InlineImageFigure({ image, t }: { image: InlineImage; t: Translator }) {
  if (image.locked || !image.url) {
    // Íntima sem acesso completo: só o cadeado, nunca o arquivo.
    return (
      <figure className="my-8 -mx-4 font-sans md:mx-0">
        <div className="flex aspect-square w-full flex-col items-center justify-center gap-3 bg-wine px-6 text-center md:rounded-2xl">
          <Icon name="lock" className="size-8 text-amber" />
          <p className="text-sm text-cream/90">{t("storyBody.unlockImage")}</p>
          <Link href="/assinatura" className="text-sm font-semibold text-rose underline underline-offset-4 hover:text-cream">
            {t("storyBody.seeSubscription")}
          </Link>
        </div>
      </figure>
    );
  }
  if (image.kind === "intimate") return <IntimateImage src={image.url} caption={null} />;
  return (
    <figure className="my-8 -mx-4 md:mx-0">
      <img src={image.url} alt={t("storyBody.storyIllustration")} loading="lazy" className="aspect-square w-full bg-wine object-cover md:rounded-2xl" />
    </figure>
  );
}

/**
 * `inline`: imagens do modo ouvir sem marcador no texto (na amostra, todas as que vierem). As com marcador
 * {{asset}} já saem pelo `assets`, então a página não as repete aqui.
 */
export function StoryBody({
  blocks,
  assets,
  inline = [],
  t = defaultT,
}: {
  blocks: Block[];
  assets: Record<string, ResolvedAsset>;
  inline?: InlineImage[];
  t?: Translator;
}) {
  // Ordem das imagens íntimas no texto (a intensa tem 2): o selo mostra "1 de 2", "2 de 2".
  const intimateIds = blocks.flatMap((b) => (b.type === "asset" && assets[b.id]?.kind === "image" && assets[b.id]?.intimate ? [b.id] : []));
  // Numeração dos parágrafos igual à de storyParagraphs (lib/story-text.ts): parágrafos e intertítulos com texto.
  // Vai em data-paragraph para o player achar onde a cena principal começa e termina (música da cena).
  let paragraph = -1;
  const paragraphIndex = blocks.map((b) => {
    const text = b.type === "p" ? b.parts.map((p) => p.text).join("") : b.type === "h2" ? b.text : "";
    return text.trim() ? ++paragraph : undefined;
  });
  return (
    <>
      {blocks.map((block, i) => {
        const node = renderBlock(block, i);
        const n = paragraphIndex[i];
        const extra = n === undefined ? [] : inline.filter((img) => img.paragraph === n);
        if (!extra.length) return node;
        return (
          <Fragment key={i}>
            {node}
            {extra.map((img) => (
              <InlineImageFigure key={img.assetId} image={img} t={t} />
            ))}
          </Fragment>
        );
      })}
    </>
  );

  function renderBlock(block: Block, i: number) {
        switch (block.type) {
          case "hr":
            return <hr key={i} />;
          case "h2":
            return (
              <h2 key={i} data-paragraph={paragraphIndex[i]}>
                {block.text}
              </h2>
            );
          case "p":
            return (
              <p key={i} data-paragraph={paragraphIndex[i]}>
                {block.parts.map((part, j) =>
                  part.strong ? <strong key={j}>{part.text}</strong> : part.em ? <em key={j}>{part.text}</em> : <span key={j}>{part.text}</span>,
                )}
              </p>
            );
          case "asset": {
            const asset = assets[block.id];
            // Som ambiente toca pelo botão do leitor, não no meio do texto.
            if (!asset || asset.kind === "ambient") return null;
            if (asset.kind === "image" && asset.intimate) {
              const position = intimateIds.indexOf(block.id) + 1;
              const label = intimateIds.length > 1 && position > 0 ? t("storyBody.intimateOf", { position, total: intimateIds.length }) : undefined;
              return <IntimateImage key={i} src={asset.url} caption={asset.caption} label={label} />;
            }
            if (asset.kind === "image") {
              return (
                <figure key={i} className="my-8 -mx-4 md:mx-0">
                  <img src={asset.url} alt={asset.caption ?? ""} loading="lazy" className="w-full rounded-none md:rounded-2xl" />
                  {asset.caption && <figcaption className="mt-2 px-4 text-center font-sans text-sm text-muted md:px-0">{asset.caption}</figcaption>}
                </figure>
              );
            }
            return (
              <div key={i} className="my-8 font-sans">
                <AudioPlayer src={asset.url} label={asset.caption ?? t("audio.sceneSound")} compact />
              </div>
            );
          }
        }
  }
}
