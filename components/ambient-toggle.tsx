"use client";

import { useEffect, useRef, useState } from "react";
import { cx, Icon } from "@/components/ui";

const VOLUME = 0.35;

/** Som ambiente em loop, baixo, ligado pela leitora (navegadores bloqueiam autoplay). */
export function AmbientToggle({ src }: { src: string }) {
  const ref = useRef<HTMLAudioElement>(null);
  const [on, setOn] = useState(false);

  useEffect(() => {
    if (ref.current) ref.current.volume = VOLUME;
  }, []);

  const toggle = () => {
    const audio = ref.current;
    if (!audio) return;
    if (on) {
      audio.pause();
      setOn(false);
    } else {
      audio.volume = VOLUME;
      audio.play().then(() => setOn(true)).catch(() => setOn(false));
    }
  };

  return (
    <>
      <audio ref={ref} src={src} loop preload="none" data-ambient />
      <button
        type="button"
        onClick={toggle}
        aria-pressed={on}
        className={cx(
          "inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm transition",
          on ? "border-rose bg-rose/15 text-rose" : "border-line text-muted hover:border-rose/60 hover:text-cream",
        )}
      >
        <Icon name="headphones" className="size-4" />
        {on ? "Som ambiente ligado" : "Ligar som ambiente"}
      </button>
    </>
  );
}
