"use client";

import { useRouter } from "next/navigation";
import { useEffect, useId, useState, useTransition } from "react";
import { estimateTranslations, generateTranslations, type TranslationCostEstimate } from "@/lib/actions/translations";
import { costLineText, formatUsd, pickableLanguages, redoHint, toggleCode, type AdminLanguageRow, type PickMode } from "@/components/admin-translations";
import { buttonStyles, cx, FormMessage, Icon } from "@/components/ui";

const COPY = {
  text: {
    open: "Traduzir texto",
    title: "Traduzir o texto para outros idiomas",
    help: "A IA traduz o texto, o título e a sinopse mantendo os mesmos blocos do original (imagens, modo ouvir e som ambiente continuam alinhados). O original não muda; a tradução nasce pronta para revisar.",
    empty: "Não há outros idiomas ativos. Cadastre ou ative um em Configurações.",
    confirm: "Traduzir",
  },
  narration: {
    open: "Gerar narração em outros idiomas",
    title: "Narrar a tradução em outros idiomas",
    help: "Cada idioma ganha a própria narração, com as mesmas vozes das personagens. Só aparecem idiomas que já têm o texto traduzido.",
    empty: "Nenhum idioma tem texto traduzido ainda. Use “Traduzir texto” primeiro.",
    confirm: "Gerar narração",
  },
} as const;

/**
 * Botão + seleção de idiomas + custo mostrado ANTES + confirmação. Fluxo: marcar idiomas → estimateTranslations (custo por
 * idioma e total) → "Confirmar" chama generateTranslations com o total mostrado → /admin/gerar/<jobId>, que roda os passos.
 */
export function TranslatePicker({
  storyId,
  mode,
  rows,
  hasOriginalText,
  veniceEnabled,
}: {
  storyId: string;
  mode: PickMode;
  rows: AdminLanguageRow[];
  hasOriginalText: boolean;
  veniceEnabled: boolean;
}) {
  const router = useRouter();
  const copy = COPY[mode];
  const options = pickableLanguages(mode, rows);
  const titleId = useId();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [alsoNarration, setAlsoNarration] = useState(false);
  const [result, setResult] = useState<{ key: string; estimate: TranslationCostEstimate | null; error: string | null } | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const wantsText = mode === "text";
  const wantsNarration = mode === "narration" || alsoNarration;
  // O custo vale para esta combinação de idiomas e opções; mudou a seleção, o anterior deixa de valer na hora.
  const key = `${storyId}|${wantsText}|${wantsNarration}|${selected.join(",")}`;
  const current = open && selected.length > 0 && result?.key === key ? result : null;
  const estimate = current?.estimate ?? null;
  const estimating = open && selected.length > 0 && result?.key !== key;
  const error = actionError ?? current?.error ?? null;

  // Recalcula o custo a cada mudança (debounce curto; a resposta de uma seleção antiga é descartada pela chave).
  useEffect(() => {
    if (!open || selected.length === 0) return;
    let stale = false;
    const timer = setTimeout(() => {
      estimateTranslations(storyId, selected, { text: wantsText, narration: wantsNarration })
        .then((r) => !stale && setResult({ key, estimate: r.ok ? r.estimate : null, error: r.ok ? null : r.error }))
        .catch(() => !stale && setResult({ key, estimate: null, error: "Não foi possível calcular o custo agora." }));
    }, 200);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [open, selected, wantsText, wantsNarration, storyId, key]);

  function confirm() {
    if (!estimate) return;
    setActionError(null);
    start(async () => {
      const r = await generateTranslations(storyId, selected, { text: wantsText, narration: wantsNarration, confirmedCostUsd: estimate.totalUsd });
      if (r.ok) router.push(`/admin/gerar/${r.jobId}`);
      else setActionError(r.error);
    });
  }

  const disabledReason = !hasOriginalText ? "Escreva ou gere o texto original antes." : !veniceEnabled ? "Configure VENICE_API_KEY no .env.local." : null;

  return (
    <div className="space-y-3">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-controls={`${titleId}-panel`}
        disabled={Boolean(disabledReason)}
        className={mode === "text" ? buttonStyles.outline : buttonStyles.outline}
      >
        <Icon name="sparkle" className="size-4" /> {copy.open}
      </button>
      {disabledReason && <p className="text-xs text-amber">{disabledReason}</p>}

      {open && !disabledReason && (
        <div id={`${titleId}-panel`} role="group" aria-labelledby={titleId} className="space-y-4 rounded-xl border border-line/60 bg-night/60 p-4">
          <div className="space-y-1">
            <h3 id={titleId} className="text-sm font-semibold text-cream">
              {copy.title}
            </h3>
            <p className="text-xs text-muted">{copy.help}</p>
          </div>

          {options.length === 0 ? (
            <p className="text-sm text-muted">{copy.empty}</p>
          ) : (
            <>
              <div className="flex flex-wrap gap-2">
                {options.map((l) => {
                  const on = selected.includes(l.code);
                  const hint = redoHint(mode, l);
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
                          setActionError(null);
                        }} className="size-4 accent-rose" />
                      <span>
                        {l.name}
                        {hint && <span className="text-xs text-amber"> · {hint}</span>}
                      </span>
                    </label>
                  );
                })}
              </div>

              {mode === "text" && (
                <label className="flex items-start gap-3 text-sm">
                  <input type="checkbox" checked={alsoNarration} onChange={(e) => setAlsoNarration(e.target.checked)} className="mt-0.5 size-4 accent-rose" />
                  <span>
                    <span className="text-cream">Gerar também a narração</span> <span className="text-muted">· no mesmo trabalho, logo depois de traduzir</span>
                  </span>
                </label>
              )}

              <div aria-live="polite" className="space-y-1 text-sm">
                {selected.length === 0 ? (
                  <p className="text-muted">Marque ao menos um idioma para ver o custo.</p>
                ) : estimating && !estimate ? (
                  <p className="text-muted">Calculando o custo…</p>
                ) : estimate ? (
                  <>
                    <ul className="space-y-0.5 text-xs text-muted" aria-label="Custo por idioma">
                      {estimate.perLanguage.map((l) => (
                        <li key={l.language}>{costLineText(l)}</li>
                      ))}
                    </ul>
                    <p className="text-cream">
                      Custo estimado na Venice: <strong>~{formatUsd(estimate.totalUsd)}</strong>{" "}
                      <span className="text-muted">
                        ({estimate.words.toLocaleString("pt-BR")} palavras{estimate.perLanguage.length > 1 ? ", por idioma e no total" : ""})
                      </span>
                    </p>
                  </>
                ) : null}
              </div>

              {error && <FormMessage error={error} />}

              <div className="flex flex-wrap items-center gap-3">
                <button type="button" onClick={confirm} disabled={!estimate || estimating || pending} className={buttonStyles.primary}>
                  {pending ? "Criando…" : estimate ? `${copy.confirm} · ~${formatUsd(estimate.totalUsd)}` : copy.confirm}
                </button>
                <button type="button" onClick={() => setOpen(false)} disabled={pending} className={buttonStyles.ghost}>
                  Cancelar
                </button>
                <span className="text-xs text-muted">Leva alguns minutos; o andamento aparece na próxima tela.</span>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
