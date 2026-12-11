import type { Metadata } from "next";
import Link from "next/link";
import { getT } from "@/lib/i18n/server";
import { signupsOpen } from "@/lib/signups";
import { SignInForm } from "@/components/sign-in-form";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())("meta.signIn") };
}

export default async function SignInPage({ searchParams }: PageProps<"/entrar">) {
  const { next, sessao } = await searchParams;
  const t = await getT();
  return (
    <div className="mx-auto w-full max-w-sm flex-1 space-y-6 py-12">
      <div className="space-y-2">
        <h1 className="font-serif text-4xl text-cream">{t("auth.signInTitle")}</h1>
        <p className="text-muted">{t("auth.signInSubtitle")}</p>
      </div>
      {sessao === "expirada" && (
        <p role="status" className="rounded-lg border border-rose/40 bg-rose/10 px-4 py-3 text-sm text-cream">
          {t("auth.sessionExpired")}
        </p>
      )}
      <SignInForm next={typeof next === "string" ? next : ""} />
      <p className="text-sm text-muted">
        {signupsOpen() ? (
          <>
            {t("auth.noAccount")}{" "}
            <Link href="/cadastro" className="font-medium text-rose hover:underline">
              {t("auth.createFree")}
            </Link>
          </>
        ) : (
          t("auth.signupsSoonShort")
        )}
      </p>
    </div>
  );
}
