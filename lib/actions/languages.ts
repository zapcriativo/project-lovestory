"use server";

import { cookies } from "next/headers";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { asc, eq, sql } from "drizzle-orm";
import { LANG_COOKIE } from "@/lib/constants";
import { getSessionUserId } from "@/lib/auth-session";
import { getLanguages, requireAdmin, type LanguageRow } from "@/lib/data";
import { pgErrorCode, withViewer } from "@/lib/db/client";
import { languages, profiles } from "@/lib/db/schema";

// Idiomas do site.
//  - `setLanguage` é da leitora (e do visitante): grava o cookie `entrelinhas_lang` e, com sessão, `profiles.locale`.
//    Os erros voltam como CÓDIGOS (a interface da leitora os traduz).
//  - As demais (Configurações do admin) só admin, escritas como a admin logada (`withViewer`): o RLS de `languages` só
//    deixa passar admin. O admin continua em português, então as mensagens são texto. pt-BR (o padrão) não sai: a trava
//    também está no banco (trigger guard_language).

export type SetLanguageError = "invalid_language" | "language_disabled" | "unknown";
export type SetLanguageResult = { ok: boolean; error?: SetLanguageError };
export type AdminResult<T = object> = ({ ok: true } & T) | { ok: false; error: string };

const CODE_RE = /^[a-z]{2,3}(-[A-Za-z0-9]{2,8}){0,3}$/;
const ONE_YEAR = 60 * 60 * 24 * 365;

/**
 * Escolhe o idioma do site. Valida contra `languages.enabled`, grava o cookie `entrelinhas_lang` (legível no navegador,
 * 1 ano), grava `profiles.locale` se há sessão e revalida o layout. Erros: "invalid_language" (código malformado ou
 * inexistente), "language_disabled" (existe, mas está desativado), "unknown" (falha ao consultar o banco).
 */
export async function setLanguage(code: string): Promise<SetLanguageResult> {
  const parsed = z.string().trim().min(2).max(32).regex(CODE_RE).safeParse(code);
  if (!parsed.success) return { ok: false, error: "invalid_language" };

  let found: LanguageRow | undefined;
  try {
    // Código sem diferenciar maiúsculas ("pt-br" vale "pt-BR"); o que vai para o cookie e o perfil é o do banco.
    found = (await getLanguages()).find((l) => l.code.toLowerCase() === parsed.data.toLowerCase());
  } catch {
    return { ok: false, error: "unknown" };
  }
  if (!found) return { ok: false, error: "invalid_language" };
  if (!found.enabled) return { ok: false, error: "language_disabled" };

  (await cookies()).set(LANG_COOKIE, found.code, {
    httpOnly: false,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: ONE_YEAR,
  });

  const userId = await getSessionUserId();
  if (userId) {
    try {
      await withViewer(userId, (tx) => tx.update(profiles).set({ locale: found.code }).where(eq(profiles.id, userId)));
    } catch (e) {
      // A escolha já vale por cookie; só não ficou gravada no perfil (a próxima troca tenta de novo).
      console.error("[languages] não foi possível gravar profiles.locale:", e instanceof Error ? e.message : e);
    }
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

// --- Admin ------------------------------------------------------------------------------

/** BCP-47 em forma canônica: idioma minúsculo, região (2 letras) MAIÚSCULA, escrita (4 letras) Capitalizada. */
function normalizeLanguageCode(raw: string): string {
  return raw
    .trim()
    .split("-")
    .map((part, i) => (i === 0 ? part.toLowerCase() : part.length === 2 ? part.toUpperCase() : part.length === 4 ? part[0].toUpperCase() + part.slice(1).toLowerCase() : part))
    .join("-");
}

const fields = {
  name: z.string().trim().min(1, "Nome obrigatório.").max(60, "Nome com no máximo 60 caracteres."),
  native_name: z.string().trim().min(1, "Nome no próprio idioma obrigatório.").max(60, "Nome no próprio idioma com no máximo 60 caracteres."),
  tts_language: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9-]{2,16}$/, "Código de voz com 2 a 16 letras, números ou hífen (ex.: pt-BR, en, es-ES)."),
  sort_order: z.coerce.number().int().min(-1000).max(100000).optional(),
};

const createSchema = z.object({
  code: z
    .string()
    .trim()
    .transform(normalizeLanguageCode)
    .pipe(z.string().max(35).regex(CODE_RE, "Código de idioma inválido. Use o formato BCP-47, ex.: it, fr-CA, zh-Hans.")),
  ...fields,
});
const updateSchema = z.object({ code: z.string().trim().regex(CODE_RE, "Código de idioma inválido."), ...fields });

