import "server-only";
import { Pool } from "pg";
import { pgPoolConfig } from "@/lib/db/ssl";

/**
 * Pool do login do Better Auth (DATABASE_URL, papel `app_auth`: escreve no schema `auth` e só pergunta se o perfil existe).
 * NÃO use para ler conteúdo; isso passa por outro login, com RLS (Fase 2).
 */
const globalForPool = globalThis as unknown as { __authPool?: Pool };
export const authPool = (globalForPool.__authPool ??= new Pool({ ...pgPoolConfig(process.env.DATABASE_URL), max: 5 }));
