import type { Metadata } from "next";
import { listLanguagesAdmin } from "@/lib/actions/languages";
import { AddLanguageForm } from "./add-language-form";
import { LanguageRow } from "./language-row";

export const metadata: Metadata = { title: "Configurações" };

export default async function SettingsPage() {
  const languages = await listLanguagesAdmin();
  const active = languages.filter((l) => l.enabled).length;

  return (
    <div className="max-w-4xl space-y-8">
      <div className="space-y-2">
        <h1 className="font-serif text-3xl text-cream">Configurações</h1>
        <p className="text-muted">Idiomas do site: o que aparece no seletor da leitora e onde o admin pode gerar traduções.</p>
      </div>

      <section aria-labelledby="languages-title" className="space-y-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 id="languages-title" className="font-serif text-2xl text-cream">
            Idiomas
          </h2>
          <span className="text-xs text-muted">
            {active} {active === 1 ? "ativo" : "ativos"} de {languages.length}
          </span>
        </div>

        <p role="note" className="rounded-xl border border-amber/40 bg-amber/10 px-4 py-3 text-sm text-amber">
          Idioma novo funciona nas histórias na hora; os menus e botões do site ficam em inglês até existir um dicionário para ele.
        </p>

        {languages.length === 0 ? (
          <p className="rounded-xl border border-line/60 bg-plum/60 px-4 py-6 text-center text-sm text-muted">Nenhum idioma cadastrado.</p>
        ) : (
          <ul className="space-y-2">
            {languages.map((l) => (
              <LanguageRow
                key={l.code}
                language={{ code: l.code, name: l.name, nativeName: l.native_name, ttsLanguage: l.tts_language, enabled: l.enabled, sortOrder: l.sort_order, isDefault: l.is_default }}
              />
            ))}
          </ul>
        )}
      </section>

      <AddLanguageForm />
    </div>
  );
}
