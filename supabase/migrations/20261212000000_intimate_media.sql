-- Mídia íntima das histórias de intensidade média e intensa (só novas gerações).
--
-- 1) asset_kind 'intimate_image': ilustração erótica e artística do casal, no ponto do texto em que
--    começa a cena de sexo ({{asset:<id>}} no corpo, sempre depois do corte da amostra grátis).
--    Acesso IGUAL ao das outras mídias da história, sem regra nova: story_assets só é lida com
--    can_read_full(story_id) e o arquivo fica no bucket privado story-media (can_read_story_media).
--    O tipo próprio existe para a interface/consultas nunca a confundirem com imagem de cena
--    (nada de usá-la em card, capa, OG ou compartilhamento).
-- 2) Passos novos da geração com IA:
--    'intimate_scene' — análise do texto pronto (onde começa/termina a cena íntima, quem participa,
--                       prompt visual e pontos de efeito sonoro na narração);
--    'intimate_image' — gera e posiciona a imagem íntima.
alter type public.asset_kind add value if not exists 'intimate_image';
alter type public.generation_step_kind add value if not exists 'intimate_scene';
alter type public.generation_step_kind add value if not exists 'intimate_image';

comment on table public.story_assets is
  'Mídias da história ({{asset:<id>}} no texto) e som ambiente. kind: image (cena), intimate_image (íntima, só acesso completo como as demais), audio, ambient. RLS: leitura só com can_read_full.';
