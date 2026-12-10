import type { Metadata } from "next";
import { getGuidedSetup } from "@/lib/data";
import { FormMessage } from "@/components/ui";
import { getT } from "@/lib/i18n/server";
import { GuidedForm } from "./guided-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())("guided.title") };
}

export default async function GuidedPage() {
  const t = await getT();
  let setup: Awaited<ReturnType<typeof getGuidedSetup>> | null = null;
  try {
    setup = await getGuidedSetup();
  } catch (e) {
    console.error("[guided] setup", e);
  }

  return (
    <div className="mx-auto max-w-3xl space-y-6 pt-6">
      <header className="space-y-2">
        <h1 className="font-serif text-4xl text-cream">{t("guided.title")}</h1>
        <p className="text-muted">Uma narradora guia o casal, passo a passo, ao som de uma música de fundo. Escolham como querem a sessão e comecem quando estiverem à vontade.</p>
      </header>
      {t.locale !== "pt-BR" && <p role="note" className="rounded-lg border border-amber/40 bg-amber/10 px-4 py-3 text-sm text-amber">{t("guided.onlyPortuguese")}</p>}
      {setup ? <GuidedForm setup={setup} /> : <FormMessage error="Não foi possível carregar o Prazer Guiado agora. Tente de novo em instantes." />}
    </div>
  );
}
