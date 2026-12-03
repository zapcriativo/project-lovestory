import { minutesForWords } from "@/lib/story-text";
import { formatDate } from "@/lib/format";
import { cx, Icon } from "@/components/ui";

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
