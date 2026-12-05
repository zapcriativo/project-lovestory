import { ImageResponse } from "next/og";

/** Ícone do app (coração diabinho (chifres e rabinho)) desenhado em tempo de build. */
export function brandIcon(size: number, { maskable = false } = {}) {
  const inner = maskable ? size * 0.55 : size * 0.68;
  return new ImageResponse(
    (
      <div
        style={{
          width: "100%",
          height: "100%",
          display: "flex",
          alignItems: "center",
          justifyContent: "center",
          background: "radial-gradient(circle at 70% 25%, #5b1f3a 0%, #24141e 55%, #1a0f16 100%)",
          borderRadius: maskable ? 0 : size * 0.22,
        }}
      >
        <svg width={inner} height={inner} viewBox="0 0 32 32" fill="none" stroke="#f2a0b8" strokeWidth="2.2" strokeLinecap="round">
          <path transform="translate(2.4 4.2) scale(1.13)" d="M12 20s-8-5-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 9c0 6-8 11-8 11Z" />
          <path d="M6.5 12C4.8 9.5 5 6.4 6.6 4.2c.3 2.6 1.9 4.5 4.5 5.4M25.5 12c1.7-2.5 1.5-5.6-.1-7.8-.3 2.6-1.9 4.5-4.5 5.4" strokeLinejoin="round" />
          <path d="M18.8 26c3.4 1.6 6.9.3 7.7-3" />
          <path d="M26.4 19.3l2.5 4.1-4.9.3Z" fill="#f2a0b8" strokeWidth="1" strokeLinejoin="round" />
        </svg>
      </div>
    ),
    { width: size, height: size },
  );
}
