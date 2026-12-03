"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { setFreeMonth, unsetFreeMonth } from "@/lib/actions/admin";
import { Badge, buttonStyles, cx, FormMessage, Icon, inputStyles } from "@/components/ui";

export type FreeWindowView = {
  id: string;
  /** "dezembro de 2026" */
  monthLabel: string;
  /** "1 dez – 31 dez" (fim mostrado inclusivo) */
  rangeLabel: string;
  state: "current" | "upcoming" | "ended";
};

export type OtherWindowView = FreeWindowView & { storyId: string; title: string };

type Mode = "current" | "month" | "custom";

/**
 * Grátis do mês: marca a história (mês corrente por padrão, outro mês ou período livre), lista as janelas
 * desta história e mostra as das outras para evitar sobreposição (o banco recusa janelas que se cruzam).
 */
export function FreeMonthPanel({
  storyId,
  published,
  windows,
  others,
  currentMonth,
  currentMonthLabel,
}: {
  storyId: string;
  published: boolean;
  windows: FreeWindowView[];
  others: OtherWindowView[];
  /** "AAAA-MM" do mês corrente em Brasília (valor mínimo do seletor). */
  currentMonth: string;
  currentMonthLabel: string;
}) {
  const [mode, setMode] = useState<Mode>("current");
  const [month, setMonth] = useState(currentMonth);
  const [startsAt, setStartsAt] = useState("");
  const [endsAt, setEndsAt] = useState("");
  const [message, setMessage] = useState<{ error?: string; success?: string } | null>(null);
  const [pending, start] = useTransition();

  const current = windows.find((w) => w.state === "current");

  const mark = () =>
    start(async () => {
      setMessage(null);
      const input =
        mode === "current" ? { storyId } : mode === "month" ? { storyId, month } : { storyId, startsAt: startsAt || undefined, endsAt: endsAt || undefined };
      const result = await setFreeMonth(input);
      setMessage(result.ok ? { success: "Marcada como grátis do mês." } : { error: result.error });
    });

  const unmark = (w: FreeWindowView) => {
    const text =
      w.state === "current"
        ? "Encerrar a grátis do mês agora? Quem está lendo volta para a amostra (o progresso fica salvo)."
        : `Remover a janela de ${w.monthLabel}?`;
    if (!window.confirm(text)) return;
    start(async () => {
      setMessage(null);
      const result = await unsetFreeMonth(w.id);
      setMessage(result.ok ? { success: result.action === "ended" ? "Grátis do mês encerrada agora." : "Janela removida." } : { error: result.error });
    });
  };

  const stateBadge = (state: FreeWindowView["state"]) =>
    state === "current" ? <Badge tone="amber">Vigente</Badge> : state === "upcoming" ? <Badge>Agendada</Badge> : <span className="text-xs text-muted">Encerrada</span>;

  const customInvalid = mode === "custom" && (!startsAt || !endsAt);

  return (
    <section aria-labelledby="free-title" className="space-y-4 rounded-xl border border-amber/30 bg-plum/60 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="free-title" className="flex items-center gap-2 font-serif text-2xl text-cream">
          <Icon name="gift" className="size-6 text-amber" /> Grátis do mês
        </h2>
        {current ? (
          <Badge tone="amber">Grátis agora · {current.rangeLabel}</Badge>
        ) : (
          <span className="text-sm text-muted">Não está grátis agora</span>
        )}
      </div>
      <p className="text-sm text-muted">
        Durante a janela, a história fica inteira (texto e narração) para todas as contas. Só uma por vez. Ao terminar, volta a ser amostra e
        ninguém perde o progresso.
      </p>

      {windows.length > 0 && (
        <ul className="divide-y divide-line/50 rounded-lg border border-line/50" aria-label="Janelas desta história">
          {windows.map((w) => (
            <li key={w.id} className="flex flex-wrap items-center gap-3 px-3 py-2.5 text-sm">
              <span className="min-w-0 flex-1">
                <span className="text-cream first-letter:uppercase">{w.monthLabel}</span>
                <span className="text-muted"> · {w.rangeLabel}</span>
              </span>
              {stateBadge(w.state)}
              {w.state !== "ended" && (
                <button type="button" disabled={pending} onClick={() => unmark(w)} className="text-xs text-muted underline-offset-2 hover:text-rose hover:underline">
                  {w.state === "current" ? "Encerrar agora" : "Remover"}
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {!published ? (
        <p className="rounded-lg border border-line/60 px-3 py-2 text-sm text-muted">Publique a história antes de marcá-la como grátis do mês.</p>
      ) : (
        <fieldset className="space-y-3" disabled={pending}>
          <legend className="mb-2 text-sm font-medium text-cream">Marcar como grátis do mês</legend>
          <div className="flex flex-wrap gap-2" role="radiogroup" aria-label="Período">
            {(
              [
                ["current", `Este mês (${currentMonthLabel})`],
                ["month", "Outro mês"],
                ["custom", "Período personalizado"],
              ] as const
            ).map(([key, label]) => (
              <label
                key={key}
                className={cx(
                  "inline-flex min-h-9 cursor-pointer items-center rounded-full border px-3 py-1 text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-rose",
                  mode === key ? "border-amber bg-amber/15 text-cream" : "border-line text-muted hover:text-cream",
                )}
              >
                <input type="radio" name="free-mode" value={key} checked={mode === key} onChange={() => setMode(key)} className="sr-only" />
                {label}
              </label>
            ))}
          </div>

          {mode === "month" && (
            <label className="block max-w-xs space-y-1.5">
              <span className="text-sm text-cream">Mês</span>
              <input type="month" min={currentMonth} value={month} onChange={(e) => setMonth(e.target.value)} className={inputStyles} />
            </label>
          )}
          {mode === "custom" && (
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1.5">
                <span className="text-sm text-cream">Início (Brasília)</span>
                <input type="datetime-local" value={startsAt} onChange={(e) => setStartsAt(e.target.value)} className={inputStyles} />
              </label>
              <label className="block space-y-1.5">
                <span className="text-sm text-cream">Fim (Brasília)</span>
                <input type="datetime-local" value={endsAt} onChange={(e) => setEndsAt(e.target.value)} className={inputStyles} />
              </label>
            </div>
          )}

          <button type="button" onClick={mark} disabled={pending || customInvalid || (mode === "month" && !month)} className={buttonStyles.primary}>
            <Icon name="gift" /> {pending ? "Salvando…" : "Marcar como grátis do mês"}
          </button>
        </fieldset>
      )}

      <div aria-live="polite">{message && <FormMessage error={message.error} success={message.success} />}</div>

      {others.length > 0 && (
        <div className="space-y-2 border-t border-line/50 pt-4">
          <p className="text-xs font-semibold tracking-widest text-muted">OUTRAS GRÁTIS DO MÊS (VIGENTE E AGENDADAS)</p>
          <ul className="space-y-1.5 text-sm">
            {others.map((w) => (
              <li key={w.id} className="flex flex-wrap items-center gap-2">
                <Link href={`/admin/historias/${w.storyId}`} className="text-cream underline-offset-2 hover:text-rose hover:underline">
                  {w.title}
                </Link>
                <span className="text-muted">· {w.rangeLabel}</span>
                {stateBadge(w.state)}
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted">Para usar um período ocupado, desmarque a outra história antes.</p>
        </div>
      )}
    </section>
  );
}
