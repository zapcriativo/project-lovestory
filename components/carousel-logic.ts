// Regras puras do carrossel da home (gesto de deslizar e índice com laço).

export const AUTO_MS = 12000;
export const SWIPE_MIN_PX = 50;
/** Acima disso o movimento conta como arrasto (e não como clique). */
export const DRAG_SLOP_PX = 10;

export type SwipeResult = "next" | "prev" | "none";

/** Decide o gesto: deslizar para a esquerda avança, para a direita volta. Movimento mais vertical que horizontal é scroll. */
export function swipeDirection(dx: number, dy: number, width: number): SwipeResult {
  const limit = Math.min(SWIPE_MIN_PX, Math.max(30, width * 0.15));
  if (Math.abs(dx) < limit) return "none";
  if (Math.abs(dx) < Math.abs(dy) * 1.2) return "none";
  return dx < 0 ? "next" : "prev";
}

export function isDrag(dx: number, dy: number): boolean {
  return Math.hypot(dx, dy) > DRAG_SLOP_PX;
}

/** Próximo índice com laço nas pontas. */
export function stepIndex(index: number, delta: 1 | -1, total: number): number {
  if (total <= 0) return 0;
  return (index + delta + total) % total;
}
