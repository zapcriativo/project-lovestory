import type { Metadata } from "next";
import Link from "next/link";
import { requireViewer } from "@/lib/data";
import { signOut } from "@/lib/actions/auth";
import { formatDateLong } from "@/lib/i18n/format";
import { getT } from "@/lib/i18n/server";
import { LanguageSwitcherSlot } from "@/components/language-switcher-slot";
import { buttonStyles } from "@/components/ui";
import { DisplayNameForm } from "./display-name-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())("meta.account") };
}

export default async function AccountPage() {
  const t = await getT();
  const viewer = await requireViewer();
  const { profile } = viewer;
  return (
    <div className="mx-auto max-w-xl space-y-8 pt-8">
      <h1 className="font-serif text-4xl text-cream">{t("account.title")}</h1>
      <section className="space-y-4 rounded-2xl border border-line/60 bg-plum p-6">
        <DisplayNameForm initial={profile.display_name ?? ""} />
        <dl className="grid gap-3 border-t border-line/60 pt-4 text-sm">
          <div className="flex justify-between gap-4">
            <dt className="text-muted">{t("account.email")}</dt>
            <dd className="text-cream">{viewer.email}</dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted">{t("account.adult")}</dt>
            <dd className="text-cream">
              {profile.age_verification_status === "verified" ? t("account.verified") : t("account.selfDeclared")}
              {profile.adult_confirmed_at && t("account.onDate", { date: formatDateLong(profile.adult_confirmed_at, t.locale) })}
            </dd>
          </div>
          <div className="flex justify-between gap-4">
            <dt className="text-muted">{t("account.plan")}</dt>
            <dd className="text-cream">
              {viewer.hasPremium ? t("account.planPremium") : t("account.planFree")}{" "}
              <Link href="/assinatura" className="text-rose hover:underline">
                {viewer.premiumSource === "grant" ? t("account.details") : t("account.manage")}
              </Link>
            </dd>
          </div>
        </dl>
      </section>
      <section className="space-y-3 rounded-2xl border border-line/60 bg-plum p-6" aria-labelledby="language-title">
        <div className="space-y-1">
          <h2 id="language-title" className="text-sm font-medium text-cream">
            {t("account.language")}
          </h2>
          <p className="text-xs text-muted">{t("account.languageHint")}</p>
        </div>
        <LanguageSwitcherSlot variant="list" />
      </section>
      <form action={signOut}>
        <button type="submit" className={buttonStyles.outline}>
          {t("account.signOut")}
        </button>
      </form>
    </div>
  );
}
