import { minutesForWords } from "@/lib/story-text";
import { formatDate, formatReleaseDate } from "@/lib/format";
import { SAO_PAULO_TZ } from "@/lib/constants";
import { Badge, cx, Icon } from "@/components/ui";

type DurationSource = {
  narration_seconds?: number | null;
  target_minutes?: number | null;
  word_count?: number | null;
};

/**
 * Duração da história em minutos, para mostrar na interface: a narração pronta manda;
 * sem ela, a duração alvo; sem as duas, a estimativa pelo número de palavras.
 */
export function storyMinutes(story: DurationSource): number | null {
  if (story.narration_seconds && story.narration_seconds > 0) return Math.max(1, Math.round(story.narration_seconds / 60));
  if (story.target_minutes && story.target_minutes > 0) return story.target_minutes;
  if (story.word_count && story.word_count > 0) return Math.max(1, minutesForWords(story.word_count));
  return null;
}

/** "~15 min" (ou null quando não dá para saber). */
export function durationLabel(story: DurationSource): string | null {
  const minutes = storyMinutes(story);
  return minutes ? `${minutes} min` : null;
}

/**
 * Último dia da janela da grátis do mês. O fim da janela é exclusivo (dia 1º 00:00 do mês seguinte),
 * então mostramos o instante anterior: "31 de dezembro de 2026".
 */
export function freeUntilLabel(freeUntil: string | null | undefined): string | null {
  if (!freeUntil) return null;
  return formatDate(new Date(new Date(freeUntil).getTime() - 60_000).toISOString());
}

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
  const label = durationLabel(story);
  if (!label) return null;
  return (
    <span className={cx("inline-flex items-center gap-1 text-xs text-muted", className)}>
      <Icon name={narrated ? "headphones" : "clock"} className="size-3.5" />
      <span>
        {label}
        {narrated && <span className="sr-only"> com narração</span>}
      </span>
    </span>
  );
}

type FreeSource = {
  always_free?: boolean | null;
  is_free_now?: boolean | null;
  free_until?: string | null;
};

/** Qual selo de grátis a história leva: sempre grátis vence a grátis do mês. */
export function freeKind(story: FreeSource): "always" | "month" | null {
  if (story.always_free) return "always";
  if (story.is_free_now) return "month";
  return null;
}

/**
 * Selo de grátis: "Grátis" (lilás, cadeado aberto) para as sempre grátis; "Grátis do mês" (âmbar, presente)
 * para a do mês vigente. `withUntil` acrescenta "até 31 de dezembro" na grátis do mês.
 */
export function FreeBadge({ story, withUntil }: { story: FreeSource; withUntil?: boolean }) {
  const kind = freeKind(story);
  if (kind === "always") {
    return (
      <Badge tone="lilac">
        <Icon name="unlock" className="size-3.5" /> Grátis
      </Badge>
    );
  }
  if (kind === "month") {
    const until = withUntil ? freeUntilLabel(story.free_until) : null;
    return (
      <Badge tone="amber">
        <Icon name="gift" className="size-3.5" /> Grátis do mês{until ? ` até ${until}` : ""}
      </Badge>
    );
  }
  return null;
}

/** Anel da capa conforme o selo de grátis. */
export function freeRing(story: FreeSource): string | null {
  const kind = freeKind(story);
  return kind === "always" ? "ring-2 ring-lilac/70" : kind === "month" ? "ring-2 ring-amber/70" : null;
}

type TagLike = { slug: string; name: string; kind: string };

/** Níveis de intensidade (tags `kind = "intensity"`): quantos dos 3 corações em chamas ficam cheios. */
const INTENSITY_LEVELS: Record<string, { level: 1 | 2 | 3; label: string }> = {
  leve: { level: 1, label: "Leve" },
  media: { level: 2, label: "Média" },
  intensa: { level: 3, label: "Intensa" },
};

/** Intensidade da história a partir das tags, ou null quando não há tag de intensidade conhecida. */
export function intensityOf(tags: readonly TagLike[] | null | undefined): { level: 1 | 2 | 3; label: string } | null {
  const tag = tags?.find((t) => t.kind === "intensity");
  if (!tag) return null;
  const known = INTENSITY_LEVELS[tag.slug];
  return known ? { level: known.level, label: tag.name || known.label } : null;
}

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
  const intensity = intensityOf(tags);
  if (!intensity) return null;
  const description = `Intensidade: ${intensity.label} (${intensity.level} de 3)`;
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
          {intensity.label}
        </span>
      )}
    </span>
  );
}

/**
 * Situação de publicação de uma história para as telas de admin: rascunho, publicada sem data de lançamento,
 * agendada (data no futuro) ou no ar. Calculada no servidor (o texto depende do "agora").
 */
export function storyPublishState(
  status: string,
  publishAt: string | null,
  now: Date = new Date(),
): { state: "draft" | "no_date" | "scheduled" | "live"; label: string } {
  if (status !== "published") return { state: "draft", label: "Rascunho" };
  if (!publishAt) return { state: "no_date", label: "Publicada sem data" };
  if (new Date(publishAt) > now) return { state: "scheduled", label: `Agendada · ${formatReleaseDate(publishAt)}` };
  return { state: "live", label: "Publicada" };
}

/** "Lança 12/01 às 19h30" (America/Sao_Paulo); "19h" quando os minutos são zero. */
export function launchLabel(iso: string): string {
  const parts = new Intl.DateTimeFormat("pt-BR", {
    timeZone: SAO_PAULO_TZ,
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(new Date(iso));
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  const minute = get("minute");
  return `Lança ${get("day")}/${get("month")} às ${get("hour")}h${minute === "00" ? "" : minute}`;
}
