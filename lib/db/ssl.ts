/**
 * SSL das conexões com o Postgres, controlado por DATABASE_SSL (o local não usa SSL; o Railway usa certificado
 * autoassinado, então "verificar" falharia):
 *  - vazio ou "disable": sem SSL (Postgres local);
 *  - "require": conexão criptografada SEM validar o certificado (o que o Railway precisa);
 *  - "verify": criptografada e validando o certificado (use se o servidor tiver certificado de uma autoridade pública).
 * Parâmetros `sslmode=` na URL são removidos: o `pg` os trata como "verify-full" e sobrescreveria esta configuração.
 * Sem `server-only` de propósito: é função pura, usada por `client.ts`, `auth-db.ts` e testes.
 */
export type PgSsl = false | { rejectUnauthorized: boolean };

export function pgSslFromEnv(env: Record<string, string | undefined> = process.env): PgSsl {
  const mode = (env.DATABASE_SSL ?? "").trim().toLowerCase();
  if (mode === "" || mode === "disable" || mode === "false") return false;
  if (mode === "require" || mode === "true") return { rejectUnauthorized: false };
  if (mode === "verify") return { rejectUnauthorized: true };
  throw new Error(`DATABASE_SSL inválida: "${mode}" (use vazio, require ou verify).`);
}

/** Opções do `pg.Pool` para uma URL: tira `sslmode` e aplica DATABASE_SSL. */
export function pgPoolConfig(url: string | undefined, env: Record<string, string | undefined> = process.env) {
  let connectionString = url;
  if (url) {
    try {
      const u = new URL(url);
      u.searchParams.delete("sslmode");
      connectionString = u.toString();
    } catch {
      // URL inválida: deixa o `pg` reclamar.
    }
  }
  const ssl = pgSslFromEnv(env);
  return ssl ? { connectionString, ssl } : { connectionString };
}
