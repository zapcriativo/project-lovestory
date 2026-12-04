import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Every page here depends on the signed-in reader (age gate, free slots,
  // subscription), so we stay on the request-time model instead of Cache Components.
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  images: {
    // Capas e fotos de personagem vêm da rota do próprio app (/media/...), que lê do bucket S3 privado.
    // Só esse caminho pode ser otimizado, sem query string.
    localPatterns: [{ pathname: "/media/**", search: "" }],
  },
  experimental: {
    serverActions: { bodySizeLimit: "20mb" },
  },
};

export default nextConfig;
