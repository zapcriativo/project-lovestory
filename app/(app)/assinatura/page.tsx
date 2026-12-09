import type { Metadata } from "next";
import { requireViewer } from "@/lib/data";
import { isFakeBilling, premiumPriceCents } from "@/lib/billing";
import { cancelSubscription, fakeExpireSubscription, resumeSubscription, startCheckout } from "@/lib/actions/billing";
import { formatDateLong, formatPrice } from "@/lib/i18n/format";
import { getT } from "@/lib/i18n/server";
import { rich } from "@/lib/i18n/rich";
import { buttonStyles, FormMessage, Icon } from "@/components/ui";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())("meta.premium") };
}

export default async function SubscriptionPage({ searchParams }: PageProps<"/assinatura">) {
  const t = await getT();
  const viewer = await requireViewer();
  const { ok } = await searchParams;
  const sub = viewer.subscription;
  // Premium concedido pelo admin: aparece como Premium normal, sem preço, cobrança nem cancelar.
  const granted = viewer.premiumSource === "grant";
  const active = viewer.premiumSource === "subscription";
  const canceled = active && sub?.cancel_at_period_end;
  const flash = {
    ativa: t("subscription.flashActive"),
    cancelada: t("subscription.flashCanceled"),
    reativada: t("subscription.flashResumed"),
    expirada: t("subscription.flashExpired"),
  } as Record<string, string>;
  const benefits = [t("subscription.benefit1"), t("subscription.benefit2"), t("subscription.benefit3"), t("subscription.benefit4")];
  const strong = (c: string) => <strong>{c}</strong>;

  return (
    <div className="mx-auto max-w-2xl space-y-8 pt-8">
      <div className="space-y-3 text-center">
        <p className="text-xs font-semibold tracking-[0.25em] text-amber">{t("subscription.eyebrow")}</p>
        <h1 className="font-serif text-4xl text-cream md:text-5xl">{t("subscription.title")}</h1>
      </div>

      <FormMessage success={typeof ok === "string" ? (flash[ok] ?? null) : null} />

      <section className="space-y-6 rounded-2xl border border-amber/40 bg-gradient-to-b from-wine to-plum p-6 md:p-8">
        <div className="flex items-baseline justify-between gap-4">
          <p className="font-serif text-2xl text-cream">{granted ? t("subscription.premium") : t("subscription.monthly")}</p>
          {!granted && (
            <p className="text-cream">
              <span className="font-serif text-4xl">{formatPrice(premiumPriceCents(), t.locale)}</span>
              <span className="text-muted">{t("subscription.perMonth")}</span>
            </p>
          )}
        </div>
        <ul className="space-y-2.5">
          {benefits.map((b) => (
            <li key={b} className="flex items-start gap-3 text-cream/90">
              <Icon name="check" className="mt-0.5 size-5 shrink-0 text-amber" /> {b}
            </li>
          ))}
        </ul>

        {granted ? (
          <div className="border-t border-line/60 pt-5">
            <p className="text-sm text-cream">{t("subscription.grantActive")}</p>
          </div>
        ) : active && sub ? (
          <div className="space-y-4 border-t border-line/60 pt-5">
            <p className="text-sm text-cream">
              {canceled
                ? rich(t("subscription.canceledUntil", { date: formatDateLong(sub.current_period_end, t.locale) }), { strong })
                : rich(t("subscription.activeRenews", { date: formatDateLong(sub.current_period_end, t.locale) }), { strong })}
            </p>
            <div className="flex flex-wrap gap-3">
              {canceled ? (
                <form action={resumeSubscription}>
                  <button type="submit" className={buttonStyles.primary}>
                    {t("subscription.resume")}
                  </button>
                </form>
              ) : (
                <form action={cancelSubscription}>
                  <button type="submit" className={buttonStyles.outline}>
                    {t("subscription.cancel")}
                  </button>
                </form>
              )}
            </div>
          </div>
        ) : (
          <form action={startCheckout} className="border-t border-line/60 pt-5">
            <button type="submit" className={`${buttonStyles.primary} w-full`}>
              {sub ? t("common.reactivate") : t("common.subscribe")} <Icon name="arrow-right" />
            </button>
            {sub && <p className="mt-3 text-center text-sm text-muted">{t("subscription.resumeNote")}</p>}
          </form>
        )}
      </section>

      {isFakeBilling() && active && (
        <section className="space-y-3 rounded-xl border border-dashed border-line p-5 text-sm">
          <p className="font-semibold text-muted">Ferramentas de teste (pagamento simulado)</p>
          <form action={fakeExpireSubscription}>
            <button type="submit" className={buttonStyles.ghost}>
              Simular fim do período pago
            </button>
          </form>
        </section>
      )}
    </div>
  );
}
