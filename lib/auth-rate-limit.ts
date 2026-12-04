import "server-only";
import { createHash } from "node:crypto";
import { authPool } from "@/lib/auth-db";

/**
 * Limite de tentativas das server actions de entrar/criar conta. O limite do Better Auth só vale no handler HTTP
 * (`/api/auth/*`); `auth.api.*` chamado direto o contorna, então as actions contam aqui.
 *
 * Armazenamento: tabela `auth.rate_limit` (a mesma do Better Auth, chaves com prefixo `act:` para não colidir),
 * no Postgres, porque memória não vale em serverless. Janela fixa por chave, contador atômico (um upsert só).
 * A chave leva o e-mail em hash (sem e-mail em claro no banco). Sem IP confiável (dev local) o balde é por e-mail,
 * nunca um balde global.
 */
export const AUTH_LIMITS = {
  /** Por e-mail + IP. */
  perEmailIp: { max: 5, windowSeconds: 600 },
  /** Por IP (todas as contas), só quando o IP é confiável. */
  perIp: { max: 30, windowSeconds: 600 },
} as const;

export const TOO_MANY_MESSAGE = "Muitas tentativas. Tente de novo em alguns minutos.";

export class RateLimitedError extends Error {
  constructor(readonly retryAfterSeconds: number) {
    super(TOO_MANY_MESSAGE);
  }
}

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Chaves a consumir em uma tentativa (pura; testável). */
export function rateLimitKeys(action: "signin" | "signup", email: string, ip: string | null) {
  const hash = createHash("sha256").update(normalizeEmail(email)).digest("hex").slice(0, 32);
  const keys: { key: string; max: number; windowSeconds: number }[] = [{ key: `act:${action}:e:${hash}|${ip ?? "noip"}`, ...AUTH_LIMITS.perEmailIp }];
  if (ip) keys.push({ key: `act:${action}:ip:${ip}`, ...AUTH_LIMITS.perIp });
  return keys;
}

type Queryable = { query: (text: string, values: unknown[]) => Promise<{ rows: { count: number; last_request: string }[] }> };

/** Consome uma tentativa na chave. Devolve se passou e quantos segundos faltam para a janela fechar. */
export async function consume(db: Queryable, key: string, max: number, windowSeconds: number, now = Date.now()) {
  const windowMs = windowSeconds * 1000;
  const { rows } = await db.query(
    `insert into auth.rate_limit (key, count, last_request) values ($1, 1, $2::bigint)
     on conflict (key) do update set
       count = case when auth.rate_limit.last_request <= $2::bigint - $3::bigint then 1 else auth.rate_limit.count + 1 end,
       last_request = case when auth.rate_limit.last_request <= $2::bigint - $3::bigint then $2::bigint else auth.rate_limit.last_request end
     returning count, last_request`,
    [key, now, windowMs],
  );
  const row = rows[0];
  const retryAfter = Math.max(1, Math.ceil((Number(row.last_request) + windowMs - now) / 1000));
  return { allowed: row.count <= max, retryAfterSeconds: retryAfter };
}

/** Lança RateLimitedError se passou do limite. last_request guarda o INÍCIO da janela (diferente do Better Auth). */
export async function enforceAuthRateLimit(action: "signin" | "signup", email: string, ip: string | null) {
  let blocked: number | null = null;
  for (const { key, max, windowSeconds } of rateLimitKeys(action, email, ip)) {
    const r = await consume(authPool, key, max, windowSeconds);
    if (!r.allowed) blocked = Math.max(blocked ?? 0, r.retryAfterSeconds);
  }
  // Limpeza esporádica das janelas vencidas (só chaves `act:`).
  if (Math.random() < 0.02) {
    await authPool.query("delete from auth.rate_limit where key like 'act:%' and last_request < $1", [Date.now() - 3600_000]).catch(() => undefined);
  }
  if (blocked !== null) throw new RateLimitedError(blocked);
}

/** Login certo: a pessoa legítima não fica gastando a cota de tentativas. */
export async function clearEmailBucket(action: "signin" | "signup", email: string, ip: string | null) {
  const [first] = rateLimitKeys(action, email, ip);
  await authPool.query("delete from auth.rate_limit where key = $1", [first.key]).catch(() => undefined);
}
