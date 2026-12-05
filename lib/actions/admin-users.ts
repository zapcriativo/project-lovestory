"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { sql } from "drizzle-orm";
import { requireAdmin } from "@/lib/data";
import { pgErrorCode, withViewer } from "@/lib/db/client";

// Usuárias no admin ("Tornar Premium"). As duas portas rodam como a admin logada (`withViewer`) e chamam
// funções `security definer` que checam `is_admin()` de novo no banco (public.admin_list_users / set_premium_grant).

/** Tamanho da página (não exportado: arquivo "use server" só exporta funções async; vai em `pageSize`). */
const ADMIN_USERS_PAGE_SIZE = 20;

export type SubscriptionStatus = "active" | "canceled" | "past_due" | "expired";

export type AdminUserRow = {
  id: string;
  email: string;
  displayName: string | null;
  /** ISO 8601. */
  createdAt: string;
  role: "reader" | "admin";
  /** Premium concedido pelo admin (checkbox "Tornar Premium"). */
  premiumGranted: boolean;
  /** Assinatura paga valendo agora (ativa, cancelada dentro do período ou past_due no período). */
  hasSubscription: boolean;
  /** Status bruto da assinatura, se já existiu alguma; null = nunca assinou. */
  subscriptionStatus: SubscriptionStatus | null;
};

export type AdminUsersResult = { ok: true; users: AdminUserRow[]; total: number; page: number; pageSize: number } | { ok: false; error: string };

const listSchema = z.object({
  q: z.string().trim().max(120).optional(),
  page: z.coerce.number().int().min(1).max(10_000).optional(),
});

/**
 * Lista as contas para o admin, mais novas primeiro, com busca por nome ou e-mail (sem diferenciar maiúsculas)
 * e paginação de ADMIN_USERS_PAGE_SIZE. Sem admin: requireAdmin redireciona para /descobrir.
 * Erros: "Dados inválidos.", "Não foi possível carregar as usuárias."
 */
export async function listUsersForAdmin(input: { q?: string; page?: number } = {}): Promise<AdminUsersResult> {
  const viewer = await requireAdmin();
  const parsed = listSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: "Dados inválidos." };
  const page = parsed.data.page ?? 1;
  const q = parsed.data.q || null;
  const offset = (page - 1) * ADMIN_USERS_PAGE_SIZE;

  type Row = {
    id: string;
    email: string;
    display_name: string | null;
    created_at: Date | string;
    role: "reader" | "admin";
    premium_granted: boolean;
    has_subscription: boolean;
    subscription_status: SubscriptionStatus | null;
    total: string | number;
  };
  try {
    const { rows, total } = await withViewer(viewer.id, async (tx) => {
      const res = await tx.execute<Row>(sql`select * from public.admin_list_users(${q}, ${ADMIN_USERS_PAGE_SIZE}, ${offset})`);
      let total = res.rows.length ? Number(res.rows[0].total) : 0;
      // Página além do fim: sem linhas não vem o total; a 1ª linha da busca traz (count(*) over () é antes do limit).
      if (!res.rows.length && offset > 0) {
        const c = await tx.execute<{ total: string | number }>(sql`select total from public.admin_list_users(${q}, 1, 0)`);
        total = Number(c.rows[0]?.total ?? 0);
      }
      return { rows: res.rows, total };
    });
    return {
      ok: true,
      page,
      pageSize: ADMIN_USERS_PAGE_SIZE,
      total,
      users: rows.map((r) => ({
        id: r.id,
        email: r.email,
        displayName: r.display_name,
        createdAt: new Date(r.created_at).toISOString(),
        role: r.role,
        premiumGranted: r.premium_granted,
        hasSubscription: r.has_subscription,
        subscriptionStatus: r.subscription_status,
      })),
    };
  } catch {
    return { ok: false, error: "Não foi possível carregar as usuárias." };
  }
}

const grantSchema = z.object({ userId: z.uuid(), granted: z.boolean() });

/**
 * "Tornar Premium": concede (granted=true) ou retira (false) o Premium da conta, sem data de fim e sem mexer
 * na assinatura. Idempotente. Sem admin: requireAdmin redireciona; o banco recusa de novo (42501).
 * Erros: "Dados inválidos.", "Conta não encontrada.", "Sem permissão.", "Não foi possível salvar."
 */
export async function setPremiumGrant(userId: string, granted: boolean): Promise<{ ok: true } | { ok: false; error: string }> {
  const viewer = await requireAdmin();
  const parsed = grantSchema.safeParse({ userId, granted });
  if (!parsed.success) return { ok: false, error: "Dados inválidos." };
  try {
    await withViewer(viewer.id, (tx) => tx.execute(sql`select public.set_premium_grant(${parsed.data.userId}::uuid, ${parsed.data.granted})`));
  } catch (error) {
    const code = pgErrorCode(error);
    if (code === "P0002") return { ok: false, error: "Conta não encontrada." };
    if (code === "42501") return { ok: false, error: "Sem permissão." };
    return { ok: false, error: "Não foi possível salvar." };
  }
  // O acesso da conta muda em todo o app (catálogo, leitura, áudio, conta).
  revalidatePath("/", "layout");
  return { ok: true };
}
