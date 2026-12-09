import Link from "next/link";
import { LanguageSwitcherSlot } from "@/components/language-switcher-slot";
import { buttonStyles, Icon } from "@/components/ui";
import { formatLanguageName } from "@/lib/i18n/format";
import { getT } from "@/lib/i18n/server";

const messageKeys = {
  category: "language.gapCategory",
  series: "language.gapSeries",
  character: "language.gapCharacter",
} as const;

/**
 * Página de tema, série ou personagem que existe, mas ainda não tem nenhuma história no idioma do site: em vez de um
 * 404, explica e deixa a pessoa trocar de idioma. `title` é o nome no idioma original.
 */
export async function LanguageGap({ title, kind }: { title: string; kind: keyof typeof messageKeys }) {
  const t = await getT();
  return (
    <div className="space-y-8 pt-6">
      <Link href="/descobrir" className="inline-flex items-center gap-2 text-sm text-muted hover:text-cream">
        <Icon name="arrow-left" className="size-4" /> {t("common.back")}
      </Link>
      <div className="mx-auto max-w-lg space-y-5 rounded-2xl border border-line/60 bg-plum px-6 py-10 text-center">
        <h1 className="font-serif text-3xl text-cream md:text-4xl">{title}</h1>
        <p className="text-muted">{t(messageKeys[kind], { language: formatLanguageName(t.locale, t.locale) })}</p>
        <div className="space-y-2">
          <p className="text-xs font-semibold tracking-widest text-muted">{t("language.seeOther")}</p>
          <LanguageSwitcherSlot variant="list" className="flex justify-center" />
        </div>
        <Link href="/descobrir" className={buttonStyles.outline}>
          {t("common.discoverStories")}
        </Link>
      </div>
    </div>
  );
}
