-- Comparar vozes de vários modelos de TTS antes de narrar: o admin escolhe, POR HISTÓRIA, o modelo que narra
-- (stories.narrator_tts_model) e a voz dele (stories.narrator_voice). Nulo = o modelo do ambiente (VENICE_TTS_MODEL,
-- padrão tts-xai-v1): histórias antigas e novas sem escolha não mudam.
--
-- Vozes novas aceitas em public.is_known_voice (lista fechada, valida o id; o app valida o par modelo + voz):
--   ElevenLabs Turbo v2.5 (tts-elevenlabs-turbo-v2-5): 21 vozes, inicial maiúscula.
--   Gemini 3.1 Flash TTS (tts-gemini-3-1-flash): 30 vozes, inicial maiúscula.
-- Os ids não colidem com os de MiniMax (CamelCase composto) nem de xAI (minúsculas). Conferido em GET /models?type=tts em 12/12/2026.
-- Modelo novo = nova migration aqui e em lib/ai/voices.ts.

create or replace function public.is_known_voice(p_voice text)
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
    'lumen', 'luna', 'lux', 'naksh', 'orion', 'perseus', 'rex', 'rigel', 'sal', 'sirius', 'ursa', 'zagan', 'zenith',
    -- ElevenLabs Turbo v2.5
    'Alice', 'Aria', 'Bill', 'Brian', 'Callum', 'Charlie', 'Charlotte', 'Chris', 'Daniel', 'Eric', 'George', 'Jessica',
    'Laura', 'Liam', 'Lily', 'Matilda', 'Rachel', 'River', 'Roger', 'Sarah', 'Will',
    -- Gemini 3.1 Flash TTS
    'Achernar', 'Achird', 'Algenib', 'Algieba', 'Alnilam', 'Aoede', 'Autonoe', 'Callirrhoe', 'Charon', 'Despina',
    'Enceladus', 'Erinome', 'Fenrir', 'Gacrux', 'Iapetus', 'Kore', 'Laomedeia', 'Leda', 'Orus', 'Puck', 'Pulcherrima',
    'Rasalgethi', 'Sadachbia', 'Sadaltager', 'Schedar', 'Sulafat', 'Umbriel', 'Vindemiatrix', 'Zephyr', 'Zubenelgenubi'
  ]);
$$;

alter table public.stories
  add column narrator_tts_model text
  constraint stories_narrator_tts_model_known check (
    narrator_tts_model is null or narrator_tts_model in (
      'tts-xai-v1', 'tts-minimax-speech-02-hd', 'tts-elevenlabs-turbo-v2-5', 'tts-gemini-3-1-flash'
    )
  );

comment on column public.stories.narrator_tts_model is 'Modelo de TTS que narra a história (escolhido pelo admin). Nulo = o do ambiente (VENICE_TTS_MODEL, padrão tts-xai-v1). A voz do narrador (narrator_voice) vale para este modelo.';
comment on column public.stories.narrator_voice is 'Voz do narrador da história, no modelo narrator_tts_model (nulo = o do ambiente). Nulo = ainda não escolhida.';
