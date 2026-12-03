-- Vozes por modelo de TTS. O padrão passa a ser o xAI TTS v1 (tts-xai-v1, 26 vozes); o MiniMax
-- continua possível só trocando VENICE_TTS_MODEL no .env.
--
-- Decisão: o banco valida contra a UNIÃO das listas conhecidas (MiniMax + xAI), e o app valida
-- contra a lista do modelo em uso (zod, lib/ai/voices.ts). Assim o banco continua barrando lixo
-- (ids digitados errado, vozes de modelo que não usamos), mas trocar de modelo não exige migration
-- nem apaga nada: a voz de outro modelo fica guardada e o app sugere uma do modelo atual quando
-- precisar narrar. Os ids das duas listas não colidem (MiniMax em CamelCase, xAI em minúsculas).
-- Modelo novo = acrescentar a lista aqui (migration nova) e em lib/ai/voices.ts.

create function public.is_known_voice(p_voice text)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select p_voice = any (array[
    -- MiniMax Speech-02 HD
    'CalmWoman', 'CasualGuy', 'DeepVoiceMan', 'DeterminedMan', 'ElegantMan', 'ExuberantGirl', 'FriendlyPerson',
    'ImposingManner', 'InspirationalGirl', 'LivelyGirl', 'LovelyGirl', 'PatientMan', 'SweetGirl', 'WiseWoman', 'YoungKnight',
    -- xAI TTS v1
    'altair', 'ara', 'atlas', 'carina', 'castor', 'celeste', 'cosmo', 'eve', 'helios', 'helix', 'iris', 'kepler', 'leo',
    'lumen', 'luna', 'lux', 'naksh', 'orion', 'perseus', 'rex', 'rigel', 'sal', 'sirius', 'ursa', 'zagan', 'zenith'
  ]);
$$;

alter table public.characters drop constraint characters_voice_check;
alter table public.characters add constraint characters_voice_known check (voice is null or public.is_known_voice(voice));

alter table public.stories drop constraint stories_narrator_voice_check;
alter table public.stories add constraint stories_narrator_voice_known check (narrator_voice is null or public.is_known_voice(narrator_voice));

comment on column public.characters.voice is 'Voz da personagem na narração (id do modelo de TTS em uso: xAI ou MiniMax). Nulo = ainda não escolhida.';
comment on column public.stories.narrator_voice is 'Voz do narrador da história (id do modelo de TTS em uso). Nulo = ainda não escolhida.';
