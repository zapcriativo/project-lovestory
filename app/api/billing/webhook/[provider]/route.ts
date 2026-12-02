import { NextResponse } from "next/server";
import { applyBillingEvent, getBillingProvider } from "@/lib/billing";

// Ponto de entrada dos gateways reais. Cada provedor valida a assinatura do webhook em parseWebhook.
export async function POST(request: Request, ctx: RouteContext<"/api/billing/webhook/[provider]">) {
  const { provider: id } = await ctx.params;
  let provider;
  try {
    provider = getBillingProvider(id);
  } catch {
    return NextResponse.json({ error: "unknown_provider" }, { status: 404 });
  }

  try {
    const event = await provider.parseWebhook(request);
    if (event) await applyBillingEvent(event);
    return NextResponse.json({ received: true });
  } catch {
    return NextResponse.json({ error: "invalid_webhook" }, { status: 400 });
  }
}
