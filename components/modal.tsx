"use client";

import { useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cx } from "@/components/ui";

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

/**
 * Camada de modal acessível: cobre a tela (position fixed), role="dialog" + aria-modal, prende o foco, trava a rolagem
 * do fundo, deixa o resto do app `inert` (o conteúdo continua no HTML, só fica inalcançável) e devolve o foco a quem
 * abriu. Esc fecha quando `onClose` é informado. É só uma camada por cima: não troca a página nem navega.
 *
 * O app inteiro fica dentro de `#app-shell` (app/(app)/layout.tsx); o modal é irmão dele, nunca filho.
 * O foco inicial vai para o 1º `[data-autofocus]` do painel (ou o 1º elemento focável).
 */
export function Modal({
  labelledBy,
  onClose,
  children,
  backdropClassName = "bg-night/80 backdrop-blur-sm",
  panelClassName,
  portal = false,
}: {
  labelledBy: string;
  /** Sem `onClose` o modal não fecha por Esc nem por clique fora (ex.: o portão de 18+). */
  onClose?: () => void;
  children: ReactNode;
  backdropClassName?: string;
  panelClassName?: string;
  /**
   * Renderiza em `document.body` (irmão de `#app-shell`). OBRIGATÓRIO quando o modal é montado dentro de uma tela do app
   * (dentro de `#app-shell`): o modal põe o shell `inert`, e um modal filho dele ficaria inerte também (nenhum clique funciona).
   * Os modais de `components/auth-dialogs.tsx` já ficam no layout, fora do shell, e não precisam.
   */
  portal?: boolean;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const mounted = useSyncExternalStore(
    () => () => {},
    () => true,
    () => false,
  );
  const ready = !portal || mounted;
  // Quem tinha o foco antes de abrir (lido na renderização, antes de qualquer autofocus de campo do painel).
  const [opener] = useState(() => (typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null));
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  });

  useEffect(() => {
    const node = panel.current;
    if (!ready || !node) return;
    const previous = opener;
    const shell = document.getElementById("app-shell");
    shell?.setAttribute("inert", "");
    const html = document.documentElement;
    const overflow = html.style.overflow;
    html.style.overflow = "hidden";

    const focusables = () => [...node.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => !el.hasAttribute("inert") && el.offsetParent !== null);
    (node.querySelector<HTMLElement>("[data-autofocus]") ?? focusables()[0] ?? node).focus();

    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && closeRef.current) {
        e.preventDefault();
        closeRef.current();
        return;
      }
      if (e.key !== "Tab") return;
      const list = focusables();
      if (list.length === 0) {
        e.preventDefault();
        node.focus();
        return;
      }
      const first = list[0];
      const last = list[list.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === node)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      } else if (!node.contains(active)) {
        e.preventDefault();
        first.focus();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("keydown", onKey);
      shell?.removeAttribute("inert");
      html.style.overflow = overflow;
      // Devolve o foco a quem abriu (se o botão sumiu, ex.: "Entrar" virou o menu da conta, o foco vai para o conteúdo).
      if (previous?.isConnected) previous.focus();
      else document.getElementById("conteudo")?.focus();
    };
  }, [opener, ready]);

  if (!ready) return null;

  const layer = (
    <div
      className={cx("fixed inset-0 z-[60] flex items-center justify-center overflow-y-auto p-4", backdropClassName)}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) closeRef.current?.();
      }}
    >
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        tabIndex={-1}
        className={cx("relative my-auto w-full rounded-2xl border border-line bg-plum shadow-2xl shadow-black/60 outline-none", panelClassName)}
      >
        {children}
      </div>
    </div>
  );
  return portal ? createPortal(layer, document.body) : layer;
}
