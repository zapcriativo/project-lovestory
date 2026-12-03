import type { Metadata } from "next";
import { getAdminCharacters } from "@/lib/data";
import { CharacterForm } from "../character-form";

export const metadata: Metadata = { title: "Nova personagem" };

export default async function NewCharacterPage() {
  const all = await getAdminCharacters();
  return (
    <div className="max-w-3xl space-y-6">
      <h1 className="font-serif text-3xl text-cream">Nova personagem</h1>
      <CharacterForm
        individuals={all.filter((c) => c.kind === "individual").map((c) => ({ id: c.id, name: c.name }))}
        values={{ name: "", slug: "", kind: "individual", origin_country: "", age: "", bio: "", personality: "", visual: "", status: "draft", sort_order: 0, avatar_alt: "", memberIds: [] }}
      />
    </div>
  );
}
