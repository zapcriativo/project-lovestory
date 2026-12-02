"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { cx } from "@/components/ui";

export function NavLink({ href, children, variant }: { href: string; children: ReactNode; variant: "top" | "bottom" }) {
  const pathname = usePathname();
  const active = pathname === href || pathname.startsWith(`${href}/`);

  if (variant === "bottom") {
    return (
      <Link
        href={href}
        aria-current={active ? "page" : undefined}
        className={cx("flex flex-col items-center gap-1 py-2.5", active ? "text-rose" : "text-muted")}
      >
        {children}
      </Link>
    );
  }
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={cx(
        "relative py-5 text-sm transition",
        active
          ? "text-cream after:absolute after:inset-x-0 after:bottom-3 after:h-0.5 after:rounded-full after:bg-rose"
          : "text-muted hover:text-cream",
      )}
    >
      {children}
    </Link>
  );
}
