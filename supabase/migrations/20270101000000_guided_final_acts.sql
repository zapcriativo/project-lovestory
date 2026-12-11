-- Prazer Guiado: ATOS FINAIS. O final deixa de ser uma fala geral sorteada (`guided_lines.kind = 'final'`, sem ato) e
-- passa a ser um ato de verdade (`guided_acts.phase = 'final'`, categoria 'final'): imagem própria, instruções e
-- incentivos por nível, restrições ("não queremos") por tag. A sessão termina sempre num deles (ver lib/guided/session.ts).
--
-- Dados antigos ficam: as falas gerais `final` já gravadas continuam no banco (o check de `kind` não muda) e o app só
-- para de usá-las. Os 3 atos entram como RASCUNHO, sem imagem nem áudio (o admin gera falas, narração e imagem, vê o
-- custo antes e publica). RLS e `readable_guided_media` já valem para qualquer linha de `guided_acts`: nada muda nelas.

alter table public.guided_acts drop constraint if exists guided_acts_phase_check;
alter table public.guided_acts drop constraint if exists guided_acts_category_check;

alter table public.guided_acts
  add constraint guided_acts_phase_check check (phase in ('aquecimento', 'ato', 'final')),
  add constraint guided_acts_category_check check (category in ('aquecimento', 'oral', 'posicao', 'anal', 'final')),
  -- Final é fase E categoria ao mesmo tempo (as outras fases não usam a categoria 'final').
  add constraint guided_acts_final_phase_category_check check ((phase = 'final') = (category = 'final'));

comment on column public.guided_acts.phase is
  'aquecimento = passos em ordem; ato = sorteados; final = o último segmento da sessão (um sorteado entre os publicados não excluídos).';

-- As marcas de restrição do casal ganham dois tipos de final (o "juntos" não tem marca: é o que sobra).
comment on column public.guided_acts.tags is
  'Restrições que o casal pode excluir (oral_nela, oral_nele, 69, anal, em_pe, de_quatro, ela_por_cima, gozar_na_boca, gozar_nos_peitos).';

insert into public.guided_acts (id, slug, name, phase, category, description, furniture, tags, toys, min_seconds, max_seconds, image_prompt, position) values
  ('6d000000-0000-4000-8000-000000000301', 'gozam-juntos', 'Os dois gozam juntos', 'final', 'final',
   'O clímax dos dois ao mesmo tempo. Colados, no ritmo que já têm, olhos nos olhos ou testa com testa, ela e ele se seguram até a hora e se soltam juntos: respiração presa, corpo tremendo, gemido alto. Depois, o silêncio bom: ficam abraçados, ofegantes, pele com pele, se acalmando sem pressa.',
   '{}', '{}', '{}', 60, 120,
   'woman and man embracing tightly, her legs wrapped around his waist, foreheads touching, eyes closed, bodies pressed together, sheets tangled around them',
   310),
  ('6d000000-0000-4000-8000-000000000302', 'goza-na-boca', 'Ele goza na boca dela', 'final', 'final',
   'Ela ajoelhada (ou sentada na beira da cama), ele de pé à frente dela. Ela o leva até o limite com a boca e a mão, olhando para cima, e ele avisa quando vai chegar. Ela o recebe na boca enquanto ele goza, e ele geme e desmancha. Depois, ela sobe, se aninha nele e os dois relaxam juntos.',
   '{}', '{gozar_na_boca}', '{}', 60, 120,
   'woman kneeling on the floor in front of the standing man, her hands resting on his thighs, her head tilted up toward him, his hand gently on her hair, seen from the side',
   320),
  ('6d000000-0000-4000-8000-000000000303', 'goza-nos-peitos', 'Ele goza nos peitos dela', 'final', 'final',
   'Ela deitada ou sentada, recostada, ele de pé ou de joelhos à frente dela, acima do peito. Ela segura os seios e o toca com a mão no ritmo certo até ele não aguentar mais e gozar nos peitos dela, com ela olhando e pedindo. Depois, ela o puxa para um beijo e os dois ficam abraçados, ofegantes.',
   '{}', '{gozar_nos_peitos}', '{}', 60, 120,
   'woman sitting on the edge of a bed leaning back on her hands, man standing in front of her, close together, seen from the side, her head tilted back, his hand on her shoulder',
   330)
on conflict do nothing;
