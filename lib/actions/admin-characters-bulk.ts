"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { and, asc, eq, inArray } from "drizzle-orm";
import { requireAdmin } from "@/lib/data";
import { withViewer } from "@/lib/db/client";
import { character_members, characters } from "@/lib/db/schema";
import { buildPortraitPrompt } from "@/lib/venice/portrait-prompt";
import { veniceEnabled, veniceModels } from "@/lib/venice/client";
import { SceneImageError, generateSceneImage } from "@/lib/ai/scene-image";
import { DEFAULT_IMAGE_FALLBACK_MODEL } from "@/lib/ai/models";
import { imageCostUsd } from "@/lib/ai/estimate";
import { CHARACTER_AVATARS_PER_CALL, characterAvatarCostUsd } from "@/lib/ai/character-avatar";
import { storeCharacterAvatar } from "@/lib/ai/avatar";
import { publicErrorMessage } from "@/lib/safe-error";

// Ações em lote da lista /admin/personagens: gerar avatares que faltam e publicar/despublicar. Só admin; escritas como a
// admin logada (`withViewer`, o RLS de `characters` só deixa passar admin).

const CONFIRM_TOLERANCE_USD = 0.0005;
const round = (n: number) => Math.round(n * 1e6) / 1e6;

// --- Avatares em lote ---------------------------------------------------------------------

const avatarsInputSchema = z.object({
  characterIds: z.array(z.uuid()).max(500).optional(),
  onlyMissing: z.boolean().optional(),
});

type Subject = { name: string; age: number | null; visual: string };
type AvatarRow = { id: string; name: string; kind: "individual" | "couple"; age: number | null; visual: string; avatar_path: string | null; members: Subject[] };

/** Por que esta personagem não dá para gerar (mesmas exigências do avatar individual), ou null se dá. */
function blockedReason(r: AvatarRow): string | null {
  if (r.kind === "couple") {
    return r.members.length < 2 || r.members.some((m) => !m.visual.trim()) ? "Cadastre os 2 membros do casal, cada um com a aparência (visual)." : null;
  }
  return r.visual.trim() ? null : "Preencha a aparência (visual) antes de gerar a foto.";
}

/** Personagens (na ordem do admin; ids inexistentes são ignorados), com os membros dos casais. `onlyMissing` tira as que já têm avatar. */
async function loadAvatarRows(userId: string, ids: string[] | undefined, onlyMissing: boolean): Promise<AvatarRow[]> {
  const rows = await withViewer(userId, async (tx) => {
    const base = await tx
      .select({ id: characters.id, name: characters.name, kind: characters.kind, age: characters.age, visual: characters.visual, avatar_path: characters.avatar_path })
      .from(characters)
      .where(ids ? inArray(characters.id, ids) : undefined)
      .orderBy(asc(characters.sort_order), asc(characters.name));
    const coupleIds = base.filter((c) => c.kind === "couple").map((c) => c.id);
    const links = coupleIds.length
      ? await tx.select({ couple_id: character_members.couple_id, member_id: character_members.member_id }).from(character_members).where(inArray(character_members.couple_id, coupleIds))
      : [];
    const memberRows = links.length
      ? await tx
          .select({ id: characters.id, name: characters.name, age: characters.age, visual: characters.visual })
          .from(characters)
          .where(inArray(characters.id, [...new Set(links.map((l) => l.member_id))]))
      : [];
    const byId = new Map(memberRows.map((m) => [m.id, m]));
    return base.map((c): AvatarRow => ({
      ...c,
      members: links
        .filter((l) => l.couple_id === c.id)
        .map((l) => byId.get(l.member_id))
        .filter((m): m is NonNullable<typeof m> => !!m)
        .map((m) => ({ name: m.name, age: m.age, visual: m.visual })),
    }));
  });
  return onlyMissing ? rows.filter((r) => !r.avatar_path) : rows;
}

function portraitPromptFor(r: AvatarRow): string {
  return r.kind === "couple"
    ? buildPortraitPrompt({ kind: "couple", name: r.name, members: r.members })
    : buildPortraitPrompt({ kind: "individual", name: r.name, age: r.age, visual: r.visual });
}

