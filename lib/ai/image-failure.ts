import { VeniceBlockedError, VeniceBlurredError, VeniceError } from "@/lib/venice/errors";

// Classifica a falha de UMA tentativa de imagem (Seedream ou Qwen) para decidir o fallback e somar o custo.
// Puro (sem rede), testado em tests/intimate-image.test.ts.

/** "blurred" = x-venice-is-blurred; "blocked" = moderação (422, x-venice-is-content-violation, sem imagem); "error" = o resto. */
export type ImageFailureKind = "blurred" | "blocked" | "error";

export function failureKind(e: unknown): { kind: ImageFailureKind; billed: number; message: string } {
  if (e instanceof VeniceBlurredError) return { kind: "blurred", billed: e.billed, message: e.message };
  if (e instanceof VeniceBlockedError) return { kind: "blocked", billed: e.billed, message: e.message };
  if (e instanceof VeniceError && e.status === 422) return { kind: "blocked", billed: 0, message: e.message };
  if (e instanceof VeniceError) return { kind: "error", billed: 0, message: e.message };
  return { kind: "error", billed: 0, message: e instanceof Error ? e.message : "Erro inesperado." };
}
