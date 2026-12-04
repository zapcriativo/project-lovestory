import type { Metadata } from "next";
import Link from "next/link";
import { signupsOpen } from "@/lib/signups";
import { SignInForm } from "./sign-in-form";

export const metadata: Metadata = { title: "Entrar" };

export default async function SignInPage({ searchParams }: PageProps<"/entrar">) {
  const { next, sessao } = await searchParams;
  return (
    <div className="mx-auto w-full max-w-sm flex-1 space-y-6 py-12">
      <div className="space-y-2">
        <h1 className="font-serif text-4xl text-cream">Bem-vinda(o) de volta</h1>
        <p className="text-muted">Entre para continuar de onde parou.</p>
      </div>
      {sessao === "expirada" && (
        <p role="status" className="rounded-lg border border-rose/40 bg-rose/10 px-4 py-3 text-sm text-cream">
          Sua sessão expirou. Entre de novo para continuar.
        </p>
      )}
      <SignInForm next={typeof next === "string" ? next : ""} />
      <p className="text-sm text-muted">
        {signupsOpen() ? (
          <>
            Ainda não tem conta?{" "}
            <Link href="/cadastro" className="font-medium text-rose hover:underline">
              Criar conta grátis
            </Link>
          </>
        ) : (
          "Novos cadastros em breve."
        )}
      </p>
    </div>
  );
}
