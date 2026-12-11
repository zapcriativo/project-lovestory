import { getViewer } from "@/lib/data";
import { ageGateConfirmed } from "@/lib/age-gate";
import { getSignupsOpen } from "@/lib/actions/auth";
import { SiteHeader, BottomNav } from "@/components/site-nav";
import { InstallPrompt } from "@/components/install-prompt";
import { LanguageSwitcherSlot } from "@/components/language-switcher-slot";
import { AuthDialogs } from "@/components/auth-dialogs";

// Layout do site aberto: catálogo, histórias (amostra), buscas, categorias, séries e personagens servem para visitantes
// (`viewer` nulo). As telas pessoais (leituras, biblioteca, conta, assinatura, prazer guiado, admin) chamam
// `requireViewer()`/`requireAdmin()` e mandam o visitante para o pop-up de login.
export default async function AppLayout({ children }: LayoutProps<"/">) {
  const [viewer, ageOk, signupsOpen] = await Promise.all([getViewer(), ageGateConfirmed(), getSignupsOpen()]);
  return (
    <AuthDialogs needsAge={!viewer && !ageOk} signupsOpen={signupsOpen} signedIn={Boolean(viewer)}>
      {/* `#app-shell` fica `inert` enquanto um modal está aberto; o HTML do servidor é o mesmo (indexável). */}
      <div id="app-shell" className="flex min-h-dvh flex-col">
        <SiteHeader viewer={viewer} languageSwitcher={<LanguageSwitcherSlot />} />
        <main id="conteudo" tabIndex={-1} className="mx-auto w-full max-w-6xl flex-1 px-4 pb-28 outline-none md:px-6 md:pb-16">
          {children}
        </main>
        <BottomNav signedIn={Boolean(viewer)} />
        <InstallPrompt />
      </div>
    </AuthDialogs>
  );
}
