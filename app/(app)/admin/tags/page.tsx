import type { Metadata } from "next";
import { getTags } from "@/lib/data";
import { deleteTag } from "@/lib/actions/admin";
import { TagForm } from "./tag-form";

export const metadata: Metadata = { title: "Tags" };

const kindLabels = { representation: "Representação", style: "Estilo", intensity: "Intensidade" } as const;

export default async function TagsPage() {
  const tags = await getTags();
  return (
    <div className="max-w-3xl space-y-8">
      <h1 className="font-serif text-3xl text-cream">Tags</h1>
      <TagForm />
      {(Object.keys(kindLabels) as (keyof typeof kindLabels)[]).map((kind) => (
        <section key={kind} className="space-y-2">
          <h2 className="text-xs font-semibold uppercase tracking-widest text-muted">{kindLabels[kind]}</h2>
          <ul className="divide-y divide-line/50 rounded-xl border border-line/60 bg-plum/60">
            {tags
              .filter((t) => t.kind === kind)
              .map((t) => (
                <li key={t.id} className="flex items-center gap-4 px-4 py-2.5 text-sm">
                  <span className="flex-1 text-cream">{t.name}</span>
                  <code className="text-muted">{t.slug}</code>
                  <form action={deleteTag}>
                    <input type="hidden" name="id" value={t.id} />
                    <button type="submit" className="text-xs text-muted hover:text-rose">
                      Excluir
                    </button>
                  </form>
                </li>
              ))}
          </ul>
        </section>
      ))}
    </div>
  );
}
