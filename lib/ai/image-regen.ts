// "Refazer imagem" / "Refazer todas as imagens" do modo ouvir (admin): regras puras, testáveis (sem banco, sem Venice).
//
// Refazer = gerar DE NOVO a imagem pelo mesmo caminho da geração original (mesmo trecho do texto, personagens
// presentes, roupa, lugar, paleta, `mood_light`, atos e pose nas íntimas), com um enquadramento novo, e trocar só o
// ARQUIVO do mesmo `story_assets` (o `assetId` e a posição no texto/modo ouvir não mudam). Para isso cada imagem precisa
// da sua "receita" (ImageRecipe): a descrição do momento e o que a acompanha. A geração grava isso nos passos
// (`generation_steps.result`); aqui a receita é reconstruída a partir deles. Quem não tem rastro (imagem do modo ouvir de
// antes de dez/2026, enviada à mão…) fica com `description` vazia e é descrita por uma chamada barata à IA de texto
// (applyDescribedMoments), com o mesmo prompt dos momentos do modo ouvir.

import { checkEditInstruction, type ListenImageKind } from "@/lib/ai/edit-image";
import { sceneImagePart } from "@/lib/ai/length";
import { sceneMoments, type IntimateScene } from "@/lib/ai/intimate";
import { isActId } from "@/lib/ai/acts";
import { isPoseId, pickPose } from "@/lib/ai/poses";
import { cleanLookField } from "@/lib/ai/scene-look";
import { cleanMoodLight } from "@/lib/ai/art-direction";
import type { ListenPlan } from "@/lib/ai/listen";

// --- Instrução opcional ----------------------------------------------------------------------------

export type RegenInstructionCheck = { ok: true; instruction: string } | { ok: false; error: string };

/**
 * Instrução opcional do admin ao refazer: vazia (ou só espaços) = sem instrução. Preenchida, vale a mesma validação do
 * "Editar imagem" (1 a 500 caracteres; recusa menores, coerção/violência, pessoas reais; texto explícito é sanitizado
 * antes de ir ao prompt).
 */
export function checkRegenInstruction(raw: unknown): RegenInstructionCheck {
  if (raw === undefined || raw === null) return { ok: true, instruction: "" };
  if (typeof raw !== "string") return { ok: false, error: "Instrução inválida." };
  if (!raw.trim()) return { ok: true, instruction: "" };
  return checkEditInstruction(raw);
}

// --- Receita da imagem ----------------------------------------------------------------------------

export type ImageRecipe = {
  assetId: string;
  kind: ListenImageKind;
  intimate: boolean;
  /** Parágrafo que a imagem ilustra (numeração de storyParagraphs). */
  paragraph: number;
  /** Posição na ordem de aparição (0, 1, 2…): entra no sorteio do enquadramento. */
  order: number;
  /** "wide" (16:9: imagem de cena e íntimas do texto) ou "square" (1:1: as extras do modo ouvir). */
  format: "wide" | "square";
  /** Descrição do momento em inglês (a mesma da geração). Vazia = a geração não deixou rastro: falta descrever. */
  description: string;
  /** Personagens presentes (nomes da bíblia), segundo a geração. Vazio = o servidor procura os nomes no trecho. */
  characters: string[];
  outfit: string;
  place: string;
  props: string;
  /** Cor e luz do momento (`mood_light`). */
  mood: string;
  /** Pose (lib/ai/poses.ts) e ato (lib/ai/acts.ts) das íntimas. */
  pose?: string;
  act?: string;
  /** A IA queria uma cena íntima mas a imagem é uma cena comum (vestida). */
  converted?: boolean;
  /** "trace" = veio dos passos da geração; "described" = descrita agora pela IA (sem rastro). */
  origin: "trace" | "described";
};

export type RecipeLayoutImage = { assetId: string; kind: ListenImageKind; intimate: boolean; paragraphIndex: number };
export type RecipeJob = { id: string; bible: unknown; settings: unknown };
export type RecipeStep = { job_id: string; kind: string; part_number: number | null; result: unknown };

