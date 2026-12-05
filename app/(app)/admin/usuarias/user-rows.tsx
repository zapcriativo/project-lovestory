"use client";

import { useState, useTransition } from "react";
import { setPremiumGrant, type AdminUserRow } from "@/lib/actions/admin-users";
import { Badge } from "@/components/ui";

const dateFmt = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeZone: "America/Sao_Paulo" });

function PlanBadge({ user, granted }: { user: AdminUserRow; granted: boolean }) {
  if (user.hasSubscription) return <Badge tone="rose">Assinante</Badge>;
  if (granted) return <Badge tone="amber">Premium concedido</Badge>;
  return <Badge>Grátis</Badge>;
}

function GrantToggle({ user }: { user: AdminUserRow }) {
  const [granted, setGranted] = useState(user.premiumGranted);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const id = `grant-${user.id}`;

  function onChange(next: boolean) {
    const previous = granted;
    setGranted(next);
    setError(null);
    start(async () => {
      try {
        const res = await setPremiumGrant(user.id, next);
        if (!res.ok) {
          setGranted(previous);
          setError(res.error);
        }
      } catch {
        setGranted(previous);
        setError("Não foi possível salvar.");
      }
    });
  }

  return (
    <div className="space-y-1">
      <label htmlFor={id} className="inline-flex cursor-pointer items-center gap-2 text-sm text-cream">
        <input
          id={id}
          type="checkbox"
          checked={granted}
          disabled={pending}
          onChange={(e) => onChange(e.target.checked)}
          className="size-5 accent-rose focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose disabled:opacity-60"
        />
        Tornar Premium
        {pending && <span className="text-xs text-muted">Salvando…</span>}
      </label>
      {user.hasSubscription && <p className="text-xs text-muted">A assinatura paga continua.</p>}
      {error && (
        <p role="alert" className="text-xs text-rose">
          {error}
        </p>
      )}
    </div>
  );
}

export function UserRows({ users }: { users: AdminUserRow[] }) {
  return (
    <ul className="divide-y divide-line/50 rounded-xl border border-line/60 bg-plum/60">
      {users.map((u) => (
        <li key={u.id} className="grid gap-3 px-4 py-3 md:grid-cols-[1fr_auto_auto] md:items-center md:gap-6">
          <div className="min-w-0 space-y-0.5">
            <p className="flex flex-wrap items-center gap-2">
              <span className={u.displayName ? "font-medium text-cream" : "text-muted"}>{u.displayName ?? "Sem nome"}</span>
              {u.role === "admin" && <Badge tone="amber">Admin</Badge>}
            </p>
            <p className="truncate text-sm text-muted">{u.email}</p>
            <p className="text-xs text-muted">Cadastro em {dateFmt.format(new Date(u.createdAt))}</p>
          </div>
          <div>
            <PlanBadge user={u} granted={u.premiumGranted} />
          </div>
          <GrantToggle user={u} />
        </li>
      ))}
    </ul>
  );
}
