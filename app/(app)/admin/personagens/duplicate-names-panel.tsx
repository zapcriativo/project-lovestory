"use client";

import { useState, useTransition } from "react";
import Link from "next/link";
import { listDuplicateCharacterNames } from "@/lib/actions/admin-character-names";
import type { DuplicateFirstName } from "@/lib/ai/names";
import { Badge, buttonStyles, cx, inputStyles } from "@/components/ui";

type State = { kind: "idle" } | { kind: "loading" } | { kind: "error" } | { kind: "ready"; groups: DuplicateFirstName[] };

function norm(s: string) {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
}

/** Painel recolhível "Nomes repetidos" (admin): só chama a action ao abrir pela primeira vez. */
export function DuplicateNamesPanel() {
  const [open, setOpen] = useState(false);
  const [state, setState] = useState<State>({ kind: "idle" });
  const [filter, setFilter] = useState("");
  const [, startTransition] = useTransition();

  function load() {
    setState({ kind: "loading" });
    startTransition(async () => {
      try {
        setState({ kind: "ready", groups: await listDuplicateCharacterNames() });
      } catch {
        setState({ kind: "error" });
      }
    });
  }

  function toggle() {
    const next = !open;
    setOpen(next);
    if (next && (state.kind === "idle" || state.kind === "error")) load();
  }

  const groups = state.kind === "ready" ? state.groups : [];
  const total = groups.reduce((n, g) => n + g.characters.length, 0);
  const q = norm(filter.trim());
  const visible = q
    ? groups
        .map((g) => ({ ...g, characters: g.characters.filter((c) => norm(c.name).includes(q)) }))
        .filter((g) => g.characters.length > 0 || norm(g.firstName).includes(q))
    : groups;

  return (
    <section className="rounded-xl border border-line bg-plum/60">
      <h2>
        <button
          type="button"
          onClick={toggle}
          aria-expanded={open}
          aria-controls="duplicate-names-body"
          className="flex w-full items-center justify-between gap-3 px-4 py-3 text-left"
        >
          <span className="font-serif text-xl text-cream">Nomes repetidos</span>
          <span className="flex items-center gap-2 text-sm text-muted">
            {state.kind === "ready" && (groups.length === 0 ? "Nenhum nome repetido" : `${groups.length} primeiros nomes repetidos, ${total} personagens`)}
            <span aria-hidden className={cx("transition", open && "rotate-180")}>
              ▾
            </span>
          </span>
        </button>
      </h2>
      {open && (
        <div id="duplicate-names-body" className="space-y-3 border-t border-line px-4 py-4">
          {state.kind === "loading" && (
            <p role="status" className="text-sm text-muted">
              Carregando…
            </p>
          )}
          {state.kind === "error" && (
            <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-red-300">
              Não foi possível carregar os nomes repetidos.
              <button type="button" onClick={load} className={cx(buttonStyles.outline, "px-3 py-1.5 text-sm")}>
                Tentar de novo
              </button>
            </div>
          )}
          {state.kind === "ready" && groups.length === 0 && <p className="text-sm text-muted">Nenhum nome repetido.</p>}
          {state.kind === "ready" && groups.length > 0 && (
            <>
              <div>
                <label htmlFor="duplicate-names-filter" className="sr-only">
                  Filtrar por nome
                </label>
                <input
                  id="duplicate-names-filter"
                  type="search"
                  value={filter}
                  onChange={(e) => setFilter(e.target.value)}
                  placeholder="Filtrar por nome"
                  className={cx(inputStyles, "sm:max-w-xs")}
                />
              </div>
              {visible.length === 0 ? (
                <p className="text-sm text-muted">Nenhum resultado para esse filtro.</p>
              ) : (
                <ul className="space-y-3">
                  {visible.map((g) => (
                    <li key={g.firstName} className="rounded-lg border border-line bg-night/40 p-3">
                      <h3 className="mb-2 text-cream">
                        <span className="font-semibold">{g.firstName}</span> <span className="text-sm text-muted">({g.count} personagens)</span>
                      </h3>
                      <ul className="divide-y divide-line">
                        {g.characters.map((c) => (
                          <li key={c.id} className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2">
                            <span className="min-w-0 break-words text-cream">{c.name}</span>
                            <span className="flex flex-wrap items-center gap-3 text-sm text-muted">
                              {c.status === "draft" ? <Badge>Rascunho</Badge> : <span>Publicada</span>}
                              <span>{c.stories === 1 ? "1 história" : `${c.stories} histórias`}</span>
                              <Link href={`/admin/personagens/${c.id}`} aria-label={`Editar ${c.name}`} className={cx(buttonStyles.outline, "px-3 py-1.5 text-sm")}>
                                Editar
                              </Link>
                            </span>
                          </li>
                        ))}
                      </ul>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>
      )}
    </section>
  );
}
