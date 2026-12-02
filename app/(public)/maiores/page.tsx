import type { Metadata } from "next";
import { confirmAge } from "@/lib/actions/auth";
import { buttonStyles } from "@/components/ui";

export const metadata: Metadata = { title: "Conteúdo para maiores de 18" };

export default async function AgeGatePage({ searchParams }: PageProps<"/maiores">) {
  const { next } = await searchParams;
  return (
    <div className="mx-auto flex max-w-md flex-1 flex-col justify-center gap-6 py-12 text-center">
      <span className="mx-auto flex size-20 items-center justify-center rounded-full border-2 border-rose font-serif text-3xl text-rose">
        18+
      </span>
      <h1 className="font-serif text-4xl text-cream">Antes de entrar</h1>
      <p className="text-muted">
        O Entrelinhas publica ficção com conteúdo sexual e é exclusivo para pessoas com 18 anos ou mais. Ao continuar, você
        confirma que é maior de idade.
      </p>
      <form action={confirmAge} className="flex flex-col gap-3">
        <input type="hidden" name="next" value={typeof next === "string" ? next : "/"} />
        <button type="submit" className={buttonStyles.primary}>
          Tenho 18 anos ou mais
        </button>
        <a href="https://www.google.com" className={buttonStyles.ghost}>
          Sair
        </a>
      </form>
    </div>
  );
}
