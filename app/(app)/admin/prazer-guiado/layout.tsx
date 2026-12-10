import type { ReactNode } from "react";
import { GuidedTabs } from "./tabs";
import { TagsIndex } from "./tags-index";

export default function GuidedAdminLayout({ children }: { children: ReactNode }) {
  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="font-serif text-3xl text-cream">Prazer Guiado</h1>
        <p className="text-sm text-muted">
          Sessões guiadas por uma narradora, só para Premium. Tudo que você cria ou gera nasce como <strong className="text-cream">rascunho</strong> e só aparece para as leitoras depois
          de publicado.
        </p>
      </div>
      <TagsIndex />
      <GuidedTabs />
      {children}
    </div>
  );
}
