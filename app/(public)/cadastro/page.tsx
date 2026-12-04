import type { Metadata } from "next";
import Link from "next/link";
import { SignUpForm } from "./sign-up-form";

export const metadata: Metadata = { title: "Criar conta" };

export default async function SignUpPage({ searchParams }: PageProps<"/cadastro">) {
  const { next } = await searchParams;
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
