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

export function priceLabel(cents: number): string {
  return new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" }).format(cents / 100);
}
