import type { Metadata } from "next";
import { getAdminCharacters, getTags } from "@/lib/data";
import { StoryForm } from "../story-form";

export const metadata: Metadata = { title: "Nova história" };

export default async function NewStoryPage() {
  const [tags, characters] = await Promise.all([getTags(), getAdminCharacters()]);
  return (
    <div className="max-w-3xl space-y-6">
      <h1 className="font-serif text-3xl text-cream">Nova história</h1>
      <StoryForm
        tags={tags}
        characters={characters.map((c) => ({ id: c.id, name: c.name, kind: c.kind, status: c.status }))}
        values={{
          title: "",
          slug: "",
          tagline: "",
          synopsis: "",
          cover_alt: "",
          status: "draft",
          featured: false,
          publish_at: "",
          target_minutes: null,
          tagIds: [],
          cast: [],
        }}
      />
    </div>
  );
}
