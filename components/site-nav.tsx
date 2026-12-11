import Link from "next/link";
import type { ReactNode } from "react";
import type { Viewer } from "@/lib/data";
import { Icon, Logo } from "@/components/ui";
import { AccountMenu } from "@/components/account-menu";
import { LoginButton } from "@/components/login-button";
import { NavLink } from "@/components/nav-link";
import { getT } from "@/lib/i18n/server";

// Navegação do site aberto: o visitante só vê o que é público (Descobrir, Buscar) mais o Prazer Guiado, que o proxy
// protege (clicar abre o pop-up de login e volta para lá). "Minhas leituras" e "Biblioteca" são pessoais e só aparecem
// para quem está logada (decisão: esconder em vez de mostrar com pop-up, para a barra do celular não ter itens mortos).
const links = [
  { href: "/", key: "nav.discover", icon: "home" as const, personal: false },
  { href: "/leituras", key: "nav.myReadings", icon: "book" as const, personal: true },
  { href: "/biblioteca", key: "nav.library", icon: "bookmark" as const, personal: true },
  { href: "/prazer-guiado", key: "nav.guided", icon: "heart-flame" as const, personal: false },
] as const;

/**
 * `languageSwitcher`: o seletor de idiomas (`LanguageSwitcherSlot`). Fica entre a busca e o menu da conta e cabe no
 * header do celular (globo + sigla do idioma). Sem ele, nada é renderizado.
 */
export async function SiteHeader({ viewer, languageSwitcher }: { viewer: Viewer | null; languageSwitcher?: ReactNode }) {
  const t = await getT();
  const name = viewer ? (viewer.profile.display_name ?? viewer.email.split("@")[0]) : "";
  return (
    <header className="sticky top-0 z-30 border-b border-line/60 bg-night/85 backdrop-blur-md">
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center gap-8 px-4 md:px-6">
        <Link href="/" aria-label={t("nav.homeAria")}>
          <Logo />
        </Link>
        <nav className="hidden items-center gap-6 md:flex" aria-label={t("nav.main")}>
          {links.filter((l) => viewer || !l.personal).map((l) => (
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
          {viewer ? (
          <AccountMenu
            name={name}
            hasPremium={viewer.hasPremium}
            isAdmin={viewer.isAdmin}
            planLabel={viewer.hasPremium ? t("accountMenu.planPremium") : t("accountMenu.planFree")}
            planLinkLabel={
              !viewer.hasPremium ? t("accountMenu.subscribe") : viewer.premiumSource === "grant" ? t("accountMenu.myPlan") : t("accountMenu.mySubscription")
            }
          />
          ) : (
            <LoginButton className="ml-1 inline-flex min-h-10 items-center justify-center rounded-lg bg-rose px-4 text-sm font-semibold text-night transition hover:bg-rose-strong focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cream">{t("nav.signIn")}</LoginButton>
          )}
        </div>
      </div>
    </header>
  );
}

export async function BottomNav({ signedIn }: { signedIn: boolean }) {
  const t = await getT();
  const items = [
    { href: "/", label: t("nav.discover"), icon: "home" as const, personal: false },
    { href: "/leituras", label: t("nav.readingsShort"), icon: "book" as const, personal: true },
    { href: "/biblioteca", label: t("nav.library"), icon: "bookmark" as const, personal: true },
    { href: "/prazer-guiado", label: t("nav.guidedShort"), icon: "heart-flame" as const, personal: false },
    { href: "/buscar", label: t("nav.search"), icon: "search" as const, personal: false },
  ].filter((l) => signedIn || !l.personal);
  return (
    <nav
      aria-label={t("nav.main")}
      className="fixed inset-x-0 bottom-0 z-30 border-t border-line/60 bg-night/95 pb-[env(safe-area-inset-bottom)] backdrop-blur-md md:hidden"
    >
      <div className={signedIn ? "grid grid-cols-5" : "grid grid-cols-3"}>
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
