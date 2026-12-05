import Link from "next/link";
import type { Viewer } from "@/lib/data";
import { signOut } from "@/lib/actions/auth";
import { Icon, Logo } from "@/components/ui";
import { NavLink } from "@/components/nav-link";

const links = [
  { href: "/descobrir", label: "Descobrir", icon: "home" as const },
  { href: "/leituras", label: "Minhas leituras", icon: "book" as const },
  { href: "/biblioteca", label: "Biblioteca", icon: "bookmark" as const },
];

export function SiteHeader({ viewer }: { viewer: Viewer }) {
  const name = viewer.profile.display_name ?? viewer.email.split("@")[0];
  return (
    <header className="sticky top-0 z-30 border-b border-line/60 bg-night/85 backdrop-blur-md">
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center gap-8 px-4 md:px-6">
        <Link href="/descobrir" aria-label="Entrelinhas, descobrir">
          <Logo />
        </Link>
        <nav className="hidden items-center gap-6 md:flex" aria-label="Principal">
          {links.map((l) => (
            <NavLink key={l.href} href={l.href} variant="top">
              {l.label}
            </NavLink>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-1">
          <Link href="/buscar" className="rounded-lg p-2.5 text-cream hover:bg-wine" aria-label="Buscar">
            <Icon name="search" />
          </Link>
          <details className="group relative">
            <summary
              className="flex cursor-pointer list-none items-center rounded-lg p-2.5 text-cream hover:bg-wine [&::-webkit-details-marker]:hidden"
              aria-label="Menu da conta"
            >
              <Icon name="user" className="size-6" />
              {viewer.hasPremium && <span className="absolute right-1.5 top-1.5 size-2 rounded-full bg-amber" aria-hidden />}
            </summary>
            <div className="absolute right-0 mt-2 w-60 overflow-hidden rounded-xl border border-line bg-plum shadow-2xl shadow-black/40">
              <div className="border-b border-line/70 px-4 py-3">
                <p className="truncate font-medium text-cream">{name}</p>
                <p className="text-xs text-muted">{viewer.hasPremium ? "Premium" : "Plano grátis"}</p>
              </div>
              <Link href="/assinatura" className="block px-4 py-2.5 text-sm hover:bg-wine">
                {!viewer.hasPremium ? "Assinar Premium" : viewer.premiumSource === "grant" ? "Meu plano" : "Minha assinatura"}
              </Link>
              <Link href="/conta" className="block px-4 py-2.5 text-sm hover:bg-wine">
                Conta
              </Link>
              {viewer.isAdmin && (
                <Link href="/admin" className="block px-4 py-2.5 text-sm text-amber hover:bg-wine">
                  Admin
                </Link>
              )}
              <form action={signOut} className="border-t border-line/70">
                <button type="submit" className="w-full px-4 py-2.5 text-left text-sm text-muted hover:bg-wine hover:text-cream">
                  Sair
                </button>
              </form>
            </div>
          </details>
        </div>
      </div>
    </header>
  );
}

export function BottomNav() {
  return (
    <nav
      aria-label="Principal"
      className="fixed inset-x-0 bottom-0 z-30 border-t border-line/60 bg-night/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden"
    >
      <div className="grid grid-cols-4">
        {[...links, { href: "/buscar", label: "Buscar", icon: "search" as const }].map((l) => (
          <NavLink key={l.href} href={l.href} variant="bottom">
            <Icon name={l.icon} />
            <span className="text-[11px]">{l.label === "Minhas leituras" ? "Leituras" : l.label}</span>
          </NavLink>
        ))}
      </div>
    </nav>
  );
}
