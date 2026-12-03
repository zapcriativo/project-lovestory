"use client";

import { useState, useTransition } from "react";
import { scheduleStory } from "@/lib/actions/admin";
import { isoToBrtInput } from "@/lib/datetime";
import { formatReleaseDate } from "@/lib/format";
import { Badge, buttonStyles, cx, FormMessage, Icon, inputStyles } from "@/components/ui";

export type PublishState = "draft" | "scheduled" | "live" | "no_date";

/**
 * Publicação da história: rascunho / agendada / no ar, com data e hora de lançamento em Brasília.
 * Usa scheduleStory; o banco exige texto e data para publicar.
 */
export function PublishPanel({
  storyId,
  status,
  publishAt,
  state,
  checklist,
  nowMs,
}: {
  storyId: string;
  status: "draft" | "published";
  publishAt: string | null;
  /** Calculado no servidor (evita divergência de relógio na hidratação). */
  state: PublishState;
  checklist: { text: boolean; cover: boolean; narration: boolean; cast: boolean };
  /** Agora (do servidor); atualizado a cada edição da data. */
  nowMs: number;
}) {
  const [value, setValueRaw] = useState(isoToBrtInput(publishAt));
  const [now, setNow] = useState(nowMs);
  const setValue = (v: string) => {
    setValueRaw(v);
    setNow(Date.now());
  };
  const [message, setMessage] = useState<{ error?: string; success?: string } | null>(null);
  const [pending, start] = useTransition();

  const run = (publish: boolean | undefined, okText: string) =>
    start(async () => {
      setMessage(null);
      const result = await scheduleStory({ storyId, publishAt: value || null, publish });
      setMessage(result.ok ? { success: okText } : { error: result.error });
    });

  const chosenIsPast = value ? new Date(`${value}:00-03:00`).getTime() <= now : false;
  const dirty = value !== isoToBrtInput(publishAt);
  const canPublish = checklist.text && Boolean(value);

  const stateView = {
    draft: { badge: <Badge>Rascunho</Badge>, text: "Não aparece para as leitoras." },
    no_date: { badge: <Badge tone="amber">Sem data</Badge>, text: "Publicada, mas sem data de lançamento: ainda não aparece." },
    scheduled: {
      badge: <Badge tone="amber">Agendada</Badge>,
      text: publishAt ? `Entra no catálogo em ${formatReleaseDate(publishAt)} (Brasília).` : "",
    },
    live: { badge: <Badge tone="rose">Publicada</Badge>, text: publishAt ? `No ar desde ${formatReleaseDate(publishAt)}.` : "No ar." },
  }[state];

  return (
    <section aria-labelledby="publish-title" className="space-y-4 rounded-xl border border-line/60 bg-plum/60 p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="publish-title" className="font-serif text-2xl text-cream">
          Publicação
        </h2>
        <p className="flex items-center gap-2 text-sm text-muted">
          {stateView.badge} <span>{stateView.text}</span>
        </p>
      </div>

      <ul className="grid gap-1.5 text-sm sm:grid-cols-2" aria-label="Checklist para publicar">
        {(
          [
            ["text", "Texto salvo", true],
            ["cover", "Capa", false],
            ["cast", "Elenco ligado", false],
            ["narration", "Narração", false],
          ] as const
        ).map(([key, label, required]) => (
          <li key={key} className="flex items-center gap-2">
            <Icon name={checklist[key] ? "check" : required ? "lock" : "clock"} className={cx("size-4", checklist[key] ? "text-rose" : required ? "text-amber" : "text-muted")} />
            <span className={checklist[key] ? "text-cream" : "text-muted"}>
              {label}
              {!checklist[key] && (required ? " (obrigatório)" : " (opcional)")}
            </span>
          </li>
        ))}
      </ul>

      <div className="flex flex-wrap items-end gap-3">
        <label className="block min-w-60 flex-1 space-y-1.5">
          <span className="text-sm font-medium text-cream">Data e hora de lançamento (Brasília)</span>
          <input
            type="datetime-local"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            className={inputStyles}
            aria-describedby="publish-hint"
          />
        </label>
        <button type="button" className={buttonStyles.ghost} onClick={() => setValue(isoToBrtInput(new Date().toISOString()))}>
          Agora
        </button>
        {value && (
          <button type="button" className={buttonStyles.ghost} onClick={() => setValue("")}>
            Limpar
          </button>
        )}
      </div>
      <p id="publish-hint" className="text-xs text-muted">
        A história aparece no catálogo quando está publicada e a data chega. Data no passado = entra no ar na hora.
      </p>

      <div className="flex flex-wrap gap-3">
        {status === "draft" ? (
          <>
            <button
              type="button"
              disabled={pending || !canPublish}
              onClick={() => run(true, chosenIsPast ? "Publicada! Já está no catálogo." : "Lançamento agendado.")}
              className={buttonStyles.primary}
            >
              <Icon name="calendar" /> {chosenIsPast ? "Publicar agora" : "Agendar lançamento"}
            </button>
            {dirty && (
              <button type="button" disabled={pending} onClick={() => run(undefined, "Data salva. Continua como rascunho.")} className={buttonStyles.outline}>
                Salvar data sem publicar
              </button>
            )}
          </>
        ) : (
          <>
            <button
              type="button"
              disabled={pending || !dirty || !value}
              onClick={() => run(undefined, chosenIsPast ? "Data atualizada: está no ar." : "Nova data agendada.")}
              className={buttonStyles.primary}
            >
              <Icon name="calendar" /> Salvar nova data
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => {
                if (state === "live" && !window.confirm("Tirar a história do ar? Ela some do catálogo; progresso e bibliotecas ficam guardados.")) return;
                run(false, "Voltou para rascunho.");
              }}
              className={buttonStyles.outline}
            >
              Voltar para rascunho
            </button>
          </>
        )}
      </div>
      {status === "draft" && !canPublish && (
        <p className="text-xs text-amber">{!checklist.text ? "Salve o texto da história antes de publicar." : "Escolha a data de lançamento."}</p>
      )}
      <div aria-live="polite">{message && <FormMessage error={message.error} success={message.success} />}</div>
    </section>
  );
}
