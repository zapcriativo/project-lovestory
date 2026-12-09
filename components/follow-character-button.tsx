"use client";

import Link from "next/link";
import { useState, useTransition } from "react";
import { toggleFollowCharacter } from "@/lib/actions/characters";
import { buttonStyles, cx, Icon } from "@/components/ui";
import { redirectIfSessionExpired } from "@/components/session-expired";
import { useT } from "@/lib/i18n/client";

/** Seguir personagem. Atualiza na hora e desfaz se o servidor recusar. */
export function FollowCharacterButton({ characterId, name, following: initial }: { characterId: string; name: string; following: boolean }) {
  const t = useT();
  const [following, setFollowing] = useState(initial);
  const [error, setError] = useState<"not_signed_in" | "generic" | null>(null);
  const [pending, start] = useTransition();

  const toggle = () => {
    const previous = following;
    setError(null);
    setFollowing(!previous);
    start(async () => {
      try {
        const result = await toggleFollowCharacter(characterId);
        if (redirectIfSessionExpired(result)) return;
        if (result.error) {
          setFollowing(previous);
          setError(result.error === "not_signed_in" ? "not_signed_in" : "generic");
          return;
        }
        setFollowing(result.following);
      } catch {
        setFollowing(previous);
        setError("generic");
      }
    });
  };

  return (
    <div className="space-y-2">
      <button
        type="button"
        onClick={toggle}
        disabled={pending}
        aria-pressed={following}
        aria-label={following ? t("followCharacter.unfollowAria", { name }) : t("followCharacter.followAria", { name })}
        className={cx(following ? buttonStyles.outline : buttonStyles.primary, "min-h-11")}
      >
        <Icon name={following ? "heart-filled" : "heart"} className={cx("size-5", following && "text-rose")} />
        {following ? t("followCharacter.following") : t("followCharacter.follow")}
      </button>
      <p className="max-w-xs text-xs text-muted">{t("followCharacter.note", { name })}</p>
      {error === "not_signed_in" && (
        <p role="alert" className="text-sm text-rose">
          {t("followCharacter.signInToFollow")}{" "}
          <Link href="/entrar" className="underline">
            {t("common.signIn")}
          </Link>
        </p>
      )}
      {error === "generic" && (
        <p role="alert" className="text-sm text-rose">
          {t("followCharacter.saveError")}
        </p>
      )}
    </div>
  );
}
