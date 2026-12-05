import type { Metadata } from "next";
import Link from "next/link";
import { listUsersForAdmin } from "@/lib/actions/admin-users";
import { buttonStyles, FormMessage, inputStyles } from "@/components/ui";
import { UserRows } from "./user-rows";

export const metadata: Metadata = { title: "Usuárias" };

function href(q: string, page: number) {
  const p = new URLSearchParams();
  if (q) p.set("q", q);
  if (page > 1) p.set("page", String(page));
  const s = p.toString();
  return s ? `/admin/usuarias?${s}` : "/admin/usuarias";
}

export default async function AdminUsersPage({ searchParams }: PageProps<"/admin/usuarias">) {
  const sp = await searchParams;
  const q = (typeof sp.q === "string" ? sp.q : "").trim().slice(0, 120);
  const rawPage = Number(typeof sp.page === "string" ? sp.page : 1);
  const page = Number.isInteger(rawPage) && rawPage >= 1 ? rawPage : 1;
  const res = await listUsersForAdmin({ q: q || undefined, page });

  return (
    <div className="max-w-5xl space-y-6">
      <h1 className="font-serif text-3xl text-cream">Usuárias</h1>

      <form action="/admin/usuarias" method="get" role="search" className="flex flex-wrap gap-2">
        <label className="min-w-0 flex-1 basis-64">
          <span className="sr-only">Buscar por nome ou e-mail</span>
          <input type="search" name="q" defaultValue={q} placeholder="Buscar por nome ou e-mail" maxLength={120} className={inputStyles} />
        </label>
        <button type="submit" className={buttonStyles.primary}>
          Buscar
        </button>
        {q && (
          <Link href="/admin/usuarias" className={buttonStyles.ghost}>
            Limpar
          </Link>
        )}
      </form>

      {!res.ok ? (
        <FormMessage error={res.error} />
      ) : res.users.length === 0 ? (
        <p className="rounded-xl border border-line/60 bg-plum/60 px-4 py-8 text-center text-muted">Nenhuma conta encontrada.</p>
      ) : (
        <>
          <p className="text-sm text-muted" aria-live="polite">
            {res.total} {res.total === 1 ? "conta" : "contas"}
          </p>
          <UserRows users={res.users} />
          {(() => {
            const pages = Math.max(1, Math.ceil(res.total / res.pageSize));
            return (
              <nav aria-label="Paginação" className="flex items-center justify-between gap-3">
                {res.page > 1 ? (
                  <Link href={href(q, res.page - 1)} className={buttonStyles.outline}>
                    Anterior
                  </Link>
                ) : (
                  <span />
                )}
                <span className="text-sm text-muted">
                  Página {res.page} de {pages}
                </span>
                {res.page < pages ? (
                  <Link href={href(q, res.page + 1)} className={buttonStyles.outline}>
                    Próxima
                  </Link>
                ) : (
                  <span />
                )}
              </nav>
            );
          })()}
        </>
      )}
    </div>
  );
}
