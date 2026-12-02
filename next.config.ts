import type { NextConfig } from "next";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://127.0.0.1:54321";
const supabaseHost = new URL(supabaseUrl);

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
    // O Supabase local roda em 127.0.0.1; o Next 16 bloqueia otimizar imagens de IP local.
    // Só liberamos quando o Supabase é local (em produção é *.supabase.co).
    dangerouslyAllowLocalIP: ["127.0.0.1", "localhost"].includes(supabaseHost.hostname),
    remotePatterns: [
      {
        protocol: supabaseHost.protocol.replace(":", "") as "http" | "https",
        hostname: supabaseHost.hostname,
        port: supabaseHost.port,
        pathname: "/storage/v1/object/**",
      },
    ],
  },
  experimental: {
    serverActions: { bodySizeLimit: "20mb" },
  },
};

export default nextConfig;
