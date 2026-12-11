import type { Metadata } from "next";
import Link from "next/link";
import { buttonStyles } from "@/components/ui";
import { getT } from "@/lib/i18n/server";
import { signupsOpen } from "@/lib/signups";
import { SignUpForm } from "@/components/sign-up-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())("meta.signUp") };
}

export default async function SignUpPage({ searchParams }: PageProps<"/cadastro">) {
  const { next } = await searchParams;
  const t = await getT();
  if (!signupsOpen()) {
    return (
      <div className="mx-auto w-full max-w-sm flex-1 space-y-6 py-12">
        <h1 className="font-serif text-4xl text-cream">{t("auth.signUpSoonTitle")}</h1>
        <p role="status" className="rounded-lg border border-rose/40 bg-rose/10 px-4 py-3 text-cream">
          {t("auth.signUpSoonMessage")}
        </p>
        <Link href={typeof next === "string" && next ? `/entrar?next=${encodeURIComponent(next)}` : "/entrar"} className={`${buttonStyles.primary} w-full`}>
          {t("auth.signInSubmit")}
        </Link>
      </div>
    );
  }
  return (
    <div className="mx-auto w-full max-w-sm flex-1 space-y-6 py-12">
      <div className="space-y-2">
        <h1 className="font-serif text-4xl text-cream">{t("auth.signUpTitle")}</h1>
        <p className="text-muted">{t("auth.signUpSubtitle")}</p>
      </div>
      <SignUpForm next={typeof next === "string" ? next : ""} />
      <p className="text-sm text-muted">
        {t("auth.haveAccount")}{" "}
        <Link href="/entrar" className="font-medium text-rose hover:underline">
          {t("auth.signInSubmit")}
        </Link>
      </p>
    </div>
  );
}
