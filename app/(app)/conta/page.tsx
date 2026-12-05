import type { Metadata } from "next";
import Link from "next/link";
import { requireViewer } from "@/lib/data";
import { signOut } from "@/lib/actions/auth";
import { formatDate } from "@/lib/format";
import { buttonStyles } from "@/components/ui";
import { DisplayNameForm } from "./display-name-form";

export const metadata: Metadata = { title: "Conta" };

export default async function AccountPage() {
  const viewer = await requireViewer();
  const { profile } = viewer;
  return (
    <div className="mx-auto max-w-xl space-y-8 pt-8">
      <h1 className="font-serif text-4xl text-cream">Conta</h1>
      <section className="space-y-4 rounded-2xl border border-line/60 bg-plum p-6">
        <DisplayNameForm initial={profile.display_name ?? ""} />
        <dl className="grid gap-3 border-t border-line/60 pt-4 text-sm">
          <div className="flex justify-between gap-4">
            <dt className="text-muted">E-mail</dt>
            <dd className="text-cream">{viewer.email}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted">Maioridade</dt>
            <dd className="text-cream">
              {profile.age_verification_status === "verified" ? "Verificada" : "Autodeclarada"}
              {profile.adult_confirmed_at && ` em ${formatDate(profile.adult_confirmed_at)}`}
            </dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted">Plano</dt>
            <dd className="text-cream">
              {viewer.hasPremium ? "Premium" : "Grátis"}{" "}
              <Link href="/assinatura" className="text-rose hover:underline">
                {viewer.premiumSource === "grant" ? "detalhes" : "gerenciar"}
              </Link>
            </dd>
          </div>
        </dl>
      </section>
      <form action={signOut}>
        <button type="submit" className={buttonStyles.outline}>
          Sair da conta
        </button>
      </form>
    </div>
  );
}
