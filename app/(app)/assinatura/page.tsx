import type { Metadata } from "next";
import { requireViewer } from "@/lib/data";
import { isFakeBilling, premiumPriceCents } from "@/lib/billing";
import { cancelSubscription, fakeExpireSubscription, resumeSubscription, startCheckout } from "@/lib/actions/billing";
import { formatDate, priceLabel } from "@/lib/format";
import { buttonStyles, FormMessage, Icon } from "@/components/ui";

export const metadata: Metadata = { title: "Premium" };

const messages: Record<string, string> = {
  ativa: "Pronto! Seu Premium está ativo. Boa leitura.",
  cancelada: "Assinatura cancelada. Você continua com acesso até o fim do período pago.",
  reativada: "Que bom ter você de volta! A renovação automática foi reativada.",
  expirada: "Período encerrado (simulação). As histórias voltaram para a amostra grátis; o progresso continua salvo.",
};

const benefits = [
  "Todas as histórias do catálogo inteiras, do começo ao fim",
  "Narração com vozes para cada personagem",
  "Histórias novas assim que são lançadas",
  "Cancelou? O progresso fica guardado para quando voltar",
];

export default async function SubscriptionPage({ searchParams }: PageProps<"/assinatura">) {
  const viewer = await requireViewer();
  const { ok } = await searchParams;
  const sub = viewer.subscription;
  // Premium concedido pelo admin: aparece como Premium normal, sem preço, cobrança nem cancelar.
  const granted = viewer.premiumSource === "grant";
  const active = viewer.premiumSource === "subscription";
  const canceled = active && sub?.cancel_at_period_end;

  return (
    <div className="mx-auto max-w-2xl space-y-8 pt-8">
      <div className="space-y-3 text-center">
        <p className="text-xs font-semibold tracking-[0.25em] text-amber">ENTRELINHAS PREMIUM</p>
        <h1 className="font-serif text-4xl text-cream md:text-5xl">O catálogo inteiro, sem cadeado</h1>
      </div>

      <FormMessage success={typeof ok === "string" ? messages[ok] : null} />

      <section className="space-y-6 rounded-2xl border border-amber/40 bg-gradient-to-b from-wine to-plum p-6 md:p-8">
        <div className="flex items-baseline justify-between gap-4">
          <p className="font-serif text-2xl text-cream">{granted ? "Premium" : "Mensal"}</p>
          {!granted && (
            <p className="text-cream">
              <span className="font-serif text-4xl">{priceLabel(premiumPriceCents())}</span>
              <span className="text-muted">/mês</span>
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
            <p className="text-sm text-cream">Seu Premium está ativo.</p>
          </div>
        ) : active && sub ? (
          <div className="space-y-4 border-t border-line/60 pt-5">
            <p className="text-sm text-cream">
              {canceled ? (
                <>Cancelada. Acesso até <strong>{formatDate(sub.current_period_end)}</strong>.</>
              ) : (
                <>Ativa. Renova em <strong>{formatDate(sub.current_period_end)}</strong>.</>
              )}
            </p>
            <div className="flex flex-wrap gap-3">
              {canceled ? (
                <form action={resumeSubscription}>
                  <button type="submit" className={buttonStyles.primary}>
                    Reativar renovação
                  </button>
                </form>
              ) : (
                <form action={cancelSubscription}>
                  <button type="submit" className={buttonStyles.outline}>
                    Cancelar assinatura
                  </button>
                </form>
              )}
            </div>
          </div>
        ) : (
          <form action={startCheckout} className="border-t border-line/60 pt-5">
            <button type="submit" className={`${buttonStyles.primary} w-full`}>
              {sub ? "Reativar Premium" : "Assinar Premium"} <Icon name="arrow-right" />
            </button>
            {sub && <p className="mt-3 text-center text-sm text-muted">Você retoma cada história de onde parou.</p>}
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
