"use client";

import { useState, useTransition } from "react";
import { followStory, unfollowStory } from "@/lib/actions/library";
import { buttonStyles, cx, Icon } from "@/components/ui";
import { redirectIfSessionExpired } from "@/components/session-expired";

export function FollowButton({
  storyId,
  following,
  variant = "icon",
}: {
  storyId: string;
  following: boolean;
  variant?: "icon" | "full";
}) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const toggle = () =>
    start(async () => {
      setError(null);
      if (following) {
        const removed = await unfollowStory(storyId);
        if (redirectIfSessionExpired(removed)) return;
        if (!removed.ok) setError(removed.error === "not_signed_in" ? "Entre na sua conta para continuar." : "Não foi possível remover agora.");
        return;
      }
      const result = await followStory(storyId);
      if (redirectIfSessionExpired(result)) return;
      if (!result.ok) {
        setError(result.error === "not_signed_in" ? "Entre na sua conta para salvar." : "Não foi possível salvar agora.");
      }
    });

  const label = following ? "Remover da biblioteca" : "Salvar na biblioteca";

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
          {following ? "Na biblioteca" : "Salvar na biblioteca"}
        </button>
      )}
      {error && (
        <div role="alert" className="absolute left-0 top-full z-10 mt-2 w-72 rounded-xl border border-rose/40 bg-plum p-4 text-sm shadow-xl">
          <p className="text-cream">{error}</p>
        </div>
      )}
    </div>
  );
}
