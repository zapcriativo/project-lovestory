import "server-only";
import type { createClient } from "@/lib/supabase/server";
import { assignCastVoices, inferGender, isVoiceFor } from "@/lib/ai/voices";

type Supabase = Awaited<ReturnType<typeof createClient>>;

export type StoryVoiceMember = {
  id: string;
  name: string;
  age: number;
  /** Voz do modelo em uso (id). */
  voice: string;
  gender: "f" | "m" | null;
  /** true quando a voz é sugestão (a personagem não tinha voz deste modelo). */
  suggested: boolean;
};

export type StoryVoices = { model: string; narrator: string; narratorSuggested: boolean; members: StoryVoiceMember[] };

/**
 * Elenco falante da história com a voz de cada um e a do narrador, no `model` de TTS em uso.
 * Quem ainda não tem voz deste modelo recebe uma sugestão estável (gênero, idade e personalidade;
 * distinta das demais da história). Voz nula: a sugestão é gravada na hora. Voz de OUTRO modelo
 * (ex.: MiniMax guardada e o .env agora em xAI): a sugestão vale só nesta narração e a voz antiga
 * fica guardada, para voltar a valer se o .env voltar ao modelo dela. Salvar no painel de vozes troca.
 */
export async function ensureStoryVoices(supabase: Supabase, storyId: string, model: string): Promise<StoryVoices> {
  const [{ data: story }, { data: links }] = await Promise.all([
    supabase.from("stories").select("narrator_voice").eq("id", storyId).single(),
    supabase.from("story_characters").select("role, characters(id, name, kind, age, personality, visual, voice)").eq("story_id", storyId),
  ]);
  const people = (links ?? [])
    .map((l) => l.characters)
    .filter((c): c is NonNullable<typeof c> => !!c && c.kind === "individual")
    .sort((a, b) => a.name.localeCompare(b.name));

  const profiles = people.map((c) => ({
    id: c.id,
    name: c.name,
    age: c.age ?? 30,
    personality: c.personality,
    visual: c.visual,
    voice: c.voice,
    gender: inferGender(`${c.visual} ${c.personality}`, c.name),
  }));
  const { narrator, voices } = assignCastVoices(profiles, story?.narrator_voice, model);

  const narratorSuggested = !isVoiceFor(model, story?.narrator_voice);
  if (narratorSuggested && !story?.narrator_voice) await supabase.from("stories").update({ narrator_voice: narrator }).eq("id", storyId);

  const members: StoryVoiceMember[] = [];
  for (const p of profiles) {
    const voice = voices.get(p.id)!;
    const suggested = !isVoiceFor(model, p.voice);
    if (suggested && !p.voice) await supabase.from("characters").update({ voice }).eq("id", p.id);
    members.push({ id: p.id, name: p.name, age: p.age, voice, gender: p.gender, suggested });
  }
  return { model, narrator, narratorSuggested, members };
}
