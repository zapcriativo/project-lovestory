import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url));

// Testes de integração contra o Postgres local (precisa de `pnpm db:pg:up`/`db:pg:reset`).
export default defineConfig({
  resolve: { alias: { "@": at("./"), "server-only": at("./tests/stubs/server-only.ts") } },
  // Um arquivo por vez: os testes mexem em tabelas globais (ex.: janelas do grátis do mês).
  test: { fileParallelism: false, include: ["tests/integration/**/*.itest.ts"], environment: "node", testTimeout: 20000 },
});
