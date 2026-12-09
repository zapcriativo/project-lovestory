-- Pipeline de tradução (dez/2026): passos novos da geração e idioma por passo.
--  * generation_step_kind 'translate_text' (corpo inteiro de um idioma de destino) e 'translate_meta' (título, chamada,
--    sinopse e alt da capa). A narração por idioma reusa o passo 'narration'.
--  * generation_steps.language: idioma de destino do passo (translate_text, translate_meta e narration de tradução);
--    nulo = idioma original da história (passos de sempre).
alter type public.generation_step_kind add value if not exists 'translate_text';
alter type public.generation_step_kind add value if not exists 'translate_meta';

alter table public.generation_steps
  add column language text references public.languages (code);
create index generation_steps_language_idx on public.generation_steps (language) where language is not null;
comment on column public.generation_steps.language is
  'Idioma de destino do passo (translate_text, translate_meta, narration de tradução). Nulo = idioma original da história.';
