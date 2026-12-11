-- Estilo da capa (decisão do PO, dez/2026): algumas capas são "sensual" (casal adulto semi-nu de forma sugestiva e elegante,
-- NUNCA explícita: sem nudez frontal, genitais, mamilos ou ato sexual) e as demais seguem "romantic" (conceito/cena de sempre).
-- Nulo = história antiga = "romantic". Valor concreto gravado pela geração (o modo automático é resolvido no servidor) e por
-- "Refazer capa". Não muda acesso nem RLS (a capa é pública como antes) e `story_catalog` NÃO expõe a coluna.

alter table public.stories
  add column cover_style text;

alter table public.stories
  add constraint stories_cover_style_check
    check (cover_style is null or cover_style in ('sensual', 'romantic'));

comment on column public.stories.cover_style is 'Estilo da capa: sensual (sugestiva, nunca explícita) | romantic (cena/conceito); nulo = romantic.';
