import { SAO_PAULO_TZ } from "@/lib/constants";

export function formatReleaseDate(iso: string): string {
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: SAO_PAULO_TZ,
    weekday: "short",
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

export function formatDate(iso: string): string {
  return new Intl.DateTimeFormat("pt-BR", { timeZone: SAO_PAULO_TZ, day: "2-digit", month: "long", year: "numeric" }).format(
    new Date(iso),
  );
}

/** "Em breve" para até 7 dias, data curta depois disso. */
export function releaseLabel(iso: string | null, now = new Date()): string {
  if (!iso) return "Em breve";
  const diff = new Date(iso).getTime() - now.getTime();
  if (diff <= 0) return "Disponível";
  if (diff < 7 * 24 * 3600_000) return `Sai ${formatReleaseDate(iso)}`;
  return `Em breve · ${new Intl.DateTimeFormat("pt-BR", { timeZone: SAO_PAULO_TZ, day: "2-digit", month: "short" }).format(new Date(iso))}`;
}

/**
 * Estado de lançamento SEM texto pronto, para a tela escrever no idioma da pessoa (releaseLabel é a versão pt-BR):
 *  - "soon": sem data ("Em breve"); "available": já saiu ("Disponível");
 *  - "this_week": sai em até 7 dias (`at` = data e hora curtas em pt-BR de São Paulo; formate de novo no idioma se precisar);
 *  - "later": mais de 7 dias (`date` = dia e mês curtos). `iso` volta sempre que há data, para a tela formatar por conta própria.
 */
export type ReleaseStatus =
  | { kind: "soon"; iso: null }
  | { kind: "available"; iso: string }
  | { kind: "this_week"; iso: string; at: string }
  | { kind: "later"; iso: string; date: string };

export function releaseStatus(iso: string | null, now = new Date()): ReleaseStatus {
  if (!iso) return { kind: "soon", iso: null };
  const diff = new Date(iso).getTime() - now.getTime();
  if (diff <= 0) return { kind: "available", iso };
  if (diff < 7 * 24 * 3600_000) return { kind: "this_week", iso, at: formatReleaseDate(iso) };
  return { kind: "later", iso, date: new Intl.DateTimeFormat("pt-BR", { timeZone: SAO_PAULO_TZ, day: "2-digit", month: "short" }).format(new Date(iso)) };
}

/** Duração de áudio: "4:05", "1:02:30". */
export function formatDuration(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

export function priceLabel(cents: number): string {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
}

// --- Países (origem das personagens) -------------------------------------------------

/** Códigos ISO 3166-1 alfa-2 que o admin pode escolher, com o nome em português. */
export const COUNTRIES: Record<string, string> = {
  AR: "Argentina",
  AT: "Áustria",
  AU: "Austrália",
  BE: "Bélgica",
  BR: "Brasil",
  CA: "Canadá",
  CH: "Suíça",
  CL: "Chile",
  CN: "China",
  CO: "Colômbia",
  CU: "Cuba",
  DE: "Alemanha",
  DK: "Dinamarca",
  EG: "Egito",
  ES: "Espanha",
  FR: "França",
  GB: "Reino Unido",
  GR: "Grécia",
  IE: "Irlanda",
  IN: "Índia",
  IT: "Itália",
  JP: "Japão",
  KR: "Coreia do Sul",
  MX: "México",
  NG: "Nigéria",
  NL: "Países Baixos",
  NO: "Noruega",
  PE: "Peru",
  PT: "Portugal",
  RU: "Rússia",
  SE: "Suécia",
  TR: "Turquia",
  US: "Estados Unidos",
  UY: "Uruguai",
  ZA: "África do Sul",
};

export function isCountryCode(code: string | null | undefined): code is string {
  return typeof code === "string" && /^[A-Z]{2}$/.test(code);
}

/** Nome do país em português; códigos fora da lista voltam como vieram (em maiúsculas). */
export function countryLabel(code: string | null | undefined): string {
  if (!isCountryCode(code)) return "";
  return COUNTRIES[code] ?? code;
}

/** Bandeira em emoji a partir do ISO-2 (letras viram "regional indicators"). Vazio se o código for inválido. */
export function countryFlag(code: string | null | undefined): string {
  if (!isCountryCode(code)) return "";
  return String.fromCodePoint(...[...code].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65));
}

/** Lista ordenada por nome, para selects: [{ code: "BR", label: "Brasil", flag: "🇧🇷" }, ...]. */
export function countryOptions() {
  return Object.entries(COUNTRIES)
    .map(([code, label]) => ({ code, label, flag: countryFlag(code) }))
    .sort((a, b) => a.label.localeCompare(b.label, "pt-BR"));
}
