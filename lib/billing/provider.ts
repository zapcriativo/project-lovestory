// Contrato que qualquer gateway de pagamento precisa cumprir.
// Para trocar de gateway: novo arquivo que implementa BillingProvider + registro em index.ts.

export type SubscriptionStatus = "active" | "canceled" | "past_due" | "expired";

/** Evento normalizado: o único formato que chega ao banco. */
export type BillingEvent = {
  userId: string;
  provider: string;
  providerRef: string | null;
  status: SubscriptionStatus;
  currentPeriodEnd: Date;
  cancelAtPeriodEnd: boolean;
};

export type CurrentSubscription = {
  userId: string;
  providerRef: string | null;
  status: SubscriptionStatus;
  currentPeriodEnd: Date;
};

export interface BillingProvider {
  readonly id: string;
  /** URL para onde mandar a pessoa pagar. */
  createCheckout(input: { userId: string; email: string; returnUrl: string }): Promise<{ url: string }>;
  /** Cancela ao fim do período pago. */
  cancel(sub: CurrentSubscription): Promise<BillingEvent>;
  /** Desfaz o cancelamento enquanto o período ainda vale. */
  resume(sub: CurrentSubscription): Promise<BillingEvent>;
  /** Valida e traduz o webhook do gateway. null = ignorar. */
  parseWebhook(request: Request): Promise<BillingEvent | null>;
}
