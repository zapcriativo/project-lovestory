"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useT } from "@/lib/i18n/client";
import { cx, Icon } from "@/components/ui";

/**
 * Fileira horizontal com rolagem e scroll-snap (CSS). No celular: arrastar/rolar com o dedo; em telas médias para cima:
 * setas ‹ › (botões de verdade, alcançáveis por teclado, desabilitados nas pontas; somem se tudo cabe). Os itens
 * (`<li>` quando `as="ul"`, ou qualquer elemento) vêm como filhos, já renderizados no servidor; cada um precisa ter a
 * própria largura (ex.: `w-36`). O espaçamento entre eles vem de `trackClassName` (ex.: `gap-4`). A barra de rolagem fica escondida (`no-scrollbar`).
 */
export function Carousel({
  label,
  as: Tag = "div",
  children,
  className,
  trackClassName,
}: {
  /** Nome da região para leitores de tela (ex.: "Séries"). */
  label: string;
  as?: "div" | "ul";
  children: ReactNode;
  className?: string;
  trackClassName?: string;
}) {
  const t = useT();
  const track = useRef<HTMLDivElement | HTMLUListElement | null>(null);
  const [edges, setEdges] = useState({ start: true, end: true });

  const measure = useCallback(() => {
    const el = track.current;
    if (!el) return;
    const max = el.scrollWidth - el.clientWidth;
    // Tolerância de 2px por arredondamento de subpixel.
    setEdges((prev) => {
      const next = { start: el.scrollLeft <= 2, end: el.scrollLeft >= max - 2 };
      return prev.start === next.start && prev.end === next.end ? prev : next;
    });
  }, []);

  useEffect(() => {
    const el = track.current;
    if (!el) return;
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    for (const child of Array.from(el.children)) ro.observe(child);
    return () => ro.disconnect();
  }, [measure, children]);

  const scrollBy = (dir: -1 | 1) => {
    const el = track.current;
    if (!el) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    el.scrollBy({ left: dir * Math.max(el.clientWidth * 0.8, 120), behavior: reduced ? "auto" : "smooth" });
  };

  const overflowing = !(edges.start && edges.end);
  const arrow =
    "absolute top-1/2 z-10 hidden size-10 -translate-y-1/2 items-center justify-center rounded-full border border-line bg-night/90 text-cream shadow-lg transition hover:border-rose hover:text-rose focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose disabled:pointer-events-none disabled:opacity-30";

  return (
    <div role="region" aria-roledescription={t("carousel.roleDescription")} aria-label={label} className={cx("relative", className)}>
      {/* Tag dinâmica: ul (itens li) ou div (itens livres). */}
      <Tag
        ref={track as never}
        onScroll={measure}
        className={cx(
          "no-scrollbar -mx-4 flex snap-x snap-proximity overflow-x-auto px-4 pb-1 pt-1 *:shrink-0 *:snap-start md:mx-0 md:px-0",
          trackClassName,
        )}
      >
        {children}
      </Tag>
      <button
        type="button"
        onClick={() => scrollBy(-1)}
        disabled={edges.start}
        aria-label={t("carousel.prev")}
        className={cx(arrow, "left-1", overflowing && "md:flex")}
        tabIndex={overflowing ? 0 : -1}
      >
        <Icon name="arrow-left" className="size-5" />
      </button>
      <button
        type="button"
        onClick={() => scrollBy(1)}
        disabled={edges.end}
        aria-label={t("carousel.next")}
        className={cx(arrow, "right-1", overflowing && "md:flex")}
        tabIndex={overflowing ? 0 : -1}
      >
        <Icon name="arrow-right" className="size-5" />
      </button>
    </div>
  );
}