const first = (e: z.ZodError) => e.issues[0]?.message ?? "Confira os campos.";

/** Todos os idiomas, inclusive desativados, por ordem (tela de Configurações). Só admin. */
export async function listLanguagesAdmin(): Promise<LanguageRow[]> {
  const admin = await requireAdmin();
  return withViewer(admin.id, (tx) => tx.select().from(languages).orderBy(asc(languages.sort_order), asc(languages.code)));
}

/**
 * Cadastra um idioma (nasce ATIVO, no fim da lista). Campos do formulário: code (BCP-47; vira a forma canônica, ex.
 * "FR-ca" -> "fr-CA"), name (em português), native_name (no próprio idioma), tts_language (código enviado ao TTS) e,
 * opcional, sort_order. Erros: "Já existe um idioma com esse código.". O conteúdo já funciona nele na hora (traduções);
 * a interface só tem dicionário para pt-BR, en, es e fr (os outros mostram os menus em inglês).
 */
export async function createLanguage(formData: FormData): Promise<AdminResult<{ code: string }>> {
  const admin = await requireAdmin();
  const parsed = createSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: first(parsed.error) };
  const { code, sort_order, ...rest } = parsed.data;
  try {
    await withViewer(admin.id, async (tx) => {
      const order =
        sort_order ?? Number((await tx.execute<{ n: number }>(sql`select coalesce(max(sort_order), 0) + 10 as n from public.languages`)).rows[0]?.n ?? 10);
      await tx.insert(languages).values({ code, ...rest, sort_order: order, enabled: true, is_default: false });
    });
  } catch (e) {
    return { ok: false, error: pgErrorCode(e) === "23505" ? "Já existe um idioma com esse código." : "Não foi possível salvar." };
  }
  revalidatePath("/", "layout");
  return { ok: true, code };
}

/** Ativa/desativa um idioma. O padrão (pt-BR) não pode ser desativado. Desativado, some do seletor e das vitrines. */
export async function setLanguageEnabled(code: string, enabled: boolean): Promise<AdminResult> {
  const admin = await requireAdmin();
  const parsed = z.object({ code: z.string().regex(CODE_RE), enabled: z.boolean() }).safeParse({ code, enabled });
  if (!parsed.success) return { ok: false, error: "Idioma inválido." };
  try {
    const updated = await withViewer(admin.id, async (tx) => {
      const [row] = await tx.select({ is_default: languages.is_default }).from(languages).where(eq(languages.code, parsed.data.code)).limit(1);
      if (!row) return null;
      if (row.is_default && !parsed.data.enabled) return "locked" as const;
      return tx.update(languages).set({ enabled: parsed.data.enabled }).where(eq(languages.code, parsed.data.code)).returning({ code: languages.code });
    });
    if (updated === null) return { ok: false, error: "Idioma não encontrado." };
    if (updated === "locked") return { ok: false, error: "O idioma padrão (pt-BR) não pode ser desativado." };
  } catch (e) {
    return { ok: false, error: pgErrorCode(e) === "23514" ? "O idioma padrão (pt-BR) não pode ser desativado." : "Não foi possível salvar." };
  }
  revalidatePath("/", "layout");
  return { ok: true };
}

/**
 * Edita nome, nome nativo, código de TTS e (opcional) ordem de um idioma. Campos: code (identifica; não muda), name,
 * native_name, tts_language, sort_order. Ativar/desativar é `setLanguageEnabled`.
 */
export async function updateLanguage(formData: FormData): Promise<AdminResult> {
  const admin = await requireAdmin();
  const parsed = updateSchema.safeParse(Object.fromEntries(formData));
  if (!parsed.success) return { ok: false, error: first(parsed.error) };
  const { code, sort_order, ...rest } = parsed.data;
  try {
    const updated = await withViewer(admin.id, (tx) =>
      tx
        .update(languages)
        .set({ ...rest, ...(sort_order !== undefined ? { sort_order } : {}) })
        .where(eq(languages.code, code))
        .returning({ code: languages.code }),
    );
    if (!updated.length) return { ok: false, error: "Idioma não encontrado." };
  } catch {
    return { ok: false, error: "Não foi possível salvar." };
  }
  revalidatePath("/", "layout");
  return { ok: true };
}
