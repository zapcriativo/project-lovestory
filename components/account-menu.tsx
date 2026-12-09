"use client";

import Link from "next/link";
import { useEffect, useRef } from "react";
import { signOut } from "@/lib/actions/auth";
import { Icon } from "@/components/ui";
import { useT } from "@/lib/i18n/client";

/**
 * Menu da conta no topo. Usa <details> (funciona sem JS), mas fecha ao tocar fora, ao apertar Esc (devolvendo o
 * foco ao botão) e ao escolher um item.
 */
export function AccountMenu({
  name,
  hasPremium,
  isAdmin,
  planLabel,
  planLinkLabel,
}: {
  name: string;
  hasPremium: boolean;
  isAdmin: boolean;
  planLabel: string;
  planLinkLabel: string;
}) {
  const t = useT();
  const ref = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    const details = ref.current;
    if (!details) return;
    const onPointer = (e: PointerEvent) => {
      if (details.open && !details.contains(e.target as Node)) details.open = false;
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape" && details.open) {
        details.open = false;
        details.querySelector("summary")?.focus();
      }
    };
    document.addEventListener("pointerdown", onPointer);
    document.addEventListener("keydown", onKey);
    return () => {
      document.removeEventListener("pointerdown", onPointer);
      document.removeEventListener("keydown", onKey);
    };
  }, []);

  const close = () => {
    if (ref.current) ref.current.open = false;
  };

  return (
    <details ref={ref} className="group relative">
      <summary
        className="flex cursor-pointer list-none items-center rounded-lg p-2.5 text-cream hover:bg-wine focus-visible:outline-2 focus-visible:outline-rose [&::-webkit-details-marker]:hidden"
        aria-label={t("accountMenu.aria")}
      >
        <Icon name="user" className="size-6" />
        {hasPremium && <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-amber" aria-hidden />}
      </summary>
      <div className="absolute right-0 mt-2 w-60 overflow-hidden rounded-xl border border-line bg-plum shadow-2xl shadow-black/40">
        <div className="border-b border-line/70 px-4 py-3">
          <p className="truncate font-medium text-cream">{name}</p>
          <p className="text-xs text-muted">{planLabel}</p>
        </div>
        <Link href="/assinatura" onClick={close} className="block px-4 py-2.5 text-sm hover:bg-wine">
          {planLinkLabel}
        </Link>
        <Link href="/conta" onClick={close} className="block px-4 py-2.5 text-sm hover:bg-wine">
          {t("accountMenu.account")}
        </Link>
        {/* O admin continua em português (e a palavra é a mesma em todos os idiomas). */}
        {isAdmin && (
          <Link href="/admin" onClick={close} className="block px-4 py-2.5 text-sm text-amber hover:bg-wine">
            Admin
          </Link>
        )}
        <form action={signOut} className="border-t border-line/70">
          <button type="submit" className="w-full px-4 py-2.5 text-left text-sm text-muted hover:bg-wine hover:text-cream">
            {t("accountMenu.signOut")}
          </button>
        </form>
      </div>
    </details>
  );
}
