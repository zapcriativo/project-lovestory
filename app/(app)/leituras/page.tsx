import type { Metadata } from "next";
import Link from "next/link";
import { getLibrary, requireViewer } from "@/lib/data";
import { ContinueReading } from "@/components/continue-reading";
import { buttonStyles } from "@/components/ui";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())("meta.myReadings") };
}

export default async function ReadingPage() {
  const t = await getT();
  const viewer = await requireViewer();
  const library = await getLibrary(viewer, t.locale);
  // Começou = leu algo ou ouviu algo da narração.
  const started = library.filter((i) => i.progress && (i.progress.position > 0 || i.progress.audioSeconds > 0));
  const isFinished = (i: (typeof started)[number]) => (i.progress?.position ?? 0) >= 0.99;
  const inProgress = started.filter((i) => !isFinished(i));
  const finished = started.filter(isFinished);
  const anyLocked = inProgress.some((i) => i.access.level !== "full");
  const expired = Boolean(viewer.subscription) && !viewer.hasPremium;

  return (
    <div className="space-y-10 pt-6">
      <h1 className="font-serif text-4xl text-cream">{t("readings.title")}</h1>
      {started.length === 0 ? (
        <div className="space-y-4 rounded-2xl border border-line/60 bg-plum p-8 text-center">
          <p className="text-muted">{t("readings.empty")}</p>
          <Link href="/descobrir" className={buttonStyles.primary}>
            {t("common.discoverStories")}
          </Link>
        </div>
      ) : (
        <>
          {anyLocked && !viewer.hasPremium && (
            <p className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber/40 bg-amber/10 px-4 py-3 text-sm text-cream">
              <span>{expired ? t("readings.expiredNote") : t("readings.lockedNote")}</span>
              <Link href="/assinatura" className="font-semibold text-amber hover:underline">
                {expired ? t("common.reactivate") : t("common.subscribe")}
              </Link>
            </p>
          )}
          <ContinueReading items={inProgress} title={t("readings.inProgress")} id="continue-in-progress" />
          <ContinueReading items={finished} title={t("readings.finished")} id="continue-finished" />
        </>
      )}
    </div>
  );
}
