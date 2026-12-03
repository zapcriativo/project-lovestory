import type { Metadata } from "next";
import Link from "next/link";
import { getLibrary, requireViewer } from "@/lib/data";
import { ContinueReading } from "@/components/continue-reading";
import { buttonStyles } from "@/components/ui";

export const metadata: Metadata = { title: "Minhas leituras" };

export default async function ReadingPage() {
  const viewer = await requireViewer();
  const library = await getLibrary(viewer);
  // Começou = leu algo ou ouviu algo da narração.
  const started = library.filter((i) => i.progress && (i.progress.position > 0 || i.progress.audioSeconds > 0));
  const isFinished = (i: (typeof started)[number]) => (i.progress?.position ?? 0) >= 0.99;
  const inProgress = started.filter((i) => !isFinished(i));
  const finished = started.filter(isFinished);
  const anyLocked = inProgress.some((i) => i.access.level !== "full");
  const expired = Boolean(viewer.subscription) && !viewer.hasPremium;

  return (
    <div className="space-y-10 pt-6">
      <h1 className="font-serif text-4xl text-cream">Minhas leituras</h1>
      {started.length === 0 ? (
        <div className="space-y-4 rounded-2xl border border-line/60 bg-plum p-8 text-center">
          <p className="text-muted">Você ainda não começou nenhuma história. Quando começar, ela aparece aqui para você continuar de onde parou.</p>
          <Link href="/descobrir" className={buttonStyles.primary}>
            Descobrir histórias
          </Link>
        </div>
      ) : (
        <>
          {anyLocked && !viewer.hasPremium && (
            <p className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber/40 bg-amber/10 px-4 py-3 text-sm text-cream">
              <span>
                {expired ? "Sua assinatura terminou: as histórias voltaram para a amostra grátis." : "Com cadeado: você lê a amostra grátis."} O
                progresso fica salvo.
              </span>
              <Link href="/assinatura" className="font-semibold text-amber hover:underline">
                {expired ? "Reativar Premium" : "Assinar Premium"}
              </Link>
            </p>
          )}
          <ContinueReading items={inProgress} title="Em andamento" />
          <ContinueReading items={finished} title="Lidas até o fim" />
        </>
      )}
    </div>
  );
}
