import "server-only";
import { Pool } from "pg";
import { drizzle } from "drizzle-orm/node-postgres";
import { sql } from "drizzle-orm";
import * as schema from "./schema";
import { pgPoolConfig } from "./ssl";

/**
 * Acesso ao Postgres (Drizzle + `pg`). Há DOIS pools, com logins diferentes:
 *
 *  - APP (`DATABASE_URL_APP`, login `app_authenticator`): tráfego de usuárias. O login não tem permissão
 *    nenhuma por si só (NOINHERIT): só consegue virar `anon`/`authenticated` dentro de uma transação aberta
 *    por `withViewer`, e o RLS do banco decide o que cada papel vê. Não existe outra porta para esse pool.
 *  - SERVICE (`DATABASE_URL_SERVICE`, login `app_service`): só webhook de pagamento e seed. Vira `service_role`
 *    (ignora RLS) por `withServiceDb`. NÃO importe `withServiceDb` fora de `lib/billing/index.ts` e scripts.
 *
 * Pools ficam em `globalThis` (o hot reload do Next recarrega módulos e vazaria conexões) e são criados
 * sob demanda (importar este módulo não conecta nem exige variáveis, o que mantém o `next build` simples).
 * `max` baixo: em serverless cada instância abre o seu pool; ajuste com DATABASE_POOL_MAX se precisar.
 */

type Db = ReturnType<typeof makeDb>;
/** Transação aberta (é o que `withViewer`/`withServiceDb` entregam ao callback). */
export type Tx = Parameters<Parameters<Db["transaction"]>[0]>[0];

const globalForDb = globalThis as unknown as { __appDb?: Db; __serviceDb?: Db; __appPool?: Pool; __servicePool?: Pool };

function makePool(url: string | undefined, name: string, defaultMax: number) {
  if (!url) throw new Error(`${name} não está definida (ver .env.example).`);
  const max = Number(process.env.DATABASE_POOL_MAX) || defaultMax;
  const pool = new Pool({ ...pgPoolConfig(url), max, idleTimeoutMillis: 10_000, connectionTimeoutMillis: 10_000 });
  // Sem isto, uma conexão ociosa derrubada pelo servidor vira "unhandled error" e mata o processo.
  pool.on("error", (err) => console.error(`[db] erro em conexão ociosa (${name}):`, err.message));
  return pool;
}

function makeDb(pool: Pool) {
  return drizzle(pool, { schema });
}

function appDb(): Db {
  if (!globalForDb.__appDb) {
    globalForDb.__appPool = makePool(process.env.DATABASE_URL_APP, "DATABASE_URL_APP", 5);
    globalForDb.__appDb = makeDb(globalForDb.__appPool);
  }
  return globalForDb.__appDb;
}

function serviceDb(): Db {
  if (!globalForDb.__serviceDb) {
    globalForDb.__servicePool = makePool(process.env.DATABASE_URL_SERVICE, "DATABASE_URL_SERVICE", 2);
    globalForDb.__serviceDb = makeDb(globalForDb.__servicePool);
  }
  return globalForDb.__serviceDb;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Roda `fn` numa transação com a identidade de quem está lendo, para o RLS valer (equivale ao antigo
 * cliente supabase com a sessão da pessoa):
 *  - `userId` string  -> papel `authenticated`, com `request.jwt.claims.sub = userId` (lido por `auth.uid()`);
 *  - `null`           -> papel `anon` (visitante), sem claims.
 * Tudo é `SET LOCAL`/`set_config(..., true)`: some no commit/rollback e nunca vaza para a próxima pessoa
 * que pegar a mesma conexão do pool. O `userId` vai SEMPRE como parâmetro (nunca concatenado) e só aceita uuid.
 *
 * Uma transação por chamada: agrupe as leituras independentes de uma tela dentro de UM callback
 * (queries na mesma `tx` são enfileiradas na mesma conexão) e NÃO chame outra `withViewer` de dentro do
 * callback (ocuparia uma 2ª conexão do pool e, com pool pequeno, pode travar).
 */
export async function withViewer<T>(userId: string | null, fn: (tx: Tx) => Promise<T>): Promise<T> {
  if (userId !== null && !UUID.test(userId)) throw new Error("withViewer: userId inválido.");
  return appDb().transaction(async (tx) => {
    if (userId) {
      await tx.execute(
        sql`select set_config('request.jwt.claims', json_build_object('sub', ${userId}::text, 'role', 'authenticated')::text, true)`,
      );
      await tx.execute(sql`set local role authenticated`);
    } else {
      await tx.execute(sql`select set_config('request.jwt.claims', json_build_object('role', 'anon')::text, true)`);
      await tx.execute(sql`set local role anon`);
    }
    return fn(tx);
  });
}

/**
 * Transação com o papel `service_role` (ignora RLS). SÓ onde a regra já foi checada: webhook de pagamento
 * (`lib/billing/index.ts`) e seed. Nunca com dados vindos da usuária sem validação.
 */
export async function withServiceDb<T>(fn: (tx: Tx) => Promise<T>): Promise<T> {
  return serviceDb().transaction(async (tx) => {
    await tx.execute(sql`set local role service_role`);
    return fn(tx);
  });
}

/** Código SQLSTATE de um erro do Postgres (o Drizzle embrulha o erro do `pg` em `cause`). */
export function pgErrorCode(error: unknown): string | undefined {
  let e: unknown = error;
  for (let i = 0; i < 3 && e && typeof e === "object"; i++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code)) return code;
    e = (e as { cause?: unknown }).cause;
  }
  return undefined;
}

/** Mensagem do erro do Postgres (o Drizzle embrulha o erro do `pg` em `cause`; a mensagem de cima é só "Failed query"). */
export function pgErrorMessage(error: unknown): string {
  let e: unknown = error;
  for (let i = 0; i < 3 && e && typeof e === "object"; i++) {
    const code = (e as { code?: unknown }).code;
    if (typeof code === "string" && /^[0-9A-Z]{5}$/.test(code) && typeof (e as { message?: unknown }).message === "string") {
      return (e as { message: string }).message;
    }
    e = (e as { cause?: unknown }).cause;
  }
  return error instanceof Error ? error.message : "";
}

/** Executor de transações curtas com a identidade de uma pessoa (o pipeline passa isto adiante em vez de uma `tx`). */
export type DbRunner = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;

/** `DbRunner` da pessoa `userId`: cada chamada abre (e fecha) a sua transação via `withViewer`. */
export function viewerDb(userId: string): DbRunner {
  return (fn) => withViewer(userId, fn);
}

/** Fecha os pools (testes e scripts; o app não precisa). */
export async function closeDbPools() {
  await Promise.all([globalForDb.__appPool?.end(), globalForDb.__servicePool?.end()]);
  globalForDb.__appPool = globalForDb.__servicePool = undefined;
  globalForDb.__appDb = globalForDb.__serviceDb = undefined;
}
