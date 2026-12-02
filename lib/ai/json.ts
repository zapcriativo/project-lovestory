/** Lê JSON mesmo quando o modelo embrulha em ```json ... ``` ou adiciona texto em volta. */
export function parseJsonLoose<T>(text: string): T {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  const raw = fenced ? fenced[1] : text;
  const start = raw.indexOf("{");
  const end = raw.lastIndexOf("}");
  if (start === -1 || end <= start) throw new Error("Resposta da IA sem JSON.");
  return JSON.parse(raw.slice(start, end + 1)) as T;
}
