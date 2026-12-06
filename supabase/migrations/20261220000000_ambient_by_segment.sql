-- Som ambiente por trecho da história (dez/2026).
--
-- Até aqui a história tinha uma única faixa de ambiente (kind 'ambient', ~20 s em loop) gerada só da parte 1 do
-- texto: numa história que sai de um bar, o som de copos seguia até o fim. Agora a IA divide o texto em poucos
-- trechos (até 5, por mudança de lugar/atmosfera), uma faixa para cada, e o player troca de faixa conforme a
-- narração (ou a rolagem do texto) avança.
--
-- 1) asset_kind 'ambient_scene': UMA faixa de ambiente por trecho. O 'ambient' antigo continua valendo como faixa
--    única (histórias antigas e upload manual). Acesso IGUAL ao das outras mídias, sem regra nova: story_assets só
--    é lida com can_read_full(story_id) e o arquivo fica no bucket privado story-media (can_read_story_media). A
--    amostra grátis nunca tem ambiente.
-- 2) generation_step_kind 'ambient_plan': passo da geração com IA (antes de 'ambient') que analisa o texto e
--    decide os trechos; e geração avulsa "Gerar ambiente por trecho" do admin (passos ambient_plan + ambient).
-- 3) story_contents.ambient_plan: onde cada trecho começa e termina e qual faixa toca nele.
--      { "segments": [ { "startParagraph": int,   -- numeração de storyParagraphs (o trecho vai até o começo do próximo)
--                        "endParagraph": int,     -- inclusive
--                        "startAnchor": text,     -- começo do parágrafo (para achar de novo se o texto for editado)
--                        "label": text,           -- nome curto, pt-BR ("Bar", "Rua à noite", "Quarto")
--                        "prompt": text,          -- prompt enviado ao modelo de som (inglês)
--                        "assetId": uuid } ] }    -- story_assets.id da faixa (kind 'ambient_scene')
--    SEGUNDOS NÃO SÃO GRAVADOS: saem na leitura de story_contents.listen_plan.paragraphSeconds (exato) ou da
--    estimativa pela proporção do texto (narração antiga), então renarrar ou editar o texto nunca dessincroniza.
--    Fica em story_contents de propósito: a mesma RLS do texto completo (can_read_full), então a amostra nunca
--    vê o plano.
alter type public.asset_kind add value if not exists 'ambient_scene';
alter type public.generation_step_kind add value if not exists 'ambient_plan';

alter table public.story_contents
  add column ambient_plan jsonb
  constraint story_contents_ambient_plan_is_object check (ambient_plan is null or jsonb_typeof(ambient_plan) = 'object');

comment on column public.story_contents.ambient_plan is
  'Ambiente por trecho: {segments: [{startParagraph, endParagraph, startAnchor, label, prompt, assetId}]}. Parágrafos na numeração de storyParagraphs; segundos nunca gravados (vêm de listen_plan.paragraphSeconds ou da estimativa). assetId = story_assets.id (kind ambient_scene). Mesma RLS do texto completo.';

comment on table public.story_assets is
  'Mídias da história ({{asset:<id>}} no texto), som ambiente, música da cena e imagens do modo ouvir. kind: image (cena), intimate_image (íntima), audio, ambient (loop único da história: antigas e upload manual), ambient_scene (loop de um trecho, referenciada por story_contents.ambient_plan), music (instrumental da cena principal), listen_image (quadrada, só do modo ouvir, referenciada por story_contents.listen_plan). RLS: leitura só com can_read_full.';
