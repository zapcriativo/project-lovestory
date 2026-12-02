"use client";

import Link from "next/link";
import Image from "next/image";
import { useEffect, useState } from "react";
import { buttonStyles, cx, Icon } from "@/components/ui";

export type HeroSlide = {
  slug: string;
  title: string;
  tagline: string | null;
  coverUrl: string | null;
  coverAlt: string | null;
  ctaHref: string;
  ctaLabel: string;
};

export function HeroCarousel({ slides }: { slides: HeroSlide[] }) {
  const [index, setIndex] = useState(0);

  useEffect(() => {
    if (slides.length < 2) return;
    const id = setInterval(() => setIndex((i) => (i + 1) % slides.length), 8000);
    return () => clearInterval(id);
  }, [slides.length]);

  if (!slides.length) return null;
  const slide = slides[index];

  return (
    <section
      aria-roledescription="carrossel"
      aria-label="Séries em destaque"
      className="relative -mx-4 overflow-hidden md:mx-0 md:rounded-2xl"
    >
      <div className="relative min-h-[420px] md:min-h-[440px]">
        {slide.coverUrl ? (
          <Image
            key={slide.slug}
            src={slide.coverUrl}
            alt={slide.coverAlt ?? ""}
            fill
            priority
            sizes="(min-width: 1152px) 1152px, 100vw"
            className="object-cover object-[70%_25%] animate-[fade_0.6s_ease]"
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

        <div className="relative flex min-h-[420px] max-w-xl flex-col justify-end gap-5 px-6 pb-14 md:min-h-[440px] md:px-10">
          <p className="text-xs font-semibold tracking-[0.25em] text-cream/90">SÉRIE EM DESTAQUE</p>
          <h1 className="font-serif text-5xl leading-[1.02] text-cream md:text-6xl">{slide.title}</h1>
          {slide.tagline && <p className="max-w-md text-lg text-cream/85">{slide.tagline}</p>}
          <div className="flex items-center gap-3">
            <Link href={slide.ctaHref} className={buttonStyles.primary}>
              {slide.ctaLabel} <Icon name="arrow-right" />
            </Link>
            <Link href={`/historia/${slide.slug}`} className={buttonStyles.icon} aria-label={`Ver detalhes de ${slide.title}`}>
              <Icon name="bookmark" />
            </Link>
          </div>
        </div>

        {slides.length > 1 && (
          <div className="absolute inset-x-0 bottom-5 flex justify-center gap-2">
            {slides.map((s, i) => (
              <button
                key={s.slug}
                type="button"
                onClick={() => setIndex(i)}
                aria-label={`Mostrar ${s.title}`}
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
