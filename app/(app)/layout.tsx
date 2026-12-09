import { requireViewer } from "@/lib/data";
import { SiteHeader, BottomNav } from "@/components/site-nav";
import { InstallPrompt } from "@/components/install-prompt";
import { LanguageSwitcherSlot } from "@/components/language-switcher-slot";

export default async function AppLayout({ children }: LayoutProps<"/">) {
  const viewer = await requireViewer();
  return (
    <div className="flex min-h-dvh flex-col">
      <SiteHeader viewer={viewer} languageSwitcher={<LanguageSwitcherSlot />} />
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 pb-28 md:px-6 md:pb-16">{children}</main>
      <BottomNav />
      <InstallPrompt />
    </div>
  );
}
