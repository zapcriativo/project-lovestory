// IP do cliente para limite de tentativas. Cabeçalhos de IP são forjáveis por qualquer cliente: só valem atrás de um
// proxy confiável que os sobrescreva (ex.: Vercel). Sem TRUST_PROXY=true nenhum cabeçalho é lido.
import { isIP } from "node:net";

type Env = Record<string, string | undefined>;

/** Cabeçalhos a consultar, em ordem. Vazio quando o proxy não é confiável. */
export function trustedIpHeaders(env: Env = process.env): string[] {
  if (env.TRUST_PROXY !== "true") return [];
  const list = (env.TRUSTED_IP_HEADER ?? "")
    .split(",")
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  return list.length ? list : ["x-forwarded-for"];
}

/** IP (v4/v6 válido) do primeiro cabeçalho confiável presente; null se não houver. Em listas, vale o primeiro IP. */
export function clientIpFromHeaders(headers: { get(name: string): string | null }, env: Env = process.env): string | null {
  for (const name of trustedIpHeaders(env)) {
    const first = headers.get(name)?.split(",")[0]?.trim();
    if (first && isIP(first)) return first.toLowerCase();
  }
  return null;
}