const str = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const rec = (v: unknown): Record<string, unknown> | null => (v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null);
const same = (a: unknown, b: string) => typeof a === "string" && a.toLowerCase() === b.toLowerCase();
const list = (v: unknown) => (Array.isArray(v) ? v.filter((n): n is string => typeof n === "string").map((n) => n.trim()).filter(Boolean) : []);

/**
 * Receitas das imagens do layout (ordem de aparição), reconstruídas dos passos da geração. `jobs` e `steps` só com
 * passos concluídos; `jobs` em ordem de criação (a geração mais nova vence). Nunca lança: sem rastro, `description` fica
 * vazia (e `origin` "trace" só quando há descrição).
 *  - `image` (cena principal): passo `scene_image` com o asset → a parte do texto de onde a imagem saiu
 *    (sceneImagePart): `image_prompt`, `image_cast`, `image_outfit`, `image_place`, `image_props`, `image_mood_light`;
 *  - `intimate_image` (no texto): passo `intimate_image` (`images[]`: momento, pose, ato) + análise `intimate_scene` da
 *    mesma geração (descrição e cor/luz do momento);
 *  - `listen_image`: momentos gravados no passo `listen_images` (`moments`), ligados à imagem pelo parágrafo e pelo tipo.
 */
export function buildImageRecipes(layout: readonly RecipeLayoutImage[], jobs: readonly RecipeJob[], steps: readonly RecipeStep[], plan: ListenPlan | null): ImageRecipe[] {
  const order = new Map(jobs.map((j, i) => [j.id, i]));
  const jobOf = (id: string) => jobs.find((j) => j.id === id);
  const latest = <T extends { job_id: string }>(items: T[]): T | undefined => [...items].sort((a, b) => (order.get(b.job_id) ?? -1) - (order.get(a.job_id) ?? -1))[0];

  // Momentos do modo ouvir: o da geração mais nova vence no mesmo parágrafo e tipo.
  const moments = new Map<string, Record<string, unknown>>();
  for (const s of steps.filter((x) => x.kind === "listen_images").sort((a, b) => (order.get(a.job_id) ?? 0) - (order.get(b.job_id) ?? 0))) {
    const items = rec(s.result)?.moments;
    if (!Array.isArray(items)) continue;
    for (const m of items) {
      const r = rec(m);
      if (!r || typeof r.paragraph !== "number" || !Number.isFinite(r.paragraph)) continue;
      moments.set(`${Math.round(r.paragraph)}:${r.kind === "intimate"}`, r);
    }
  }

  return layout.map((image, index): ImageRecipe => {
    const base = {
      assetId: image.assetId,
      kind: image.kind,
      intimate: image.intimate,
      paragraph: image.paragraphIndex,
      order: index,
      format: image.kind === "listen_image" ? ("square" as const) : ("wide" as const),
      description: "",
      characters: [] as string[],
      outfit: "",
      place: "",
      props: "",
      mood: "",
      origin: "trace" as const,
    };

    if (image.kind === "image") {
      const step = latest(steps.filter((s) => s.kind === "scene_image" && same(rec(s.result)?.asset_id, image.assetId)));
      const job = step ? jobOf(step.job_id) : undefined;
      if (!step || !job) return base;
      const settings = rec(job.settings) ?? {};
      const parts = Number(settings.parts);
      const number = Number.isFinite(parts) && parts >= 1 ? sceneImagePart(parts, str(settings.intensity)) : 1;
      const draft = rec(steps.find((s) => s.job_id === job.id && s.kind === "part_text" && s.part_number === number)?.result);
      const bible = rec(job.bible);
      const outline = str((Array.isArray(bible?.parts) ? (bible.parts as unknown[]).map(rec).find((p) => p?.number === number) : null)?.outline);
      // Mesma escolha da geração: a descrição da parte; sem ela, o roteiro da parte ou o briefing da capa.
      const description = str(draft?.image_prompt) || outline || str(bible?.cover_brief);
      return {
        ...base,
        description,
        characters: list(draft?.image_cast),
        outfit: cleanLookField(draft?.image_outfit),
        place: cleanLookField(draft?.image_place),
        props: cleanLookField(draft?.image_props),
        mood: cleanMoodLight(draft?.image_mood_light),
      };
    }

    if (image.kind === "intimate_image") {
      const recordOf = (s: RecipeStep): Record<string, unknown> | null => {
        if (s.kind !== "intimate_image") return null;
        const r = rec(s.result);
        const items = Array.isArray(r?.images) ? (r.images as unknown[]).map(rec) : [];
        // Resultado antigo (sem `images`): só `asset_id` da 1ª imagem.
        return items.find((i) => same(i?.asset_id, image.assetId)) ?? (same(r?.asset_id, image.assetId) ? { moment: 1 } : null);
      };
      const hit = latest(steps.flatMap((s) => {
        const record = recordOf(s);
        return record ? [{ job_id: s.job_id, record }] : [];
      }));
      if (!hit) return base;
      const step = hit;
      const record = hit.record;
      const scene = rec(steps.find((s) => s.job_id === step.job_id && s.kind === "intimate_scene")?.result) as unknown as IntimateScene | null;
      const momentNumber = Math.max(1, Math.round(Number(record.moment) || 1));
      const m = scene?.found ? sceneMoments(scene)[momentNumber - 1] : undefined;
      const pose = str(record.pose) || str(m?.pose);
      const act = str(record.act) || str(m?.act);
      return {
        ...base,
        description: str(m?.prompt) || str(scene?.imagePrompt),
        characters: list(scene?.participants),
        mood: cleanMoodLight(m?.mood),
        ...(isPoseId(pose) ? { pose } : {}),
        ...(isActId(act) ? { act } : {}),
      };
    }

    // listen_image
    const planned = plan?.images.find((i) => same(i.assetId, image.assetId));
    const paragraph = planned?.paragraph ?? image.paragraphIndex;
    const intimate = planned?.intimate ?? image.intimate;
    const m = moments.get(`${paragraph}:${intimate}`);
    const pose = str(m?.pose) || planned?.pose || "";
    if (!m || !str(m.prompt)) return { ...base, ...(isPoseId(pose) ? { pose } : {}) };
    return {
      ...base,
      description: str(m.prompt),
      characters: list(m.characters),
      outfit: intimate ? "" : cleanLookField(m.outfit),
      place: cleanLookField(m.place),
      props: intimate ? "" : cleanLookField(m.props),
      mood: cleanMoodLight(m.mood ?? m.mood_light),
      ...(isPoseId(pose) ? { pose } : {}),
      ...(m.converted === true ? { converted: true } : {}),
    };
  });
}

