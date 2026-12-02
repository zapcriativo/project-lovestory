import { ImageResponse } from "next/og";

/** Ícone do app (coração com "asas" de página) desenhado em tempo de build. */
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
          <path d="M16 27s-10-6.2-10-13.3A5.7 5.7 0 0 1 16 10a5.7 5.7 0 0 1 10 3.7C26 20.8 16 27 16 27Z" />
          <path d="M6 9c3-1 6 0 8 2M26 9c-3-1-6 0-8 2" />
        </svg>
      </div>
    ),
    { width: size, height: size },
  );
}
