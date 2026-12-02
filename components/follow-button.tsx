"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { followStory, unfollowStory } from "@/lib/actions/library";
import { buttonStyles, cx, Icon } from "@/components/ui";

export function FollowButton({
  storyId,
  following,
  usesSlot,
  variant = "icon",
}: {
  storyId: string;
  following: boolean;
  /** Seguir agora ocupa uma vaga grátis? (para o texto de ajuda) */
  usesSlot: boolean;
  variant?: "icon" | "full";
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const toggle = () =>
    start(async () => {
      setError(null);
      if (following) {
        await unfollowStory(storyId);
        return;
      }
      const result = await followStory(storyId);
      if (!result.ok) {
        setError(result.error === "free_slots_full" ? "full" : "Não foi possível salvar agora.");
      }
    });

  const label = following ? "Remover da biblioteca" : usesSlot ? "Acompanhar (usa 1 vaga grátis)" : "Salvar na biblioteca";

  return (
    <div className="relative">
      {variant === "icon" ? (
        <button
          type="button"
          onClick={toggle}
          disabled={pending}
          aria-pressed={following}
          aria-label={label}
          title={label}
          className={cx(buttonStyles.icon, following && "bg-rose/15")}
        >
          <Icon name={following ? "bookmark-filled" : "bookmark"} className={cx("size-5", following && "text-rose")} />
        </button>
      ) : (
        <button type="button" onClick={toggle} disabled={pending} aria-pressed={following} className={buttonStyles.outline}>
          <Icon name={following ? "check" : "bookmark"} />
          {following ? "Na biblioteca" : usesSlot ? "Acompanhar esta novelinha" : "Salvar na biblioteca"}
        </button>
      )}
      {error && (
        <div role="alert" className="absolute left-0 top-full z-10 mt-2 w-72 rounded-xl border border-rose/40 bg-plum p-4 text-sm shadow-xl">
          {error === "full" ? (
            <>
              <p className="text-cream">Suas 2 vagas grátis estão ocupadas.</p>
              <p className="mt-1 text-muted">
                Uma vaga é liberada quando sai o último capítulo de uma novelinha que você acompanha. Ou assine o Premium e leia tudo.
              </p>
              <Link href="/assinatura" className="mt-3 inline-block font-semibold text-rose hover:underline">
                Conhecer o Premium
              </Link>
            </>
          ) : (
            <p className="text-cream">{error}</p>
          )}
        </div>
      )}
    </div>
  );
}
