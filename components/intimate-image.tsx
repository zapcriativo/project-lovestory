"use client";
/* eslint-disable @next/next/no-img-element -- URLs assinadas e temporárias; não passam pelo otimizador. */

import { useEffect, useRef, useSyncExternalStore } from "react";
import { cx, Icon } from "@/components/ui";
import { useT } from "@/lib/i18n/client";

// Estado compartilhado entre as imagens íntimas da página: revelou uma, as outras também aparecem.
// Vive em memória (some ao recarregar), de propósito: quem lê em público decide de novo a cada visita.
let revealed = false;
const listeners = new Set<() => void>();
function setRevealed(value: boolean) {
  revealed = value;
  listeners.forEach((l) => l());
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}

/**
 * Imagem íntima do casal no meio do texto (só chega aqui para quem tem acesso completo — quem decide é o banco).
 * Começa desfocada com um aviso, para a leitura em público; um toque revela.
 */
export function IntimateImage({ src, caption, label }: { src: string; caption: string | null; label?: string }) {
  const t = useT();
  const isRevealed = useSyncExternalStore(subscribe, () => revealed, () => false);
  const alt = caption ?? t("intimate.alt");
  // Cada botão some ao ser usado: o foco passa para o botão oposto DESTA imagem ("Ocultar" ↔ "toque para ver"),
  // sem cair no <body>.
  // Ref, não estado: a troca de `isRevealed` (store global) já re-renderiza; o pedido só vale para esta imagem.
  const focusTarget = useRef<"hide" | "reveal" | null>(null);
  const hideRef = useRef<HTMLButtonElement>(null);
  const revealRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    const target = focusTarget.current;
    const el = target === "hide" && isRevealed ? hideRef.current : target === "reveal" && !isRevealed ? revealRef.current : null;
    if (!el) return;
    el.focus();
    // Pedido atendido: limpa para esta imagem não roubar o foco quando outra for revelada/ocultada depois.
    focusTarget.current = null;
  }, [isRevealed]);

  return (
    <figure className="my-8 -mx-4 font-sans md:mx-0">
      <div className="relative min-h-48 overflow-hidden bg-wine md:rounded-2xl">
        <img
          src={src}
          alt={isRevealed ? alt : ""}
          aria-hidden={!isRevealed}
          loading="lazy"
          className={cx("w-full transition duration-500", !isRevealed && "scale-110 blur-2xl brightness-50 motion-reduce:transition-none")}
        />
        {!isRevealed && (
          <button
            type="button"
            ref={revealRef}
            onClick={() => {
              focusTarget.current = "hide";
              setRevealed(true);
            }}
            aria-pressed={false}
            className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-night/30 px-6 text-center text-cream focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-inset focus-visible:ring-rose"
          >
            <span className="inline-flex size-12 items-center justify-center rounded-full border border-rose/60 bg-night/60">
              <Icon name="eye" className="size-6 text-rose" />
            </span>
            <span className="text-base font-semibold">{t("intimate.tapToSee", { label: label ?? t("intimate.label") })}</span>
            <span className="text-xs text-muted">{t("intimate.blurred")}</span>
          </button>
        )}
      </div>
      <div className="mt-2 flex items-center justify-between gap-3 px-4 text-sm text-muted md:px-0">
        {caption && isRevealed ? <figcaption className="flex-1">{caption}</figcaption> : <span />}
        {isRevealed && (
          <button
            type="button"
            ref={hideRef}
            onClick={() => {
              focusTarget.current = "reveal";
              setRevealed(false);
            }}
            aria-label={t("intimate.hideAria")}
            className="inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 hover:text-cream focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-rose"
          >
            <Icon name="eye-off" className="size-4" /> {t("intimate.hide")}
          </button>
        )}
      </div>
    </figure>
  );
}
