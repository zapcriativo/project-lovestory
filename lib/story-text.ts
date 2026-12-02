// Markdown mínimo e seguro para o corpo dos capítulos (sem HTML cru):
// parágrafos, "## título", *itálico*, **negrito**, "---" como separador de cena
// e {{asset:<uuid>}} para imagem/áudio de cena.

export type Inline = { text: string; em?: boolean; strong?: boolean };
export type Block =
  | { type: "p"; parts: Inline[] }
  | { type: "h2"; text: string }
  | { type: "hr" }
  | { type: "asset"; id: string };

const ASSET_RE = /^\{\{asset:([0-9a-f-]{36})\}\}$/i;

export function parseInline(text: string): Inline[] {
  const parts: Inline[] = [];
  const re = /(\*\*[^*]+\*\*|\*[^*]+\*)/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    if (m.index! > last) parts.push({ text: text.slice(last, m.index) });
    const token = m[0];
    if (token.startsWith("**")) parts.push({ text: token.slice(2, -2), strong: true });
    else parts.push({ text: token.slice(1, -1), em: true });
    last = m.index! + token.length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}

export function parseStoryText(body: string): Block[] {
  return body
    .replace(/\r\n/g, "\n")
    .split(/\n\s*\n/)
    .map((chunk) => chunk.trim())
    .filter(Boolean)
    .map<Block>((chunk) => {
      if (/^-{3,}$/.test(chunk) || chunk === "***") return { type: "hr" };
      const asset = chunk.match(ASSET_RE);
      if (asset) return { type: "asset", id: asset[1].toLowerCase() };
      if (chunk.startsWith("## ")) return { type: "h2", text: chunk.slice(3).trim() };
      return { type: "p", parts: parseInline(chunk.replace(/\n/g, " ")) };
    });
}

export function countWords(body: string): number {
  const cleaned = body.replace(/\{\{asset:[^}]+\}\}/g, " ").replace(/[#*_-]/g, " ").trim();
  return cleaned ? cleaned.split(/\s+/).length : 0;
}

/** Texto corrido para narração: sem marcações, assets nem separadores. */
export function plainTextForNarration(body: string): string {
  return parseStoryText(body)
    .flatMap((b) => (b.type === "p" ? [b.parts.map((p) => p.text).join("")] : b.type === "h2" ? [b.text] : []))
    .join("\n\n");
}

/** Quebra o texto em pedaços de até `max` caracteres, respeitando parágrafos e frases. */
export function splitForTts(text: string, max: number): string[] {
  const chunks: string[] = [];
  let current = "";
  const add = (piece: string, joiner: string) => {
    if (!current) current = piece;
    else if ((current + joiner + piece).length <= max) current += joiner + piece;
    else {
      chunks.push(current);
      current = piece;
    }
  };

  const paragraphs = text.split(/\n\s*\n/).map((p) => p.trim()).filter(Boolean);
  for (const paragraph of paragraphs) {
    // Parágrafo maior que o limite: quebra por frases.
    const sentences =
      paragraph.length > max
        ? (paragraph.match(/[^.!?…]+[.!?…]+["”»]?|[^.!?…]+$/g) ?? [paragraph]).map((s) => s.trim()).filter(Boolean)
        : [paragraph];
    sentences.forEach((sentence, i) => {
      if (sentence.length > max) {
        if (current) chunks.push(current);
        current = "";
        for (let j = 0; j < sentence.length; j += max) chunks.push(sentence.slice(j, j + max).trim());
        return;
      }
      add(sentence, i === 0 ? "\n\n" : " ");
    });
  }
  if (current) chunks.push(current);
  return chunks;
}

/** Insere {{asset:id}} depois do parágrafo em `fraction` do texto (ex.: 1/3). */
export function insertAssetMarker(body: string, assetId: string, fraction = 1 / 3): string {
  const chunks = body.replace(/\r\n/g, "\n").split(/\n\s*\n/);
  const paragraphs = chunks.map((c, i) => ({ c, i })).filter(({ c }) => !/^\{\{asset:|^-{3,}$/.test(c.trim()));
  const target = paragraphs[Math.max(0, Math.min(paragraphs.length - 1, Math.round(paragraphs.length * fraction) - 1))];
  const at = target ? target.i + 1 : chunks.length;
  chunks.splice(at, 0, `{{asset:${assetId}}}`);
  return chunks.join("\n\n");
}

export function assetIds(body: string): string[] {
  return parseStoryText(body).flatMap((b) => (b.type === "asset" ? [b.id] : []));
}
