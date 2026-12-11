-- Prazer Guiado: categoria 'masturbacao' (masturbação mútua) e o ato "Masturbação mútua", ANTES do sexo oral.
-- Ordem dos grupos na sessão: masturbacao -> oral -> posicao -> anal (lib/guided/session.ts, CATEGORY_ORDER).
--
-- O check de categoria é reescrito com a lista nova. A regra phase = 'final' <=> category = 'final' vive em outro
-- constraint (guided_acts_final_phase_category_check, da migration 20270101000000) e não muda. RLS e
-- `readable_guided_media` valem para qualquer linha de `guided_acts`: nada muda nelas.
-- O ato entra como RASCUNHO, sem imagem nem áudio (o admin gera falas, narração e imagem, vê o custo e publica).

alter table public.guided_acts drop constraint if exists guided_acts_category_check;
alter table public.guided_acts
  add constraint guided_acts_category_check check (category in ('aquecimento', 'masturbacao', 'oral', 'posicao', 'anal', 'final'));

comment on column public.guided_acts.tags is
  'Restrições que o casal pode excluir (masturbacao_mutua, oral_nela, oral_nele, 69, anal, em_pe, de_quatro, ela_por_cima, gozar_na_boca, gozar_nos_peitos).';

-- position 100: depois dos passos de aquecimento (10-60) e antes do primeiro oral (110).
-- min/max 180-300: valores "de 45 min"; a sessão escala pela duração escolhida (ACT_TIME_SCALE).
insert into public.guided_acts (id, slug, name, phase, category, description, furniture, tags, toys, min_seconds, max_seconds, image_prompt, position) values
  ('6d000000-0000-4000-8000-000000000230', 'masturbacao-mutua', 'Masturbação mútua', 'ato', 'masturbacao',
   'Os dois se tocam e se estimulam com as mãos, sentados ou deitados frente a frente, olhando um para o outro. Cada um guia o outro: mostra o ritmo, a pressão, onde gosta, e eles trocam o que sentem. O ritmo vai crescendo aos poucos, sem pressa de terminar, até os dois estarem no ponto para o próximo passo.',
   '{cama,sofa}', '{masturbacao_mutua}', '{}', 180, 300,
   'woman and man sitting close facing each other on a bed, faces turned toward each other or hidden, her hand and his hand reaching toward each other at their hips',
   100)
on conflict do nothing;
