import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

const at = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  // `server-only` falha fora do servidor do Next; nos testes vira um módulo vazio.
  resolve: { alias: { "@": at("./"), "server-only": at("./tests/stubs/server-only.ts") } },
  test: { include: ["tests/**/*.test.ts"], environment: "node" },
});
