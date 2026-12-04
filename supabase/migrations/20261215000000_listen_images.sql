-- Modo Ouvir: imagens que passam sincronizadas com a narração (dez/2026).
--
-- 1) asset_kind 'listen_image': imagem quadrada (1:1) feita só para o modo ouvir. NÃO entra no texto (sem
--    marcador {{asset:id}}) nem em `assets` do leitor: é referenciada por story_contents.listen_plan. Acesso IGUAL ao
--    das outras mídias, sem regra nova: story_assets só é lida com can_read_full(story_id) e o arquivo fica no
--    bucket privado story-media (can_read_story_media). A amostra grátis nunca tem nada disso.
-- 2) generation_step_kind 'listen_images': passo da geração com IA (depois de scene_image/intimate_image, com
--    imagens e narração) e geração avulsa "Gerar mais imagens" do admin.
-- 3) story_contents.listen_plan: tempo por parágrafo e a lista de imagens do modo ouvir.
--      { "paragraphSeconds": number[] | null,   -- segundo de início de cada parágrafo (numeração de storyParagraphs)
--        "estimated": bool,                     -- true = proporcional ao tamanho do texto (narração antiga)
--        "images": [ { "assetId": uuid, "paragraph": int, "intimate": bool } ] }
--    Fica em story_contents de propósito: a mesma RLS do texto completo (can_read_full).
alter type public.asset_kind add value if not exists 'listen_image';
alter type public.generation_step_kind add value if not exists 'listen_images';

alter table public.story_contents
  add column listen_plan jsonb
  constraint story_contents_listen_plan_is_object check (listen_plan is null or jsonb_typeof(listen_plan) = 'object');

comment on column public.story_contents.listen_plan is
  'Modo ouvir: {paragraphSeconds: number[]|null, estimated: bool, images: [{assetId, paragraph, intimate}]}. Parágrafos na numeração de storyParagraphs. Mesma RLS do texto completo.';

comment on table public.story_assets is
  'Mídias da história ({{asset:<id>}} no texto), som ambiente, música da cena e imagens do modo ouvir. kind: image (cena), intimate_image (íntima), audio, ambient (loop da história), music (instrumental da cena principal), listen_image (quadrada, só do modo ouvir, referenciada por story_contents.listen_plan). RLS: leitura só com can_read_full.';
