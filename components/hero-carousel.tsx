"use client";

import Link from "next/link";
import Image from "next/image";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { IntensityFlames } from "@/components/story-badges";
import { useT } from "@/lib/i18n/client";
import { buttonStyles, cx, Icon } from "@/components/ui";
import { AUTO_MS, isDrag, stepIndex, swipeDirection } from "@/components/carousel-logic";

export type HeroSlide = {
  slug: string;
  title: string;
  tagline: string | null;
  coverUrl: string | null;
  coverAlt: string | null;
  ctaHref: string;
  ctaLabel: string;
  /** "15 min · narrada" */
  meta?: string;
  /** Só a amostra grátis para esta pessoa. */
  locked?: boolean;
  /** História sempre grátis (selo "Grátis"). */
  alwaysFree?: boolean;
  /** Tags da história (só a de intensidade é usada: corações em chamas na meta). */
  tags?: { slug: string; name: string; kind: string }[];
};

function subscribeReducedMotion(cb: () => void) {
  const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
  mq.addEventListener("change", cb);
  return () => mq.removeEventListener("change", cb);
}
function subscribeVisibility(cb: () => void) {
  document.addEventListener("visibilitychange", cb);
  return () => document.removeEventListener("visibilitychange", cb);
}

export function HeroCarousel({ slides }: { slides: HeroSlide[] }) {
  const t = useT();
  const [index, setIndex] = useState(0);
  const [hovering, setHovering] = useState(false);
  const [pressed, setPressed] = useState(false);
  const [focused, setFocused] = useState(false);
  // Cada interação reinicia a contagem de 12 s antes de a troca automática voltar.
  const [bump, setBump] = useState(0);
  const reduced = useSyncExternalStore(
    subscribeReducedMotion,
    () => window.matchMedia("(prefers-reduced-motion: reduce)").matches,
    () => false,
  );
  const hidden = useSyncExternalStore(
    subscribeVisibility,
    () => document.visibilityState === "hidden",
    () => false,
  );
  const total = slides.length;
  const paused = hovering || pressed || focused || hidden;
  const auto = total > 1 && !reduced && !paused;

  const go = useCallback(
    (delta: 1 | -1) => {
      setIndex((i) => stepIndex(i, delta, total));
      setBump((b) => b + 1);
    },
    [total],
  );

  useEffect(() => {
    if (!auto) return;
    const id = setTimeout(() => setIndex((i) => stepIndex(i, 1, total)), AUTO_MS);
    return () => clearTimeout(id);
  }, [auto, index, bump, total]);

  const start = useRef<{ x: number; y: number } | null>(null);
  const dragged = useRef(false);

  if (!total) return null;

  function onPointerDown(e: React.PointerEvent) {
    if (e.pointerType === "mouse" && e.button !== 0) return;
    start.current = { x: e.clientX, y: e.clientY };
    dragged.current = false;
    setPressed(true);
  }
  function onPointerUp(e: React.PointerEvent) {
    const s = start.current;
    start.current = null;
    setPressed(false);
    setBump((b) => b + 1);
    if (!s) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    dragged.current = isDrag(dx, dy);
    const dir = swipeDirection(dx, dy, e.currentTarget.getBoundingClientRect().width);
    if (dir !== "none") go(dir === "next" ? 1 : -1);
  }
  function onPointerCancel() {
    start.current = null;
    setPressed(false);
    setBump((b) => b + 1);
  }
  function onKeyDown(e: React.KeyboardEvent) {
    if (total < 2 || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "ArrowRight") {
      e.preventDefault();
      go(1);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      go(-1);
    }
  }

  return (
    <section
      aria-roledescription={t("hero.carousel")}
      aria-label={t("hero.label")}
      tabIndex={0}
      onKeyDown={onKeyDown}
      onPointerDown={onPointerDown}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerCancel}
      onPointerEnter={(e) => e.pointerType === "mouse" && setHovering(true)}
      onPointerLeave={(e) => {
        if (e.pointerType === "mouse") {
          setHovering(false);
          if (start.current) onPointerCancel();
        }
      }}
      onFocus={(e) => setFocused(e.currentTarget.matches(":focus-visible") || e.target.matches(":focus-visible"))}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setFocused(false);
      }}
      onDragStart={(e) => e.preventDefault()}
      onClickCapture={(e) => {
        // Um arrasto não deve virar clique em "Ler"/"Detalhes".
        if (dragged.current) {
          e.preventDefault();
          e.stopPropagation();
          dragged.current = false;
        }
      }}
      className="relative -mx-4 touch-pan-y select-none overflow-hidden outline-none focus-visible:ring-2 focus-visible:ring-rose md:mx-0 md:rounded-2xl"
    >
      <div aria-live={auto ? "off" : "polite"} className="relative min-h-[480px] md:min-h-[440px]">
        {slides.map((slide, i) => {
          const active = i === index;
          return (
            <div
              key={slide.slug}
              role="group"
              aria-roledescription={t("hero.slide")}
              aria-label={t("hero.slideOf", { n: i + 1, total })}
              aria-hidden={!active}
              inert={!active}
              className={cx(
                "absolute inset-0 transition-opacity duration-1000 ease-in-out motion-reduce:transition-none",
                active ? "opacity-100" : "pointer-events-none opacity-0",
              )}
            >
              <Slide slide={slide} priority={i === 0} />
            </div>
          );
        })}

        {total > 1 && (
          <div className="absolute inset-x-0 bottom-5 flex justify-center gap-2">
            {slides.map((s, i) => (
              <button
                key={s.slug}
                type="button"
                onClick={() => {
                  setIndex(i);
                  setBump((b) => b + 1);
                }}
                aria-label={t("hero.show", { title: s.title })}
                aria-current={i === index}
                className={cx("size-2.5 rounded-full transition", i === index ? "bg-rose" : "bg-cream/40 hover:bg-cream/70")}
              />
            ))}
          </div>
        )}
      </div>
    </section>
  );
}

