/* eslint-disable @next/next/no-img-element -- URLs assinadas e temporárias; não passam pelo otimizador. */
import type { Block } from "@/lib/story-text";
import { AudioPlayer } from "@/components/audio-player";

export type ResolvedAsset = { kind: "image" | "audio" | "ambient"; url: string; caption: string | null };

export function StoryBody({ blocks, assets }: { blocks: Block[]; assets: Record<string, ResolvedAsset> }) {
  return (
    <>
      {blocks.map((block, i) => {
        switch (block.type) {
          case "hr":
            return <hr key={i} />;
          case "h2":
            return <h2 key={i}>{block.text}</h2>;
          case "p":
            return (
              <p key={i}>
                {block.parts.map((part, j) =>
                  part.strong ? <strong key={j}>{part.text}</strong> : part.em ? <em key={j}>{part.text}</em> : <span key={j}>{part.text}</span>,
                )}
              </p>
            );
          case "asset": {
            const asset = assets[block.id];
            // Som ambiente toca pelo botão do leitor, não no meio do texto.
            if (!asset || asset.kind === "ambient") return null;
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
                <AudioPlayer src={asset.url} label={asset.caption ?? "Som da cena"} compact />
              </div>
            );
          }
        }
      })}
    </>
  );
}
