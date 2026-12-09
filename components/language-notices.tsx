import Link from "next/link";
import { Icon } from "@/components/ui";
import { formatLanguageName } from "@/lib/i18n/format";
import { getT } from "@/lib/i18n/server";

/** A história ainda não existe no idioma do site: ela aparece no original. Aviso discreto, no idioma da interface. */
export async function FallbackNotice({ requested, shown }: { requested: string; shown: string }) {
  const t = await getT();
  return (
    <p role="note" className="flex items-start gap-2 rounded-xl border border-line/60 bg-plum/70 px-4 py-3 text-sm text-muted">
      <Icon name="globe" className="mt-0.5 size-4 shrink-0" />
      {t("language.fallbackNotice", { requested: formatLanguageName(requested, t.locale), shown: formatLanguageName(shown, t.locale) })}
    </p>
  );
}

/**
 * Há texto no idioma, mas não narração: "Áudio não disponível no seu idioma". Se a narração existe em outros idiomas
 * (`listen`), oferece ouvir neles (só passe `listen` para quem tem acesso completo: sem ele não há áudio em idioma nenhum).
 */
export async function AudioUnavailable({ slug, listen = [] }: { slug: string; listen?: { code: string; nativeName: string }[] }) {
  const t = await getT();
  return (
    <div role="note" className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-line/60 bg-plum/70 px-4 py-3 text-sm text-muted">
      <span className="inline-flex items-center gap-2">
        <Icon name="headphones" className="size-4 shrink-0" /> {t("language.audioUnavailable")}
      </span>
      {listen.map((l) => (
        <Link
          key={l.code}
          href={`/ler/${slug}?audio=${encodeURIComponent(l.code)}`}
          className="inline-flex items-center gap-1.5 font-medium text-rose hover:underline focus-visible:outline-2 focus-visible:outline-rose"
        >
          {t("language.listenInLanguage", { language: l.nativeName })}
        </Link>
      ))}
    </div>
  );
}

/**
 * Menu de áudio: a história tem narração em mais de um idioma. Escolher outro idioma toca a narração dele com o texto
 * atual (os parágrafos são os mesmos nos dois idiomas). É um link: a página recarrega com `?audio=` e o player já vem
 * com a narração e os tempos certos. `textLanguage` = idioma do texto em tela (o padrão, sem `?audio=`).
 */
export async function AudioLanguageMenu({
  slug,
  textLanguage,
  current,
  languages,
}: {
  slug: string;
  textLanguage: string;
  current: string;
  languages: { code: string; nativeName: string }[];
}) {
  const t = await getT();
  return (
    <nav aria-label={t("language.listenIn")} className="flex flex-wrap items-center gap-2">
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold tracking-widest text-muted">
        <Icon name="headphones" className="size-4" /> {t("language.listenIn")}
      </span>
      {languages.map((l) => {
        const active = l.code === current;
        return (
          <Link
            key={l.code}
            href={l.code === textLanguage ? `/ler/${slug}` : `/ler/${slug}?audio=${encodeURIComponent(l.code)}`}
            replace
            scroll={false}
            lang={l.code}
            aria-current={active ? "true" : undefined}
            className={`inline-flex min-h-8 items-center rounded-full border px-3 py-1 text-xs transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose ${
              active ? "border-rose bg-rose font-semibold text-night" : "border-line text-cream hover:border-rose/70"
            }`}
          >
            {l.nativeName}
          </Link>
        );
      })}
    </nav>
  );
}
