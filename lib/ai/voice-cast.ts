import "server-only";
import { asc, eq } from "drizzle-orm";
import type { Tx } from "@/lib/db/client";
import { characters, stories, story_characters } from "@/lib/db/schema";
import { assignCastVoices, inferGender, isVoiceFor } from "@/lib/ai/voices";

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
export async function ensureStoryVoices(tx: Tx, storyId: string, model: string, opts: { narratorId?: string | null } = {}): Promise<StoryVoices> {
  // Uma conexão atende uma consulta por vez: em sequência na mesma transação (sem chamadas externas aqui dentro).
  const [story] = await tx
    .select({ narrator_voice: stories.narrator_voice, narrator_character_id: stories.narrator_character_id, point_of_view: stories.point_of_view })
    .from(stories)
    .where(eq(stories.id, storyId))
    .limit(1);
  // 1ª pessoa: a narradora (escolhida na geração ou gravada na história); em 3ª pessoa nada muda.
  const narratorId = story?.point_of_view === "first" ? (opts.narratorId ?? story.narrator_character_id) : null;
  const links = await tx
    .select({
      id: characters.id,
      name: characters.name,
      kind: characters.kind,
      age: characters.age,
      personality: characters.personality,
      visual: characters.visual,
      voice: characters.voice,
    })
    .from(story_characters)
    .innerJoin(characters, eq(characters.id, story_characters.character_id))
    .where(eq(story_characters.story_id, storyId))
    .orderBy(asc(characters.name));
  const people = links.filter((c) => c.kind === "individual").sort((a, b) => a.name.localeCompare(b.name));

  const profiles = people.map((c) => ({
    id: c.id,
    name: c.name,
    age: c.age ?? 30,
    personality: c.personality,
    visual: c.visual,
    voice: c.voice,
    gender: inferGender(`${c.visual} ${c.personality}`, c.name),
  }));
  const { narrator, voices } = assignCastVoices(profiles, story?.narrator_voice, model, { narratorId });
  const narratorIsCharacter = Boolean(narratorId && profiles.some((p) => p.id === narratorId));

  const narratorSuggested = narratorIsCharacter ? false : !isVoiceFor(model, story?.narrator_voice);
  if (narratorIsCharacter) {
    // O narrador é a narradora: a voz da história acompanha a da personagem (a troca é feita na personagem).
    if (story?.narrator_voice !== narrator) await tx.update(stories).set({ narrator_voice: narrator }).where(eq(stories.id, storyId));
  } else if (narratorSuggested && !story?.narrator_voice) await tx.update(stories).set({ narrator_voice: narrator }).where(eq(stories.id, storyId));

  const members: StoryVoiceMember[] = [];
  for (const p of profiles) {
    const voice = voices.get(p.id)!;
    const suggested = !isVoiceFor(model, p.voice);
    if (suggested && !p.voice) await tx.update(characters).set({ voice }).where(eq(characters.id, p.id));
    members.push({ id: p.id, name: p.name, age: p.age, voice, gender: p.gender, suggested });
  }
  return { model, narrator, narratorSuggested, members };
}