// --- Imagens sem rastro: descrição pela IA -----------------------------------------------------------

/**
 * Preenche as receitas sem descrição com a resposta da IA de texto (`listenMomentsPrompt` com um parágrafo-alvo por
 * imagem sem rastro): cada uma fica com o momento mais perto do seu parágrafo (sem repetir enquanto sobrar). A imagem
 * íntima continua íntima (a IA descreve o momento e a pose vem da receita ou do catálogo); a de cena que a IA marcou
 * como íntima vira cena vestida (`converted`). Campos passam pelos mesmos sanitizadores da geração. Lança se a IA não
 * devolveu nenhum momento válido.
 */
export function applyDescribedMoments(
  recipes: readonly ImageRecipe[],
  raw: unknown,
  o: { usedPoses?: readonly string[]; people?: number; preferredPoses?: readonly string[] } = {},
): ImageRecipe[] {
  const items: unknown[] = Array.isArray(raw) ? raw : Array.isArray(rec(raw)?.moments) ? (rec(raw)!.moments as unknown[]) : [];
  const given = items
    .map(rec)
    .filter((m): m is Record<string, unknown> => m !== null)
    .map((m) => ({
      paragraph: Math.round(Number(m.paragraph)),
      kind: m.kind === "intimate" ? ("intimate" as const) : ("scene" as const),
      prompt: str(m.prompt).replace(/\s+/g, " ").slice(0, 900),
      pose: str(m.pose),
      characters: list(m.characters).slice(0, 6),
      outfit: cleanLookField(m.outfit),
      place: cleanLookField(m.place),
      props: cleanLookField(m.props),
      mood: cleanMoodLight(m.mood_light),
    }))
    .filter((m) => Number.isFinite(m.paragraph) && m.prompt);
  const missing = recipes.filter((r) => !r.description);
  if (missing.length && !given.length) throw new Error("A IA não devolveu nenhum momento válido para descrever as imagens.");

  const used = new Set<number>();
  const poses = [...(o.usedPoses ?? []), ...recipes.flatMap((r) => (r.pose ? [r.pose] : []))];
  return recipes.map((r) => {
    if (r.description) return r;
    // O momento da IA mais perto do parágrafo da imagem; sem repetir enquanto sobrar algum.
    const pick = (onlyFree: boolean) => {
      let best = -1;
      given.forEach((g, i) => {
        if (onlyFree && used.has(i)) return;
        if (best === -1 || Math.abs(g.paragraph - r.paragraph) < Math.abs(given[best].paragraph - r.paragraph)) best = i;
      });
      return best;
    };
    const at = pick(true) !== -1 ? pick(true) : pick(false);
    used.add(at);
    const g = given[at];
    if (r.intimate) {
      const pose = r.pose || pickPose(g.pose, poses, o.people ?? 2, r.order * 5 + r.paragraph, o.preferredPoses ?? []);
      poses.push(pose);
      return { ...r, description: g.prompt, characters: g.characters, place: g.place, mood: g.mood, pose, origin: "described" as const };
    }
    return {
      ...r,
      description: g.prompt,
      characters: g.characters,
      outfit: g.outfit,
      place: g.place,
      props: g.props,
      mood: g.kind === "intimate" ? "" : g.mood,
      ...(g.kind === "intimate" ? { converted: true } : {}),
      origin: "described" as const,
    };
  });
}

