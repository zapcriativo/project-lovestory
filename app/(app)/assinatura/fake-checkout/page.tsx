import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { requireViewer } from "@/lib/data";
import { isFakeBilling, premiumPriceCents } from "@/lib/billing";
import { fakeApprovePayment } from "@/lib/actions/billing";
import { priceLabel } from "@/lib/format";
import { buttonStyles } from "@/components/ui";

export const metadata: Metadata = { title: "Pagamento simulado" };

export default async function FakeCheckoutPage() {
  if (!isFakeBilling()) redirect("/assinatura");
  const viewer = await requireViewer();

  return (
    <div className="mx-auto max-w-md space-y-6 pt-12">
      <div className="rounded-xl border border-amber/40 bg-amber/10 px-4 py-3 text-sm text-amber">
        Pagamento simulado (modo de desenvolvimento). Nenhuma cobrança é feita.
      </div>
      <div className="space-y-4 rounded-2xl border border-line bg-plum p-6">
        <h1 className="font-serif text-3xl text-cream">Confirmar assinatura</h1>
        <dl className="space-y-2 text-sm">
          <div className="flex justify-between">
            <dt className="text-muted">Conta</dt>
            <dd className="text-cream">{viewer.email}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted">Plano</dt>
            <dd className="text-cream">Premium mensal</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-muted">Total</dt>
            <dd className="text-cream">{priceLabel(premiumPriceCents())}</dd>
          </div>
        </dl>
        <form action={fakeApprovePayment}>
          <button type="submit" className={`${buttonStyles.primary} w-full`}>
            Aprovar pagamento simulado
          </button>
        </form>
        <Link href="/assinatura" className={`${buttonStyles.ghost} w-full`}>
          Voltar
        </Link>
      </div>
    </div>
  );
}
