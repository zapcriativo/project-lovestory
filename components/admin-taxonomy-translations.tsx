"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import {
  estimateTaxonomyTranslation,
  removeTaxonomyTranslationAction,
  saveTaxonomyTranslation,
  translateTaxonomy,
} from "@/lib/actions/translations";
import { formatUsd, hasTaxonomyTranslation, TAXONOMY_FIELDS, toggleCode, type TaxonomyKind } from "@/components/admin-translations";
import { Badge, buttonStyles, cx, Field, FormMessage, inputStyles } from "@/components/ui";

type Message = { error?: string; success?: string } | null;
type Estimate = { totalUsd: number; lines: { name: string; totalUsd: number }[] };

/**
 * Painel "Traduções" de categoria, série, personagem e tag: um bloco por idioma ativo (menos o original do catálogo),
 * edição à mão, remover e "Traduzir com IA" (custo mostrado antes; `overwrite` opcional para refazer o que já existe).
 */
export function TaxonomyTranslations({
  kind,
  id,
  languages,
  initial,
  veniceEnabled,
  compact = false,
}: {
  kind: TaxonomyKind;
  id: string;
  languages: { code: string; name: string }[];
  /** Traduções salvas: idioma → campos. */
  initial: Record<string, Record<string, string>>;
  veniceEnabled: boolean;
  /** Dentro de uma lista (tags): sem moldura própria. */
  compact?: boolean;
}) {
  const router = useRouter();
  const [values, setValues] = useState(initial);
  const [selected, setSelected] = useState<string[]>([]);
  const [overwrite, setOverwrite] = useState(false);
  const [result, setResult] = useState<{ key: string; estimate: Estimate | null; error: string | null } | null>(null);
  const [aiMessage, setAiMessage] = useState<Message>(null);
  const [aiPending, startAi] = useTransition();

  const key = `${kind}|${id}|${selected.join(",")}`;
  const current = selected.length > 0 && result?.key === key ? result : null;
  const estimate = current?.estimate ?? null;
  const estimating = selected.length > 0 && result?.key !== key;

  useEffect(() => {
    if (selected.length === 0) return;
    let stale = false;
    estimateTaxonomyTranslation(kind, id, selected)
      .then(
        (r) =>
          !stale &&
          setResult({
            key,
            estimate: r.ok ? { totalUsd: r.totalUsd, lines: r.perLanguage.map((l) => ({ name: l.name, totalUsd: l.totalUsd })) } : null,
            error: r.ok ? null : r.error,
          }),
      )
      .catch(() => !stale && setResult({ key, estimate: null, error: "Não foi possível calcular o custo agora." }));
    return () => {
      stale = true;
    };
  }, [kind, id, selected, key]);

  function runAi() {
    if (!estimate) return;
    setAiMessage(null);
    startAi(async () => {
      const r = await translateTaxonomy(kind, id, selected, { confirmedCostUsd: estimate.totalUsd, overwrite });
      if (!r.ok) {
        setAiMessage({ error: r.error });
        return;
      }
      setValues((prev) => ({ ...prev, ...Object.fromEntries(r.translated.map((t) => [t.language, { ...(prev[t.language] ?? {}), ...t.fields }])) }));
      const done = r.translated.length;
      const skipped = r.skipped.length;
      setAiMessage({
        success: `${done} ${done === 1 ? "idioma traduzido" : "idiomas traduzidos"} (custo ${formatUsd(r.costUsd)})${skipped ? `; ${skipped} já ${skipped === 1 ? "tinha" : "tinham"} tradução e ${skipped === 1 ? "foi mantido" : "foram mantidos"} (marque “Refazer” para sobrescrever)` : ""}.`,
      });
      setSelected([]);
      router.refresh();
    });
  }

  if (languages.length === 0) {
    return compact ? null : (
      <section aria-labelledby={`tx-${id}`} className="space-y-2">
        <h2 id={`tx-${id}`} className="font-serif text-2xl text-cream">
          Traduções
        </h2>
        <p className="text-sm text-muted">Não há outros idiomas ativos. Ative ou cadastre um em Configurações.</p>
      </section>
    );
  }

  return (
    <section aria-labelledby={`tx-${id}`} className={cx("space-y-4", !compact && "rounded-xl border border-line/60 bg-plum/60 p-5")}>
      <div className="space-y-1">
        {compact ? (
          <h3 id={`tx-${id}`} className="text-sm font-semibold text-cream">
            Traduções
          </h3>
        ) : (
          <h2 id={`tx-${id}`} className="font-serif text-2xl text-cream">
            Traduções
          </h2>
        )}
        <p className="text-xs text-muted">Sem tradução, a leitora vê o original. Edite à mão ou use a IA (o custo aparece antes de confirmar).</p>
      </div>

      <div className="space-y-3 rounded-lg border border-line/50 bg-night/50 p-3">
        <p className="text-sm font-medium text-cream">Traduzir com IA</p>
        <div className="flex flex-wrap gap-2">
          {languages.map((l) => {
            const on = selected.includes(l.code);
            const has = hasTaxonomyTranslation(kind, values[l.code]);
            return (
              <label
                key={l.code}
                className={cx(
                  "flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-sm focus-within:ring-2 focus-within:ring-rose",
                  on ? "border-rose bg-rose/15 text-cream" : "border-line/60 text-muted hover:text-cream",
                )}
              >
                <input type="checkbox" checked={on} onChange={(e) => {
                    setSelected(toggleCode(selected, l.code, e.target.checked));
                    setAiMessage(null);
                  }} className="size-4 accent-rose" />
                {l.name}
                {has && <span className="text-xs text-amber">· já traduzido</span>}
              </label>
            );
          })}
        </div>
        <label className="flex items-center gap-2 text-xs text-muted">
          <input type="checkbox" checked={overwrite} onChange={(e) => setOverwrite(e.target.checked)} className="size-4 accent-rose" />
          Refazer idiomas que já têm tradução (sobrescreve o que foi editado)
        </label>
        <div aria-live="polite" className="text-xs text-muted">
          {selected.length === 0 ? "Marque os idiomas para ver o custo." : estimating && !estimate ? "Calculando o custo…" : estimate ? (
            <>
              <span className="text-cream">Custo estimado: ~{formatUsd(estimate.totalUsd)}</span>
              {estimate.lines.length > 1 && ` (${estimate.lines.map((l) => `${l.name} ~${formatUsd(l.totalUsd)}`).join(", ")})`}
            </>
          ) : null}
        </div>
        <button type="button" onClick={runAi} disabled={!estimate || estimating || aiPending || !veniceEnabled} className={buttonStyles.outline}>
          {aiPending ? "Traduzindo…" : estimate ? `Traduzir com IA · ~${formatUsd(estimate.totalUsd)}` : "Traduzir com IA"}
        </button>
        {!veniceEnabled && <p className="text-xs text-amber">Configure VENICE_API_KEY no .env.local para traduzir com IA.</p>}
        <div aria-live="polite">{(aiMessage || current?.error) && <FormMessage error={aiMessage?.error ?? current?.error} success={aiMessage?.success} />}</div>
      </div>

      <div className="space-y-2">
        {languages.map((l) => (
          <LanguageForm
            key={l.code}
            kind={kind}
            id={id}
            language={l}
            values={values[l.code]}
            onChange={(next) => setValues((prev) => ({ ...prev, [l.code]: next }))}
            onRemoved={() =>
              setValues((prev) => {
                const rest = { ...prev };
                delete rest[l.code];
                return rest;
              })
            }
          />
        ))}
      </div>
    </section>
  );
}

