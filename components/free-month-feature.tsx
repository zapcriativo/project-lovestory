import Link from "next/link";
import type { CatalogStory } from "@/lib/data";
import { StoryCover } from "@/components/story-cover";
import { durationLabel, freeUntilLabel } from "@/components/story-meta";
import { IntensityFlames } from "@/components/story-badges";
import { getT } from "@/lib/i18n/server";
import { Badge, buttonStyles, cx, Icon } from "@/components/ui";

/**
 * Destaque da "grátis do mês": a história aberta inteira (texto + narração) para todas as contas até o fim da janela.
 * `variant="hero"` no Descobrir; `"compact"` em Biblioteca/Personagem.
 */
export async function FreeMonthFeature({
  story,
  hasPremium,
  progress,
  variant = "hero",
}: {
  story: CatalogStory;
  hasPremium: boolean;
  /** Fração do texto já lida (0–1), se a pessoa começou. */
  progress?: number | null;
  variant?: "hero" | "compact";
}) {
  const t = await getT();
  const until = freeUntilLabel(story.free_until, t.locale);
  const duration = durationLabel(story);
  const pct = progress ? Math.round(progress * 100) : 0;
  const readLabel = pct > 0 && pct < 100 ? t("story.readContinue", { pct }) : hasPremium ? t("cta.readNow") : t("cta.readFree");
  const titleId = `free-month-${variant}`;

  const actions = (
    <div className="flex flex-wrap items-center gap-3">
      <Link href={`/ler/${story.slug}`} className={buttonStyles.primary}>
        <Icon name="book" /> {readLabel}
      </Link>
      {story.has_narration && (
        <Link href={`/ler/${story.slug}?ouvir=1`} className={buttonStyles.outline}>
          <Icon name="headphones" /> {t("cta.listen")}
        </Link>
      )}
    </div>
  );

  if (variant === "compact") {
    return (
      <section aria-labelledby={titleId} className="flex items-center gap-4 rounded-2xl border border-amber/40 bg-gradient-to-r from-amber/10 to-wine/60 p-3 sm:p-4">
        <Link href={`/historia/${story.slug}`} className="w-20 shrink-0 sm:w-24" tabIndex={-1} aria-hidden>
          <StoryCover story={story} showTitle={false} sizes="96px" className="rounded-lg ring-1 ring-amber/50" />
        </Link>
        <div className="min-w-0 flex-1 space-y-1.5">
          <p className="flex items-center gap-1.5 text-xs font-semibold tracking-widest text-amber">
            <Icon name="gift" className="size-4" /> {t("freeMonth.eyebrow")}
          </p>
          <h2 id={titleId} className="truncate font-serif text-xl text-cream">
            <Link href={`/historia/${story.slug}`} className="hover:text-rose">
              {story.title}
            </Link>
          </h2>
          <p className="text-xs text-muted">
            {hasPremium ? t("freeMonth.wholeForAll") : story.has_narration ? t("freeMonth.wholeNarrated") : t("freeMonth.wholeNoSubscription")}
            {until ? t("freeMonth.untilInline", { date: until }) : ""}
            {duration ? ` · ${duration}` : ""}
          </p>
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 pt-1">
            <Link href={`/ler/${story.slug}`} className="inline-flex items-center gap-1.5 text-sm font-semibold text-amber hover:underline">
              {readLabel} <Icon name="arrow-right" className="size-4" />
            </Link>
            <IntensityFlames tags={story.tags} size="xs" />
          </div>
        </div>
      </section>
    );
  }

  return (
    <section
      aria-labelledby={titleId}
      className="relative overflow-hidden rounded-2xl border border-amber/40 bg-gradient-to-br from-wine via-plum to-night p-5 md:p-8"
    >
      <div className="pointer-events-none absolute -right-16 -top-16 size-64 rounded-full bg-amber/15 blur-3xl" aria-hidden />
      <div className="relative grid gap-6 md:grid-cols-[200px_1fr] md:items-center md:gap-8">
        <Link href={`/historia/${story.slug}`} className="mx-auto w-40 md:w-full" tabIndex={-1} aria-hidden>
          <StoryCover story={story} sizes="(min-width: 768px) 200px, 160px" className="shadow-2xl shadow-black/40 ring-2 ring-amber/60" />
        </Link>
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Badge tone="amber">
              <Icon name="gift" className="size-3.5" /> {t("common.freeMonth")}
            </Badge>
            {until && <span className="text-xs text-cream/80">{t("freeMonth.until", { date: until })}</span>}
          </div>
          <h2 id={titleId} className="font-serif text-3xl leading-tight text-cream md:text-4xl">
            <Link href={`/historia/${story.slug}`} className="hover:text-rose">
              {story.title}
            </Link>
          </h2>
          {(story.tagline || story.synopsis) && <p className={cx("max-w-xl text-muted", "line-clamp-3")}>{story.tagline || story.synopsis}</p>}
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm text-cream/90">
            {duration && (
              <span className="inline-flex items-center gap-1.5">
                <Icon name={story.has_narration ? "headphones" : "clock"} className="size-4" /> {duration}
                {story.has_narration ? ` ${t("freeMonth.withNarration")}` : ""}
              </span>
            )}
            <IntensityFlames tags={story.tags} withLabel />
            {!hasPremium && <span className="text-amber">{t("freeMonth.wholeForAllNoSubscription")}</span>}
          </p>
          {actions}
        </div>
      </div>
    </section>
  );
}
