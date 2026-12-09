// RASCUNHO DE TRADUÇÃO: precisa de revisão jurídica humana antes do lançamento.
// O texto em pt-BR já é provisório (ver `terms.draft` em messages/pt-BR.ts); as versões en/es/fr (messages/*.ts,
// chaves `terms.*`) são traduções automáticas do rascunho e só valem depois da revisão de um profissional.
import type { Metadata } from "next";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())("meta.terms") };
}

export default async function TermsPage() {
  const t = await getT();
  return (
    <article className="mx-auto max-w-2xl space-y-5 py-10 text-muted">
      <h1 className="font-serif text-4xl text-cream">{t("terms.title")}</h1>
      <p className="rounded-lg border border-amber/40 bg-amber/10 px-4 py-3 text-sm text-amber">{t("terms.draft")}</p>
      <h2 className="font-serif text-2xl text-cream">{t("terms.ageTitle")}</h2>
      <p>{t("terms.ageText")}</p>
      <h2 className="font-serif text-2xl text-cream">{t("terms.subscriptionTitle")}</h2>
      <p>{t("terms.subscriptionText")}</p>
      <h2 className="font-serif text-2xl text-cream">{t("terms.dataTitle")}</h2>
      <p>{t("terms.dataText")}</p>
    </article>
  );
}
