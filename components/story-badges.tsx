"use client";

import { Badge, cx, Icon } from "@/components/ui";
import { durationLabel, freeKind, freeUntilLabel, intensityOf, type DurationSource, type FreeSource } from "@/components/story-meta";
import { useLocale, useT } from "@/lib/i18n/client";
import type { MessageKey } from "@/lib/i18n/translate";
import { ERA_MESSAGE_KEYS, isPeriodEra } from "@/lib/eras";

// Selos e metadados da história que levam texto da interface. Client components (usam o idioma do provider) para
// poderem ser usados tanto em páginas de servidor quanto no carrossel; as regras puras ficam em story-meta.ts.

/** Pílula de duração: relógio (ou fone, se narrada) + "15 min". */
export function DurationPill({
  story,
  narrated,
  className,
}: {
  story: DurationSource;
  narrated?: boolean | null;
  className?: string;
}) {
  const t = useT();
  const label = durationLabel(story);
  if (!label) return null;
  return (
    <span className={cx("inline-flex items-center gap-1 text-xs text-muted", className)}>
      <Icon name={narrated ? "headphones" : "clock"} className="size-3.5" />
      <span>
        {label}
        {narrated && <span className="sr-only">{t("common.withNarrationSr")}</span>}
      </span>
    </span>
  );
}

/**
 * Selo de grátis: "Grátis" (lilás, cadeado aberto) para as sempre grátis; "Grátis do mês" (âmbar, presente)
 * para a do mês vigente. `withUntil` acrescenta "até 31 de dezembro" na grátis do mês.
 */
export function FreeBadge({ story, withUntil }: { story: FreeSource; withUntil?: boolean }) {
  const t = useT();
  const locale = useLocale();
  const kind = freeKind(story);
  if (kind === "always") {
    return (
      <Badge tone="lilac">
        <Icon name="unlock" className="size-3.5" /> {t("common.free")}
      </Badge>
    );
  }
  if (kind === "month") {
    const until = withUntil ? freeUntilLabel(story.free_until, locale) : null;
    return (
      <Badge tone="amber">
        <Icon name="gift" className="size-3.5" /> {until ? t("storyMeta.freeUntil", { date: until }) : t("common.freeMonth")}
      </Badge>
    );
  }
  return null;
}

type TagLike = { slug: string; name: string; kind: string };

const INTENSITY_KEYS = {
  leve: "storyMeta.intensityLeve",
  media: "storyMeta.intensityMedia",
  intensa: "storyMeta.intensityIntensa",
} as const satisfies Record<string, MessageKey>;

/**
 * Intensidade em corações em chamas: Leve = 1 de 3, Média = 2 de 3, Intensa = 3 de 3.
 * Cheios em rosa, vazios só com contorno apagado (a forma também muda, não só a cor).
 * `withLabel` mostra o nome por extenso ao lado ("Média"). Sem tag de intensidade, não renderiza nada.
 */
export function IntensityFlames({
  tags,
  withLabel,
  size = "sm",
  className,
}: {
  tags: readonly TagLike[] | null | undefined;
  withLabel?: boolean;
  size?: "xs" | "sm";
  className?: string;
}) {
  const t = useT();
  const intensity = intensityOf(tags);
  if (!intensity) return null;
  // O nome vem do dicionário (as três tags são fixas); sem tradução, cai no nome da tag.
  const label = t(INTENSITY_KEYS[intensity.slug]) || intensity.label;
  const description = t("storyMeta.intensityLabel", { label, level: intensity.level });
  const heart = size === "xs" ? "size-3.5" : "size-[18px]";
  return (
    <span role="img" aria-label={description} title={description} className={cx("inline-flex items-center gap-1.5", className)}>
      <span className="inline-flex items-center" aria-hidden>
        {[1, 2, 3].map((n) =>
          n <= intensity.level ? (
            <Icon key={n} name="heart-flame" className={cx(heart, "text-rose")} />
          ) : (
            <Icon key={n} name="heart-flame-outline" className={cx(heart, "text-muted/60")} />
          ),
        )}
      </span>
      {withLabel && (
        <span aria-hidden className="text-sm">
          {label}
        </span>
      )}
    </span>
  );
}

/** Selo da época ("Séc. XVIII"); nada para história contemporânea (ou sem época). */
export function EraBadge({ era, className }: { era: string | null | undefined; className?: string }) {
  const t = useT();
  if (!isPeriodEra(era)) return null;
  return (
    <span className={className}>
      <Badge tone="muted">
        <Icon name="clock" className="size-3.5" /> {t(ERA_MESSAGE_KEYS[era] as MessageKey)}
      </Badge>
    </span>
  );
}

/** "Para quem tem 40+" quando a história tem público-alvo; senão nada. */
export function AudienceBadge({ minAge, className }: { minAge: number | null | undefined; className?: string }) {
  const t = useT();
  if (!minAge) return null;
  return (
    <span className={className}>
      <Badge tone="muted">{t("storyMeta.audience", { age: minAge })}</Badge>
    </span>
  );
}

/** Selo "Conto anônimo"; nada para história comum (`format = "story"` é o padrão e não leva selo). */
export function FormatBadge({ format, className }: { format: string | null | undefined; className?: string }) {
  const t = useT();
  if (format !== "anonymous") return null;
  return (
    <span className={className}>
      <Badge tone="rose">
        <Icon name="eye-off" className="size-3.5" /> {t("storyMeta.formatAnonymous")}
      </Badge>
    </span>
  );
}
