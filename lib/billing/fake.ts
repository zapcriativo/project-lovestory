import type { BillingEvent, BillingProvider, CurrentSubscription } from "@/lib/billing/provider";

const PERIOD_DAYS = 30;

/**
 * Provedor de mentira para desenvolvimento e testes: o "checkout" é uma página
 * interna (/assinatura/fake-checkout) que aprova na hora. Nada é cobrado.
 */
export class FakeBillingProvider implements BillingProvider {
  readonly id = "fake";

  async createCheckout({ returnUrl }: { userId: string; email: string; returnUrl: string }) {
    const url = new URL("/assinatura/fake-checkout", returnUrl);
    return { url: url.pathname + url.search };
  }

  /** Usado pela página de checkout fake ao "aprovar" o pagamento. */
  approve(userId: string, now = new Date()): BillingEvent {
    return {
      userId,
      provider: this.id,
      providerRef: `fake_${userId.slice(0, 8)}_${now.getTime()}`,
      status: "active",
      currentPeriodEnd: new Date(now.getTime() + PERIOD_DAYS * 24 * 3600_000),
      cancelAtPeriodEnd: false,
    };
  }

  /** Só no fake: pula para o fim do período, para testar o cadeado. */
  expire(sub: CurrentSubscription, now = new Date()): BillingEvent {
    return { ...this.base(sub), status: "expired", currentPeriodEnd: new Date(now.getTime() - 1000), cancelAtPeriodEnd: false };
  }

  async cancel(sub: CurrentSubscription): Promise<BillingEvent> {
    return { ...this.base(sub), status: "canceled", cancelAtPeriodEnd: true };
  }

  async resume(sub: CurrentSubscription): Promise<BillingEvent> {
    return { ...this.base(sub), status: "active", cancelAtPeriodEnd: false };
  }

  async parseWebhook(): Promise<BillingEvent | null> {
    return null;
  }

  private base(sub: CurrentSubscription): BillingEvent {
    return {
      userId: sub.userId,
      provider: this.id,
      providerRef: sub.providerRef,
      status: sub.status,
      currentPeriodEnd: sub.currentPeriodEnd,
      cancelAtPeriodEnd: false,
    };
  }
}
