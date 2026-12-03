import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { z } from "zod";
import { getAdminCharacter, getAdminCharacters } from "@/lib/data";
import { veniceEnabled } from "@/lib/venice/client";
import { createClient } from "@/lib/supabase/server";
import { CharacterAvatar } from "@/components/character-avatar";
import { buttonStyles } from "@/components/ui";
import { CharacterForm } from "../character-form";
import { AvatarPanel } from "./avatar-panel";
import { DeleteCharacterButton } from "./delete-button";

export const metadata: Metadata = { title: "Editar personagem" };

export default async function EditCharacterPage({ params }: PageProps<"/admin/personagens/[id]">) {
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const [data, all] = await Promise.all([getAdminCharacter(id), getAdminCharacters()]);
  if (!data) notFound();
  const { character: c, memberIds, stories: links } = data;

  const supabase = await createClient();
  const { data: linked } = links.length
    ? await supabase.from("stories").select("id, title").in("id", links.map((l) => l.story_id))
    : { data: [] };
  const roleById = new Map(links.map((l) => [l.story_id, l.role]));

  return (
    <div className="space-y-10">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-serif text-3xl text-cream">{c.name}</h1>
        {c.status === "published" && (c.published_stories ?? 0) > 0 && (
          <Link href={`/personagem/${c.slug}`} className={buttonStyles.ghost}>
            Ver no app
          </Link>
        )}
      </div>

      <div className="grid gap-10 lg:grid-cols-[1fr_320px]">
        <CharacterForm
          individuals={all.filter((x) => x.kind === "individual").map((x) => ({ id: x.id, name: x.name }))}
          values={{
            id: c.id,
            name: c.name,
            slug: c.slug,
            kind: c.kind,
            origin_country: c.origin_country ?? "",
            age: c.age != null ? String(c.age) : "",
            bio: c.bio,
            personality: c.personality,
            visual: c.visual,
            status: c.status,
            sort_order: c.sort_order,
            avatar_alt: c.avatar_alt ?? "",
            memberIds,
          }}
        />
        <aside className="space-y-4">
          <div className="flex justify-center">
            <CharacterAvatar character={c} size="lg" />
          </div>
          <AvatarPanel characterId={c.id} veniceEnabled={veniceEnabled()} />
        </aside>
      </div>

      <section className="space-y-3">
        <h2 className="font-serif text-2xl text-cream">Histórias</h2>
        {(linked ?? []).length === 0 ? (
          <p className="text-sm text-muted">Ainda não está no elenco de nenhuma história. Vincule na tela de edição da história.</p>
        ) : (
          <ul className="divide-y divide-line/50 overflow-hidden rounded-xl border border-line/60 bg-plum/60">
            {(linked ?? []).map((s) => (
              <li key={s.id}>
                <Link href={`/admin/historias/${s.id}`} className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-wine">
                  <span className="text-cream">{s.title}</span>
                  <span className="text-xs text-muted">{roleById.get(s.id) === "protagonist" ? "Protagonista" : "Apoio"}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <DeleteCharacterButton id={c.id} name={c.name} />
    </div>
  );
}
