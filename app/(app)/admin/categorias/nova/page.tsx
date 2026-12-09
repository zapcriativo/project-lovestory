import type { Metadata } from "next";
import Link from "next/link";
import { Icon } from "@/components/ui";
import { CategoryForm } from "../category-form";

export const metadata: Metadata = { title: "Nova categoria" };

export default function NewCategoryPage() {
  return (
    <div className="max-w-3xl space-y-6">
      <div className="space-y-1">
        <Link href="/admin/categorias" className="inline-flex items-center gap-2 text-sm text-muted hover:text-cream">
          <Icon name="arrow-left" className="size-4" /> Categorias
        </Link>
        <h1 className="font-serif text-3xl text-cream">Nova categoria</h1>
      </div>
      <CategoryForm values={{ name: "", slug: "", description: "", cover_alt: "", brief_theme: "", brief_context: "", published: false, sort_order: 0 }} />
    </div>
  );
}
