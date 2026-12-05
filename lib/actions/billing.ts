"use server";

import { headers } from "next/headers";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requireViewer, type Viewer } from "@/lib/data";
import { applyBillingEvent, getBillingProvider, isFakeBilling } from "@/lib/billing";
import { FakeBillingProvider } from "@/lib/billing/fake";
import type { CurrentSubscription } from "@/lib/billing/provider";

function current(viewer: Viewer): CurrentSubscription | null {
  const s = viewer.subscription;
  if (!s) return null;
  return { userId: viewer.id, providerRef: s.provider_ref, status: s.status, currentPeriodEnd: new Date(s.current_period_end) };
}

export async function startCheckout() {
  const viewer = await requireViewer();
  if (viewer.hasPremium) redirect("/assinatura");
  const origin = (await headers()).get("origin") ?? process.env.NEXT_PUBLIC_SITE_URL!;
  const { url } = await getBillingProvider().createCheckout({ userId: viewer.id, email: viewer.email, returnUrl: `${origin}/assinatura` });
  redirect(url);
}

export async function cancelSubscription() {
  const viewer = await requireViewer();
  const sub = current(viewer);
  // Só assinatura valendo se cancela (Premium concedido pelo admin não tem cobrança).
  if (!sub || viewer.premiumSource !== "subscription") redirect("/assinatura");
  await applyBillingEvent(await getBillingProvider().cancel(sub));
  revalidatePath("/", "layout");
  redirect("/assinatura?ok=cancelada");
}

export async function resumeSubscription() {
  const viewer = await requireViewer();
  const sub = current(viewer);
  // Fora do período pago, reativar = assinar de novo.
  if (!sub || viewer.premiumSource !== "subscription") return startCheckout();
  await applyBillingEvent(await getBillingProvider().resume(sub));
  revalidatePath("/", "layout");
  redirect("/assinatura?ok=reativada");
}

// --- Só no modo fake -----------------------------------------------------------

export async function fakeApprovePayment() {
  if (!isFakeBilling()) redirect("/assinatura");
  const viewer = await requireViewer();
  await applyBillingEvent(new FakeBillingProvider().approve(viewer.id));
  revalidatePath("/", "layout");
  redirect("/assinatura?ok=ativa");
}

export async function fakeExpireSubscription() {
  if (!isFakeBilling()) redirect("/assinatura");
  const viewer = await requireViewer();
  const sub = current(viewer);
  if (sub) await applyBillingEvent(new FakeBillingProvider().expire(sub));
  revalidatePath("/", "layout");
  redirect("/assinatura?ok=expirada");
}