export type CharacterAvatarsEstimate = {
  ok: true;
  /** Modelo do avatar (o mesmo do avatar individual: `veniceModels.image()`). */
  model: string;
  /** US$ por avatar (1 imagem 1:1 1K). */
  perImageUsd: number;
  /** Pior caso por avatar se o Seedream borrar/bloquear/falhar e o Qwen entrar (a cobrança que passar disso é só da reserva). */
  worstCasePerImageUsd: number;
  /** `costUsd` é 0 e `blocked` traz o motivo quando a personagem não dá para gerar (sem aparência; casal sem 2 membros com aparência). */
  items: { id: string; name: string; hasAvatar: boolean; costUsd: number; blocked?: string }[];
  /** Quantas vão gerar (itens com custo). */
  count: number;
  /** Soma de `items`: é o `confirmedCostUsd` que `generateCharacterAvatarsBatch` exige para os mesmos ids/`onlyMissing`. */
  totalUsd: number;
  perCallLimit: number;
};

/**
 * Custo dos avatares em lote (sem chamar a Venice). `characterIds` ausente = TODAS as personagens (individuais e casais:
 * o avatar individual já gera casal a partir dos 2 membros); `onlyMissing` (padrão true) tira as que já têm avatar. Só admin.
 * Erros: "Dados inválidos.".
 */
export async function estimateCharacterAvatars(input: { characterIds?: string[]; onlyMissing?: boolean } = {}): Promise<CharacterAvatarsEstimate | { ok: false; error: string }> {
  const viewer = await requireAdmin();
  const parsed = avatarsInputSchema.safeParse(input ?? {});
  if (!parsed.success) return { ok: false, error: "Dados inválidos." };
  const model = veniceModels.image();
  const unit = characterAvatarCostUsd(model);
  const rows = await loadAvatarRows(viewer.id, parsed.data.characterIds ? [...new Set(parsed.data.characterIds)] : undefined, parsed.data.onlyMissing ?? true);
  const items = rows.map((r) => {
    const blocked = blockedReason(r);
    return { id: r.id, name: r.name, hasAvatar: !!r.avatar_path, costUsd: blocked ? 0 : unit, ...(blocked ? { blocked } : {}) };
  });
  const count = items.filter((i) => !i.blocked).length;
  return {
    ok: true,
    model,
    perImageUsd: unit,
    worstCasePerImageUsd: round(unit + imageCostUsd(DEFAULT_IMAGE_FALLBACK_MODEL, 1)),
    items,
    count,
    totalUsd: round(count * unit),
    perCallLimit: CHARACTER_AVATARS_PER_CALL,
  };
}

export type CharacterAvatarResult = { id: string; name: string; ok: boolean; error?: string; avatarPath?: string; costUsd: number };

function extFor(mime: string) {
  return mime === "image/jpeg" ? "jpg" : mime === "image/png" ? "png" : "webp";
}

/**
 * Gera o avatar das personagens com a Venice (Seedream 1:1 1K em gouache, reserva Qwen; uma tentativa por modelo; 1 imagem
 * por personagem, sem escolha), em sequência. Só admin. `characterIds`: de 1 a CHARACTER_AVATARS_PER_CALL (6) por chamada.
 * `onlyMissing` (padrão true) pula as que já têm avatar. EXIGE `confirmedCostUsd` = `totalUsd` de `estimateCharacterAvatars`
 * para os mesmos ids/`onlyMissing` (se mudou, recusa e diz o novo valor). O avatar só é trocado depois do arquivo novo
 * gravado (o antigo some depois: `storeCharacterAvatar`); a falha de uma não derruba as outras; sem aparência cadastrada a
 * personagem volta com `ok: false` e custo 0. Retorna `{ ok, results[], totalUsd }` (`totalUsd` = o que as tentativas custaram,
 * inclusive as que falharam); `ok` é false se nenhuma saiu. Erros: "Dados inválidos.", "Configure VENICE_API_KEY...",
 * "No máximo 6 personagens por chamada.", "Nenhuma personagem para gerar.", "O custo mudou: ...". Revalida o site.
 * (Nome com `Batch` porque `generateCharacterAvatars` já existe em admin-characters.ts, e devolve 2 opções de uma personagem.)
 */
