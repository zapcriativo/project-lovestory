import type { Metadata } from "next";
import { confirmAge } from "@/lib/actions/auth";
import { buttonStyles } from "@/components/ui";
import { getT } from "@/lib/i18n/server";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getT())("meta.ageGate") };
}

export default async function AgeGatePage({ searchParams }: PageProps<"/maiores">) {
  const { next } = await searchParams;
  const t = await getT();
  return (
    <div className="mx-auto flex max-w-md flex-1 flex-col justify-center gap-6 py-12 text-center">
      <span className="mx-auto flex size-20 items-center justify-center rounded-full border-2 border-rose font-serif text-3xl text-rose">
        18+
      </span>
      <h1 className="font-serif text-4xl text-cream">{t("ageGate.title")}</h1>
      <p className="text-muted">
        {t("ageGate.text")}
      </p>
      <form action={confirmAge} className="flex flex-col gap-3">
        <input type="hidden" name="next" value={typeof next === "string" ? next : "/"} />
        <button type="submit" className={buttonStyles.primary}>
          {t("ageGate.confirm")}
        </button>
        <a href="https://www.google.com" className={buttonStyles.ghost}>
          {t("ageGate.leave")}
        </a>
      </form>
    </div>
  );
}
