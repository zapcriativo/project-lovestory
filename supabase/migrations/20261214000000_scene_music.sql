-- Música de fundo da cena principal (dez/2026).
--
-- 1) asset_kind 'music': faixa instrumental suave (sem voz, sem letra) que o player toca baixinho por cima do
--    som ambiente só durante a cena íntima principal, com fade-in/fade-out. Acesso IGUAL ao das outras
--    mídias da história, sem regra nova: story_assets só é lida com can_read_full(story_id) e o arquivo fica
--    no bucket privado story-media (can_read_story_media). A amostra grátis nunca tem música.
-- 2) generation_step_kind 'music': passo da geração com IA depois de 'ambient' (ligado à opção de som
--    ambiente, só em histórias com cena íntima) e geração avulsa "Gerar música da cena" do admin.
-- 3) story_contents.main_scene: onde a cena principal começa e termina, para o player e a leitura:
--      { "startParagraph": int, "endParagraph": int,          -- numeração de storyParagraphs (inclusive)
--        "startAnchor": text, "endAnchor": text,              -- começo dos parágrafos (texto editado depois)
--        "startSeconds": number|null, "endSeconds": number|null, -- na narração `narrationPath`
--        "narrationPath": text|null,                          -- narração a que os segundos se referem
--        "estimated": bool }                                  -- segundos estimados (narração antiga)
--    Fica em story_contents de propósito: a mesma RLS do texto completo (can_read_full), então a amostra
--    nunca vê a marcação da cena.
alter type public.asset_kind add value if not exists 'music';
alter type public.generation_step_kind add value if not exists 'music';

alter table public.story_contents
  add column main_scene jsonb
  constraint story_contents_main_scene_is_object check (main_scene is null or jsonb_typeof(main_scene) = 'object');

comment on column public.story_contents.main_scene is
  'Cena íntima principal: {startParagraph, endParagraph, startAnchor, endAnchor, startSeconds, endSeconds, narrationPath, estimated}. Parágrafos na numeração de storyParagraphs; segundos na narração narrationPath (null = sem narração/desatualizado). Mesma RLS do texto completo.';

comment on table public.story_assets is
  'Mídias da história ({{asset:<id>}} no texto), som ambiente e música da cena. kind: image (cena), intimate_image (íntima), audio, ambient (loop da história), music (instrumental da cena principal). RLS: leitura só com can_read_full.';