export async function generateCharacterAvatarsBatch(input: {
  characterIds: string[];
  onlyMissing?: boolean;
  confirmedCostUsd: number;
}): Promise<{ ok: boolean; results: CharacterAvatarResult[]; totalUsd: number; error?: string }> {
  const viewer = await requireAdmin();
  const fail = (error: string) => ({ ok: false, results: [] as CharacterAvatarResult[], totalUsd: 0, error });
  const parsed = avatarsInputSchema
    .extend({ characterIds: z.array(z.uuid()).min(1), confirmedCostUsd: z.number().finite().min(0) })
    .safeParse(input);
  if (!parsed.success) return fail("Dados inválidos.");
  const ids = [...new Set(parsed.data.characterIds)];
  if (ids.length > CHARACTER_AVATARS_PER_CALL) return fail(`No máximo ${CHARACTER_AVATARS_PER_CALL} personagens por chamada.`);
  if (!veniceEnabled()) return fail("Configure VENICE_API_KEY para gerar fotos.");

  const model = veniceModels.image();
  const unit = characterAvatarCostUsd(model);
  const rows = await loadAvatarRows(viewer.id, ids, parsed.data.onlyMissing ?? true);
  if (!rows.length) return fail("Nenhuma personagem para gerar.");
  const total = round(rows.filter((r) => !blockedReason(r)).length * unit);
  if (Math.abs(total - parsed.data.confirmedCostUsd) > CONFIRM_TOLERANCE_USD) {
    return fail(`O custo mudou: agora é US$ ${total.toFixed(2)}. Confira e confirme de novo.`);
  }

  const results: CharacterAvatarResult[] = [];
  for (const row of rows) {
    const blocked = blockedReason(row);
    if (blocked) {
      results.push({ id: row.id, name: row.name, ok: false, error: blocked, costUsd: 0 });
      continue;
    }
    let spent = 0;
    try {
      const out = await generateSceneImage(portraitPromptFor(row), { aspect: "1:1", model });
      spent = out.costUsd;
      const stored = await storeCharacterAvatar(viewer.id, row.id, new Blob([Buffer.from(out.image.base64, "base64")], { type: out.image.mime }), extFor(out.image.mime), out.image.mime);
      if (!stored.ok) throw new Error(stored.error);
      results.push({ id: row.id, name: row.name, ok: true, avatarPath: stored.path, costUsd: spent });
    } catch (e) {
      if (e instanceof SceneImageError) spent = e.costUsd;
      results.push({ id: row.id, name: row.name, ok: false, error: publicErrorMessage(e, "Falha ao gerar a foto."), costUsd: spent });
    }
  }
  revalidatePath("/", "layout");
  revalidatePath("/admin/personagens");
  return { ok: results.some((r) => r.ok), results, totalUsd: round(results.reduce((sum, r) => sum + r.costUsd, 0)) };
}

// --- Publicar / despublicar em lote -------------------------------------------------------

const statusInputSchema = z.object({
  ids: z.array(z.uuid()).min(1).max(200),
  status: z.enum(["published", "draft"]),
});

/**
 * Publica (`published`) ou volta a rascunho (`draft`) de 1 a 200 personagens, numa transação só. Só admin. Pula (em `skipped`,
 * com `reason`) quem já está no status ("já estava publicada" / "já estava em rascunho") e ids que não existem ("não
 * encontrada"). Sem exigências extras: o `saveCharacter` não exige avatar nem nada para publicar, nem a lista valida casal.
 * Despublicar não mexe nas histórias; a personagem em rascunho some do catálogo (as consultas filtram por `status`) e das
 * telas públicas, e uma história lançada continua visível sem ela. Retorna `{ ok, changed, skipped[] }`; erros: "Dados
 * inválidos.", "Não foi possível atualizar.". Revalida o site.
 */
export async function setCharactersStatus(input: {
  ids: string[];
  status: "published" | "draft";
}): Promise<{ ok: boolean; changed: number; skipped: { id: string; name: string; reason: string }[]; error?: string }> {
  const viewer = await requireAdmin();
  const parsed = statusInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, changed: 0, skipped: [], error: "Dados inválidos." };
  const { status } = parsed.data;
  const ids = [...new Set(parsed.data.ids)];
  const already = status === "published" ? "já estava publicada" : "já estava em rascunho";
  try {
    const out = await withViewer(viewer.id, async (tx) => {
      const found = await tx.select({ id: characters.id, name: characters.name, status: characters.status }).from(characters).where(inArray(characters.id, ids));
      const known = new Set(found.map((f) => f.id));
      const skipped = [
        ...found.filter((f) => f.status === status).map((f) => ({ id: f.id, name: f.name, reason: already })),
        ...ids.filter((id) => !known.has(id)).map((id) => ({ id, name: "", reason: "não encontrada" })),
      ];
      const todo = found.filter((f) => f.status !== status).map((f) => f.id);
      const updated = todo.length
        ? await tx.update(characters).set({ status }).where(and(inArray(characters.id, todo), eq(characters.status, status === "published" ? "draft" : "published"))).returning({ id: characters.id })
        : [];
      return { changed: updated.length, skipped };
    });
    revalidatePath("/", "layout");
    revalidatePath("/admin/personagens");
    return { ok: true, ...out };
  } catch {
    return { ok: false, changed: 0, skipped: [], error: "Não foi possível atualizar." };
  }
}
