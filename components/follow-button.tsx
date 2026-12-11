"use client";

import { useState, useTransition } from "react";
import { followStory, unfollowStory } from "@/lib/actions/library";
import { buttonStyles, cx, Icon } from "@/components/ui";
import { redirectIfSessionExpired } from "@/components/session-expired";
import { useAuthDialog } from "@/components/auth-dialogs";
import { useT } from "@/lib/i18n/client";

export function FollowButton({
  storyId,
  following,
  variant = "icon",
}: {
  storyId: string;
  following: boolean;
  variant?: "icon" | "full";
}) {
  const t = useT();
  const { openLogin, signedIn } = useAuthDialog();
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const toggle = () => {
    // Visitante: salvar é pessoal, então abre o pop-up de login (e volta para esta página).
    if (!signedIn) return openLogin();
    start(async () => {
      setError(null);
      if (following) {
        const removed = await unfollowStory(storyId);
        if (redirectIfSessionExpired(removed)) return;
        if (!removed.ok && removed.error === "not_signed_in") return openLogin();
        if (!removed.ok) setError(t("follow.removeError"));
        return;
      }
      const result = await followStory(storyId);
      if (redirectIfSessionExpired(result)) return;
      if (!result.ok && result.error === "not_signed_in") return openLogin();
      if (!result.ok) setError(t("follow.saveError"));
    });
  };

  const label = following ? t("follow.remove") : t("follow.save");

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
          {following ? t("follow.inLibrary") : t("follow.save")}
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
