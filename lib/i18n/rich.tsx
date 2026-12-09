import { Fragment, type ReactNode } from "react";

/**
 * Texto com marcação simples dentro da tradução: `Ainda faltam <em>{title}</em>` → o React renderiza o trecho
 * entre as tags com o componente dado. Só as tags passadas em `tags` são reconhecidas (sem aninhamento).
 *
 *   rich(t("reader.endSampleBody", { title }), { em: (children) => <em className="text-cream">{children}</em> })
 */
export function rich(text: string, tags: Record<string, (children: string) => ReactNode>): ReactNode {
  const names = Object.keys(tags);
  if (!names.length) return text;
  const pattern = new RegExp(`<(${names.join("|")})>([\\s\\S]*?)</\\1>`, "g");
  const out: ReactNode[] = [];
  let last = 0;
  let key = 0;
  for (const match of text.matchAll(pattern)) {
    const index = match.index ?? 0;
    if (index > last) out.push(text.slice(last, index));
    out.push(<Fragment key={key++}>{tags[match[1]](match[2])}</Fragment>);
    last = index + match[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out.length === 1 && typeof out[0] === "string" ? out[0] : <>{out}</>;
}
