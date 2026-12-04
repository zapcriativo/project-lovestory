import "server-only";
import { withServiceDb } from "@/lib/db/client";
import { subscriptions } from "@/lib/db/schema";
import { FakeBillingProvider } from "@/lib/billing/fake";
import type { BillingEvent, BillingProvider } from "@/lib/billing/provider";

const providers: Record<string, () => BillingProvider> = {
  fake: () => new FakeBillingProvider(),
};

export function getBillingProvider(id = process.env.BILLING_PROVIDER ?? "fake"): BillingProvider {
  if (id === "fake" && process.env.VERCEL_ENV === "production") {
    throw new Error("O provedor de pagamento fake não pode rodar em produção.");
  }
  const factory = providers[id];
  if (!factory) throw new Error(`Provedor de pagamento desconhecido: ${id}`);
  return factory();
}

export function isFakeBilling() {
  return (process.env.BILLING_PROVIDER ?? "fake") === "fake" && process.env.VERCEL_ENV !== "production";
}

export function premiumPriceCents() {
  return Number(process.env.PREMIUM_PRICE_CENTS ?? 1990);
}

/** Grava o evento normalizado. Única porta de escrita em `subscriptions`. */
export async function applyBillingEvent(event: BillingEvent) {
  const values = {
    provider: event.provider,
    provider_ref: event.providerRef,
    status: event.status,
    current_period_end: event.currentPeriodEnd.toISOString(),
    cancel_at_period_end: event.cancelAtPeriodEnd,
  };
  // Login `app_service` (papel service_role): a regra de quem pode assinar já foi checada pelo chamador.
  await withServiceDb((tx) =>
    tx
      .insert(subscriptions)
      .values({ user_id: event.userId, ...values })
      .onConflictDoUpdate({ target: subscriptions.user_id, set: values }),
  );
}
