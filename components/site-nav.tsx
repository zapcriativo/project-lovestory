import Link from "next/link";
import type { Viewer } from "@/lib/data";
import { Icon, Logo } from "@/components/ui";
import { AccountMenu } from "@/components/account-menu";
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
          <AccountMenu
            name={name}
            hasPremium={viewer.hasPremium}
            isAdmin={viewer.isAdmin}
            planLabel={viewer.hasPremium ? "Premium" : "Plano grátis"}
            planLinkLabel={!viewer.hasPremium ? "Assinar Premium" : viewer.premiumSource === "grant" ? "Meu plano" : "Minha assinatura"}
          />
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
