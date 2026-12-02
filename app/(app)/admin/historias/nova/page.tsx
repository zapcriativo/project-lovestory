import type { Metadata } from "next";
import { getTags } from "@/lib/data";
import { StoryForm } from "../story-form";

export const metadata: Metadata = { title: "Nova novelinha" };

export default async function NewStoryPage() {
  const tags = await getTags();
  return (
    <div className="max-w-3xl space-y-6">
      <h1 className="font-serif text-3xl text-cream">Nova novelinha</h1>
      <StoryForm
        tags={tags}
        values={{
          title: "",
          slug: "",
          tagline: "",
          synopsis: "",
          cover_alt: "",
          tier: "free",
          status: "draft",
          featured: false,
          premiere_at: "",
          total_chapters: 6,
          tagIds: [],
        }}
      />
    </div>
  );
}
