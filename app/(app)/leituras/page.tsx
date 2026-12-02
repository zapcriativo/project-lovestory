import type { Metadata } from "next";
import Link from "next/link";
import { getLibrary, requireViewer } from "@/lib/data";
import { ContinueReading } from "@/components/continue-reading";
import { buttonStyles } from "@/components/ui";

export const metadata: Metadata = { title: "Minhas leituras" };

export default async function ReadingPage() {
  const viewer = await requireViewer();
  const library = await getLibrary(viewer);
  const started = library.filter((i) => i.progress);
  const inProgress = started.filter((i) => !(i.story.is_complete && i.progress?.chapters?.number === i.story.total_chapters && Number(i.progress.position) > 0.95));
  const finished = started.filter((i) => !inProgress.includes(i));

  return (
    <div className="space-y-10 pt-6">
      <h1 className="font-serif text-4xl text-cream">Minhas leituras</h1>
      {started.length === 0 ? (
        <div className="space-y-4 rounded-2xl border border-line/60 bg-plum p-8 text-center">
          <p className="text-muted">Você ainda não começou nenhuma novelinha.</p>
          <Link href="/descobrir" className={buttonStyles.primary}>
            Descobrir histórias
          </Link>
        </div>
      ) : (
        <>
          <ContinueReading items={inProgress} viewer={viewer} title="Em andamento" />
          <ContinueReading items={finished} viewer={viewer} title="Terminadas" />
        </>
      )}
    </div>
  );
}
