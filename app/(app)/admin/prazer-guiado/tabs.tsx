"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { cx } from "@/components/ui";

const TABS = [
  { href: "/admin/prazer-guiado", label: "Atos", exact: false },
  { href: "/admin/prazer-guiado/falas", label: "Falas gerais", exact: true },
  { href: "/admin/prazer-guiado/musicas", label: "Músicas", exact: true },
  { href: "/admin/prazer-guiado/narradora", label: "Narradora", exact: true },
] as const;

export function GuidedTabs() {
  const pathname = usePathname();
  const other = TABS.slice(1).some((t) => pathname.startsWith(t.href));
  return (
    <nav aria-label="Seções do Prazer Guiado" className="flex flex-wrap gap-2 border-b border-line/60 pb-3">
      {TABS.map((t) => {
        const active = t.exact ? pathname.startsWith(t.href) : !other;
        return (
          <Link
            key={t.href}
            href={t.href}
            aria-current={active ? "page" : undefined}
            className={cx("rounded-full border px-4 py-1.5 text-sm transition", active ? "border-rose bg-rose font-semibold text-night" : "border-line text-cream hover:border-rose/70")}
          >
            {t.label}
          </Link>
        );
      })}
    </nav>
  );
}