/** Sufixo da cena comum que a IA queria íntima (a mesma frase da geração do modo ouvir). */
export const CONVERTED_SCENE_SUFFIX = ", both fully clothed in outfits that fit the place and time, tender and romantic, no nudity";

// --- Enquadramento ----------------------------------------------------------------------------------

/**
 * Número usado no sorteio do enquadramento (`compositionFor(n, ...)`) de uma imagem refeita: a posição dela mais um
 * `salt` (≥ 1, sorteado a cada refazer), para o enquadramento mudar a cada vez.
 */
export function regenShotIndex(order: number, salt: number): number {
  return Math.max(0, Math.floor(Number(order) || 0)) + Math.max(1, Math.floor(Number(salt) || 1));
}

// --- Progresso do passo ------------------------------------------------------------------------------

/**
 * Progresso do passo `listen_images` de um job "refazer todas" (generation_steps.result). `moments` tem as receitas (o
 * mesmo nome do passo de gerar mais imagens, para a página da geração mostrar "X de N imagens"); `generated` guarda,
 * por índice, o arquivo NOVO que já entrou no lugar do antigo (a troca é feita imagem a imagem, então uma falha no meio
 * deixa as prontas trocadas e as outras como estavam).
 */
export type RegenProgress = {
  regenerate: true;
  moments: ImageRecipe[];
  generated: Record<string, string>;
  generatedModels: Record<string, string>;
  generatedFallbackReasons: Record<string, string>;
  /** Instrução comum a todas (vazia = nenhuma). */
  instruction: string;
  /** Desloca o sorteio do enquadramento (fixo no job: tentar de novo não muda o enquadramento das já feitas). */
  salt: number;
};

export function isRegenProgress(value: unknown): value is RegenProgress {
  const r = rec(value);
  return Boolean(r && r.regenerate === true && Array.isArray(r.moments) && rec(r.generated));
}

/** Texto curto (pt-BR) da falha do passo, sem jargão: o que ficou pronto, o que falhou e (se útil) por quê. */
export function regenFailureMessage(o: { done: number; total: number; failed: number; reason?: string }): string {
  const failed = o.failed === 1 ? "1 falhou" : `${o.failed} falharam`;
  return `Refeitas ${o.done} de ${o.total} ${o.total === 1 ? "imagem" : "imagens"}; ${failed}. As que falharam continuam como estavam.${o.reason ? ` ${o.reason}` : ""}`;
}
