import Link from "next/link";
import type { ReactNode } from "react";
import type { Viewer } from "@/lib/data";
import { Icon, Logo } from "@/components/ui";
import { AccountMenu } from "@/components/account-menu";
import { NavLink } from "@/components/nav-link";
import { getT } from "@/lib/i18n/server";

const links = [
  { href: "/descobrir", key: "nav.discover", icon: "home" as const },
  { href: "/leituras", key: "nav.myReadings", icon: "book" as const },
  { href: "/biblioteca", key: "nav.library", icon: "bookmark" as const },
  { href: "/prazer-guiado", key: "nav.guided", icon: "heart-flame" as const },
] as const;

/**
 * `languageSwitcher`: o seletor de idiomas (`LanguageSwitcherSlot`). Fica entre a busca e o menu da conta e cabe no
 * header do celular (globo + sigla do idioma). Sem ele, nada é renderizado.
 */
export async function SiteHeader({ viewer, languageSwitcher }: { viewer: Viewer; languageSwitcher?: ReactNode }) {
  const t = await getT();
  const name = viewer.profile.display_name ?? viewer.email.split("@")[0];
  return (
    <header className="sticky top-0 z-30 border-b border-line/60 bg-night/85 backdrop-blur-md">
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center gap-8 px-4 md:px-6">
        <Link href="/descobrir" aria-label={t("nav.homeAria")}>
          <Logo />
        </Link>
        <nav className="hidden items-center gap-6 md:flex" aria-label={t("nav.main")}>
          {links.map((l) => (
            <NavLink key={l.href} href={l.href} variant="top">
              {t(l.key)}
            </NavLink>
          ))}
        </nav>
        <div className="ml-auto flex items-center gap-1">
          <Link href="/buscar" className="rounded-lg p-2.5 text-cream hover:bg-wine" aria-label={t("nav.search")}>
            <Icon name="search" />
          </Link>
          {languageSwitcher}
          <AccountMenu
            name={name}
            hasPremium={viewer.hasPremium}
            isAdmin={viewer.isAdmin}
            planLabel={viewer.hasPremium ? t("accountMenu.planPremium") : t("accountMenu.planFree")}
            planLinkLabel={
              !viewer.hasPremium ? t("accountMenu.subscribe") : viewer.premiumSource === "grant" ? t("accountMenu.myPlan") : t("accountMenu.mySubscription")
            }
          />
        </div>
      </div>
    </header>
  );
}

export async function BottomNav() {
  const t = await getT();
  const items = [
    { href: "/descobrir", label: t("nav.discover"), icon: "home" as const },
    { href: "/leituras", label: t("nav.readingsShort"), icon: "book" as const },
    { href: "/biblioteca", label: t("nav.library"), icon: "bookmark" as const },
    { href: "/prazer-guiado", label: t("nav.guidedShort"), icon: "heart-flame" as const },
    { href: "/buscar", label: t("nav.search"), icon: "search" as const },
  ];
  return (
    <nav
      aria-label={t("nav.main")}
      className="fixed inset-x-0 bottom-0 z-30 border-t border-line/60 bg-night/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden"
    >
      <div className="grid grid-cols-5">
        {items.map((l) => (
          <NavLink key={l.href} href={l.href} variant="bottom">
            <Icon name={l.icon} />
            <span className="text-[11px]">{l.label}</span>
          </NavLink>
        ))}
      </div>
    </nav>
  );
}
