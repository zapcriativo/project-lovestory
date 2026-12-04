/* eslint-disable @next/next/no-img-element -- URLs assinadas e temporárias; não passam pelo otimizador. */
import type { Block } from "@/lib/story-text";
import { AudioPlayer } from "@/components/audio-player";
import { IntimateImage } from "@/components/intimate-image";

/** `intimate`: imagem íntima do casal — aparece desfocada até a leitora tocar para ver. */
export type ResolvedAsset = { kind: "image" | "audio" | "ambient"; url: string; caption: string | null; intimate?: boolean };

export function StoryBody({ blocks, assets }: { blocks: Block[]; assets: Record<string, ResolvedAsset> }) {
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
              const label = intimateIds.length > 1 && position > 0 ? `Imagem íntima ${position} de ${intimateIds.length}` : undefined;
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
                <AudioPlayer src={asset.url} label={asset.caption ?? "Som da cena"} compact />
              </div>
            );
          }
        }
      })}
    </>
  );
}
