import Link from "next/link";
import { buttonStyles, Icon } from "@/components/ui";
import { getT } from "@/lib/i18n/server";
import { rich } from "@/lib/i18n/rich";
import { signupsOpen } from "@/lib/signups";

export default async function LandingPage() {
  const t = await getT();
  const open = signupsOpen();
  const points = [
    { title: t("landing.point1Title"), text: t("landing.point1Text") },
    { title: t("landing.point2Title"), text: t("landing.point2Text") },
    { title: t("landing.point3Title"), text: t("landing.point3Text") },
  ];
  return (
    <div className="grid flex-1 items-center gap-12 py-8 lg:grid-cols-[1.1fr_1fr]">
      <section className="space-y-7">
        <p className="text-xs font-semibold tracking-[0.25em] text-rose">{t("landing.kicker")}</p>
        <h1 className="font-serif text-5xl leading-[1.05] text-cream md:text-6xl">
          {rich(t("landing.title"), { em: (c) => <em className="text-rose">{c}</em> })}
        </h1>
        <p className="max-w-lg text-lg text-muted">
          {t("landing.subtitle")}
        </p>
        <div className="flex flex-wrap gap-3">
          {open ? (
            <Link href="/cadastro" className={buttonStyles.primary}>
              {t("landing.createFree")} <Icon name="arrow-right" />
            </Link>
          ) : (
            <button type="button" disabled aria-disabled="true" aria-describedby="cadastros-aviso" className={buttonStyles.primary}>
              {t("landing.signupsSoonButton")}
            </button>
          )}
          <Link href="/entrar" className={buttonStyles.outline}>
            {t("landing.haveAccount")}
          </Link>
        </div>
        {!open && (
          <p id="cadastros-aviso" role="status" className="text-sm text-muted">
            {t("landing.signupsSoonNote")}
          </p>
        )}
      </section>

      <section className="grid gap-4">
        {points.map((p, i) => (
          <div key={p.title} className="flex gap-4 rounded-2xl border border-line/70 bg-plum/70 p-5 backdrop-blur">
            <span className="font-serif text-3xl text-rose/80">{i + 1}</span>
            <div>
              <h2 className="font-serif text-xl text-cream">{p.title}</h2>
              <p className="mt-1 text-sm text-muted">{p.text}</p>
            </div>
          </div>
        ))}
      </section>
    </div>
  );
}
