import type { Metadata } from "next";
import { getAdminCategories, getAdminCharacters, getTags } from "@/lib/data";
import { StoryForm } from "../story-form";

export const metadata: Metadata = { title: "Nova história" };

export default async function NewStoryPage() {
  const [tags, characters, categories] = await Promise.all([getTags(), getAdminCharacters(), getAdminCategories()]);
  return (
    <div className="max-w-3xl space-y-6">
      <h1 className="font-serif text-3xl text-cream">Nova história</h1>
      <StoryForm
        tags={tags}
        categories={categories.map((c) => ({ id: c.id, name: c.name, published: c.published }))}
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
          categoryIds: [],
          cast: [],
        }}
      />
    </div>
  );
}
