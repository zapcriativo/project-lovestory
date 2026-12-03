import type { Metadata } from "next";

export const metadata: Metadata = { title: "Sem conexão" };

export default function OfflinePage() {
  return (
    <div className="mx-auto flex max-w-md flex-1 flex-col justify-center gap-4 py-16 text-center">
      <h1 className="font-serif text-4xl text-cream">Sem conexão</h1>
      <p className="text-muted">
        As histórias e narrações não ficam salvas no aparelho, para proteger sua privacidade. Assim que a internet voltar, é só continuar de onde
        parou.
      </p>
    </div>
  );
}
