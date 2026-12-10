"use client";
/* eslint-disable @next/next/no-img-element -- URLs assinadas e temporárias; não passam pelo otimizador. */

import { useEffect, useState } from "react";
import { cx } from "@/components/ui";

/** Uma camada da pilha: nasce transparente e sobe para opaca (fade cruzado); o zoom reinicia a cada entrada em cena. */
export function Layer({ src, active, alt }: { src: string; active: boolean; alt: string }) {
  const [on, setOn] = useState(false);
  const [zoomKey, setZoomKey] = useState(0);
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      setOn(active);
      if (active) setZoomKey((k) => k + 1);
    });
    return () => cancelAnimationFrame(frame);
  }, [active]);
  return (
    <div
      aria-hidden={!active}
      className={cx("absolute inset-0 transition-opacity duration-[900ms] ease-in-out motion-reduce:duration-150", on ? "opacity-100" : "opacity-0")}
    >
      <img key={zoomKey} src={src} alt={active ? alt : ""} draggable={false} className={cx("size-full object-cover", zoomKey > 0 && "listen-zoom")} />
    </div>
  );
}
