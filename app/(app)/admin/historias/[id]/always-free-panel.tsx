"use client";

import { useState, useTransition } from "react";
import { setAlwaysFree } from "@/lib/actions/admin";
import { Badge, cx, FormMessage, Icon } from "@/components/ui";

/**
 * Sempre grátis: liga/desliga por história. Aberta inteira (texto e narração) para todas as contas logadas,
 * sem prazo. Diferente da grátis do mês (uma por vez, com janela de datas).
 */
export function AlwaysFreePanel({
  storyId,
  initial,
  published,
  freeMonthNow,
}: {
  storyId: string;
  initial: boolean;
  published: boolean;
  /** Também é a grátis do mês vigente (para avisar que uma cobre a outra). */
  freeMonthNow: boolean;
}) {
  const [on, setOn] = useState(initial);
  const [message, setMessage] = useState<{ error?: string; success?: string } | null>(null);
  const [pending, start] = useTransition();

  const toggle = () => {
    const next = !on;
    if (!next && !window.confirm("Tirar de sempre grátis? Contas sem Premium voltam a ver só a amostra (o progresso fica salvo).")) return;
    start(async () => {
      setMessage(null);
      const result = await setAlwaysFree(storyId, next);
      if (result.ok) {
        setOn(result.alwaysFree);
        setMessage({
          success: result.alwaysFree
            ? "Pronto: agora é sempre grátis."
            : "Deixou de ser sempre grátis. Contas sem Premium voltam para a amostra.",
        });
      } else {
        setMessage({ error: result.error });
      }
    });
  };

  return (
    <section aria-labelledby="always-free-title" className="space-y-4 rounded-xl border border-lilac/30 bg-plum/60 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="always-free-title" className="flex items-center gap-2 font-serif text-2xl text-cream">
          <Icon name="unlock" className="size-6 text-lilac" /> Sempre grátis
        </h2>
        {on ? <Badge tone="lilac">Sempre grátis</Badge> : <span className="text-sm text-muted">Não é grátis</span>}
      </div>
      <p id="always-free-hint" className="text-sm text-muted">
        Texto e narração inteiros para todas as contas logadas, sem prazo.
      </p>

      <div className="flex flex-wrap items-center gap-3">
        <button
          type="button"
          role="switch"
          aria-checked={on}
          aria-labelledby="always-free-label"
          aria-describedby="always-free-hint"
          onClick={toggle}
          disabled={pending}
          className={cx(
            "relative inline-flex h-7 w-12 shrink-0 items-center rounded-full border transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose disabled:opacity-60",
            on ? "border-lilac bg-lilac" : "border-line bg-wine-soft",
          )}
        >
          <span
            aria-hidden
            className={cx("inline-block size-5 rounded-full shadow transition-transform", on ? "translate-x-6 bg-night" : "translate-x-1 bg-cream")}
          />
        </button>
        <span id="always-free-label" className="text-sm text-cream">
          Deixar esta história sempre grátis
        </span>
        {pending && <span className="text-xs text-muted">Salvando…</span>}
      </div>

      {on && !published && (
        <p className="rounded-lg border border-line/60 px-3 py-2 text-sm text-muted">As leitoras só veem depois que a história for publicada.</p>
      )}
      {on && freeMonthNow && (
        <p className="rounded-lg border border-line/60 px-3 py-2 text-sm text-muted">
          Ela também é a grátis do mês agora. Como já é sempre grátis, a janela do mês não muda nada para as leitoras.
        </p>
      )}

      <div aria-live="polite">{message && <FormMessage error={message.error} success={message.success} />}</div>
    </section>
  );
}