function Slide({ slide, priority }: { slide: HeroSlide; priority: boolean }) {
  const t = useT();
  return (
    <>
      {slide.coverUrl ? (
        <Image
          src={slide.coverUrl}
          alt={slide.coverAlt ?? ""}
          fill
          priority={priority}
          draggable={false}
          sizes="(min-width: 1152px) 1152px, 100vw"
          className="object-cover object-[70%_25%]"
        />
      ) : (
        <div
          className="absolute inset-0"
          style={{
            background:
              "radial-gradient(ellipse at 75% 30%, #8a3b4f, transparent 60%), radial-gradient(ellipse at 95% 90%, #4b2a5e, transparent 55%), radial-gradient(circle at 60% 15%, rgba(232,180,106,0.35), transparent 30%), #24141e",
          }}
        />
      )}
      <div className="absolute inset-0 bg-gradient-to-r from-night via-night/70 to-transparent" />
      <div className="absolute inset-0 bg-gradient-to-t from-night via-transparent to-transparent" />

      <div className="relative flex min-h-[480px] max-w-xl flex-col justify-end gap-4 px-6 pb-14 md:gap-5 md:min-h-[440px] md:px-10">
        <p className="text-xs font-semibold tracking-[0.25em] text-cream/90">{t("discover.featured")}</p>
        <h1 className="font-serif text-4xl leading-[1.02] text-cream sm:text-5xl md:text-6xl">{slide.title}</h1>
        {slide.tagline && <p className="max-w-md text-lg text-cream/85">{slide.tagline}</p>}
        {(slide.meta || slide.locked || slide.alwaysFree || slide.tags?.some((t) => t.kind === "intensity")) && (
          <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-cream/80">
            {slide.meta && (
              <span className="inline-flex items-center gap-1.5">
                <Icon name="clock" className="size-4" /> {slide.meta}
              </span>
            )}
            <IntensityFlames tags={slide.tags} withLabel />
            {slide.alwaysFree && (
              <span className="inline-flex items-center gap-1.5 font-medium text-lilac">
                <Icon name="unlock" className="size-4" /> {t("storyMeta.freeWhole")}
              </span>
            )}
            {slide.locked && !slide.alwaysFree && (
              <span className="inline-flex items-center gap-1.5">
                <Icon name="lock" className="size-4" /> {t("common.sampleFree")}
              </span>
            )}
          </p>
        )}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 [&>a]:whitespace-nowrap">
          <Link href={slide.ctaHref} draggable={false} className={buttonStyles.primary}>
            {slide.ctaLabel} <Icon name="arrow-right" />
          </Link>
          <Link href={`/historia/${slide.slug}`} draggable={false} className={buttonStyles.outline} aria-label={t("hero.detailsOf", { title: slide.title })}>
            {t("hero.details")}
          </Link>
        </div>
      </div>
    </>
  );
}
