-- Vozes da narração (MiniMax Speech-02 HD via Venice): cada personagem tem a sua voz e a
-- novelinha tem uma voz de narrador. A lista é fechada (espelho de lib/ai/voices.ts).
-- Leitura e escrita seguem o RLS já existente de characters/stories (escrita só admin).

alter table public.characters
  add column voice text check (voice is null or voice in (
    'CalmWoman', 'CasualGuy', 'DeepVoiceMan', 'DeterminedMan', 'ElegantMan', 'ExuberantGirl', 'FriendlyPerson',
    'ImposingManner', 'InspirationalGirl', 'LivelyGirl', 'LovelyGirl', 'PatientMan', 'SweetGirl', 'WiseWoman', 'YoungKnight'
  ));

alter table public.stories
  add column narrator_voice text check (narrator_voice is null or narrator_voice in (
    'CalmWoman', 'CasualGuy', 'DeepVoiceMan', 'DeterminedMan', 'ElegantMan', 'ExuberantGirl', 'FriendlyPerson',
    'ImposingManner', 'InspirationalGirl', 'LivelyGirl', 'LovelyGirl', 'PatientMan', 'SweetGirl', 'WiseWoman', 'YoungKnight'
  ));

comment on column public.characters.voice is 'Voz da personagem na narração (id MiniMax). Nulo = ainda não escolhida; o app sugere e grava.';
comment on column public.stories.narrator_voice is 'Voz do narrador da novelinha na narração (id MiniMax). Nulo = ainda não escolhida.';