function LanguageForm({
  kind,
  id,
  language,
  values,
  onChange,
  onRemoved,
}: {
  kind: TaxonomyKind;
  id: string;
  language: { code: string; name: string };
  values: Record<string, string> | undefined;
  onChange: (values: Record<string, string>) => void;
  onRemoved: () => void;
}) {
  const router = useRouter();
  const fields = TAXONOMY_FIELDS[kind];
  const current = Object.fromEntries(fields.map((f) => [f.key, values?.[f.key] ?? ""]));
  const done = hasTaxonomyTranslation(kind, values);
  const [message, setMessage] = useState<Message>(null);
  const [pending, start] = useTransition();

  function save(e: React.FormEvent) {
    e.preventDefault();
    setMessage(null);
    start(async () => {
      const r = await saveTaxonomyTranslation(kind, id, language.code, current);
      if (r.ok) {
        setMessage({ success: "Salvo." });
        router.refresh();
      } else setMessage({ error: r.error });
    });
  }

  function remove() {
    if (!window.confirm(`Remover a tradução em ${language.name}? As leitoras passam a ver o original. Não dá para desfazer.`)) return;
    setMessage(null);
    start(async () => {
      const r = await removeTaxonomyTranslationAction(kind, id, language.code);
      if (r.ok) {
        onRemoved();
        router.refresh();
      } else setMessage({ error: r.error });
    });
  }

  return (
    <details className="rounded-lg border border-line/50 bg-plum/40 p-3">
      <summary className="flex cursor-pointer flex-wrap items-center gap-2 text-sm font-medium text-cream">
        {language.name} <span className="font-normal text-muted">· {language.code}</span>
        <Badge tone={done ? "rose" : "muted"}>{done ? "Traduzido" : "Sem tradução"}</Badge>
      </summary>
      <form onSubmit={save} className="mt-3 space-y-3">
        {fields.map((f) =>
          f.textarea ? (
            <label key={f.key} className="block space-y-1.5">
              <span className="text-sm font-medium text-cream">{f.label}</span>
              <textarea value={current[f.key]} onChange={(e) => onChange({ ...current, [f.key]: e.target.value })} rows={3} maxLength={4000} className={inputStyles} />
            </label>
          ) : (
            <Field key={f.key} label={f.label} value={current[f.key]} onChange={(e) => onChange({ ...current, [f.key]: e.target.value })} required={f.required} maxLength={500} hint={f.hint} />
          ),
        )}
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={pending} className={buttonStyles.outline}>
            {pending ? "Salvando…" : `Salvar ${language.name}`}
          </button>
          {done && (
            <button type="button" onClick={remove} disabled={pending} className="text-xs text-muted underline-offset-2 hover:text-rose hover:underline">
              Remover tradução
            </button>
          )}
          <div aria-live="polite">{message && <FormMessage error={message.error} success={message.success} />}</div>
        </div>
      </form>
    </details>
  );
}
