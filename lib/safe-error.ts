/**
 * Mensagem de erro segura para mostrar ao admin (e gravar em generation_jobs.error). Erro do banco (Drizzle/pg,
 * que traz o SQL e os parâmetros), do S3/AWS SDK, pilha de chamadas ou texto longo/multilinha NUNCA saem:
 * viram `fallback` (pt-BR genérico) e o erro completo vai para o log do servidor. Mensagens curtas escritas
 * pelo próprio app (ex.: "Falha ao salvar a capa.") e as da Venice passam.
 */
const TECHNICAL = /(failed query|\bparams?:|\bselect\b.+\bfrom\b|\binsert into\b|\bupdate\b.+\bset\b|\bdelete from\b|\bat \S+ \(|\.(ts|js|mjs):\d+|ECONN|ETIMEDOUT|ENOTFOUND|password|secret|postgres(ql)?:\/\/|AccessDenied|SignatureDoesNotMatch|InvalidAccessKey|\$metadata)/i;

export function publicErrorMessage(e: unknown, fallback: string): string {
  const message = e instanceof Error ? e.message.trim() : "";
  const technical =
    !message ||
    message.length > 300 ||
    message.includes("\n") ||
    TECHNICAL.test(message) ||
    (typeof e === "object" && e !== null && ("cause" in e || "$metadata" in e || "code" in e && typeof (e as { code?: unknown }).code === "string" && /^[0-9A-Z]{5}$/.test((e as { code: string }).code)));
  if (technical) {
    console.error(`[erro] ${fallback}`, e);
    return fallback;
  }
  return message;
}
