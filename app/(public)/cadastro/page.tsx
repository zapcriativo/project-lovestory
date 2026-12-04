import type { Metadata } from "next";
import Link from "next/link";
import { buttonStyles } from "@/components/ui";
import { signupsOpen, SIGNUPS_CLOSED_MESSAGE } from "@/lib/signups";
import { SignUpForm } from "./sign-up-form";

export const metadata: Metadata = { title: "Criar conta" };

export default async function SignUpPage({ searchParams }: PageProps<"/cadastro">) {
  const { next } = await searchParams;
  if (!signupsOpen()) {
    return (
      <div className="mx-auto w-full max-w-sm flex-1 space-y-6 py-12">
        <h1 className="font-serif text-4xl text-cream">Cadastros em breve</h1>
        <p role="status" className="rounded-lg border border-rose/40 bg-rose/10 px-4 py-3 text-cream">
          {SIGNUPS_CLOSED_MESSAGE}
        </p>
        <Link href={typeof next === "string" && next ? `/entrar?next=${encodeURIComponent(next)}` : "/entrar"} className={`${buttonStyles.primary} w-full`}>
          Entrar
        </Link>
      </div>
    );
  }
  return (
    <div className="mx-auto w-full max-w-sm flex-1 space-y-6 py-12">
      <div className="space-y-2">
        <h1 className="font-serif text-4xl text-cream">Criar conta</h1>
        <p className="text-muted">Grátis. Leia o começo de todas as histórias e, inteiras, as marcadas como Grátis e a grátis do mês.</p>
      </div>
      <SignUpForm next={typeof next === "string" ? next : ""} />
      <p className="text-sm text-muted">
        Já tem conta?{" "}
        <Link href="/entrar" className="font-medium text-rose hover:underline">
          Entrar
        </Link>
      </p>
    </div>
  );
}
