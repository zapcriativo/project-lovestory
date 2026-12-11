import type { Metadata } from "next";
import Link from "next/link";
import { getAdminCategories } from "@/lib/data";
import { buttonStyles } from "@/components/ui";
import { CategoryList } from "./category-list";

export const metadata: Metadata = { title: "Categorias" };
// As server actions da tela (gerar capas com IA) rodam nesta rota: cada chamada gera uma capa, mas a Venice pode demorar.
export const maxDuration = 300;

export default async function AdminCategoriesPage() {
  const categories = await getAdminCategories();
  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <h1 className="font-serif text-3xl text-cream">Categorias</h1>
          <p className="text-sm text-muted">Temas que agrupam histórias. Uma história pode ter várias. Não mudam o acesso (grátis/Premium).</p>
        </div>
        <Link href="/admin/categorias/nova" className={buttonStyles.primary}>
          Nova categoria
        </Link>
      </div>
      <CategoryList
        items={categories.map((c) => ({
          id: c.id,
          name: c.name,
          slug: c.slug,
          published: c.published,
          sortOrder: c.sort_order,
          publishedStories: c.published_stories ?? 0,
        }))}
      />
    </div>
  );
}
