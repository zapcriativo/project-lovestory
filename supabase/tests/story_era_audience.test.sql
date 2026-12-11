-- Época, público-alvo e idade média (migration 20270106000000): defaults, CHECKs, avg_age no catálogo
-- (casal pelos membros, cada pessoa uma vez, personagem em rascunho fora, sem idade = nulo) e visitante (anon).
begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

-- Fixtures ---------------------------------------------------------------------
insert into public.stories (id, slug, title, status, publish_at, era, audience_min_age) values
  ('e9000000-0000-0000-0000-000000000001', 'era-pub', 'Época publicada', 'published', now() - interval '2 days', 'eighteenth', 40),
  ('e9000000-0000-0000-0000-000000000002', 'era-draft', 'Época rascunho', 'draft', now() - interval '2 days', 'medieval', 50),
  ('e9000000-0000-0000-0000-000000000003', 'era-nocast', 'Sem elenco', 'published', now() - interval '2 days', 'contemporary', null),
  ('e9000000-0000-0000-0000-000000000004', 'era-couple', 'Só o casal', 'published', now() - interval '2 days', 'ancient', 30),
  ('e9000000-0000-0000-0000-000000000005', 'era-default', 'Padrão', 'published', now() - interval '2 days', default, null);

insert into public.characters (id, slug, name, kind, age, status) values
  ('a9000000-0000-0000-0000-000000000001', 'era-a', 'A', 'individual', 30, 'published'),
  ('a9000000-0000-0000-0000-000000000002', 'era-b', 'B', 'individual', 41, 'published'),
  ('a9000000-0000-0000-0000-000000000003', 'era-c', 'C', 'individual', 52, 'published'),
  ('a9000000-0000-0000-0000-000000000004', 'era-e', 'E', 'individual', 90, 'draft'),
  ('a9000000-0000-0000-0000-000000000005', 'era-couple', 'Casal AB', 'couple', null, 'published');
insert into public.character_members (couple_id, member_id) values
  ('a9000000-0000-0000-0000-000000000005', 'a9000000-0000-0000-0000-000000000001'),
  ('a9000000-0000-0000-0000-000000000005', 'a9000000-0000-0000-0000-000000000002');
-- era-pub: o casal AB + A de novo (conta uma vez) + C + E (rascunho: não conta). Média (30+41+52)/3 = 41.
insert into public.story_characters (story_id, character_id, role) values
  ('e9000000-0000-0000-0000-000000000001', 'a9000000-0000-0000-0000-000000000005', 'protagonist'),
  ('e9000000-0000-0000-0000-000000000001', 'a9000000-0000-0000-0000-000000000001', 'supporting'),
  ('e9000000-0000-0000-0000-000000000001', 'a9000000-0000-0000-0000-000000000003', 'supporting'),
  ('e9000000-0000-0000-0000-000000000001', 'a9000000-0000-0000-0000-000000000004', 'supporting'),
  ('e9000000-0000-0000-0000-000000000004', 'a9000000-0000-0000-0000-000000000005', 'protagonist');
-- Vincular a história lançada publica a personagem (gatilho): E volta a rascunho para testar a visibilidade.
update public.characters set status = 'draft' where id = 'a9000000-0000-0000-0000-000000000004';

-- Defaults e CHECKs ----------------------------------------------------------------
select is((select era from public.stories where slug = 'era-default'), 'contemporary', 'época padrão: contemporary');
select is((select audience_min_age from public.stories where slug = 'era-default'), null, 'público-alvo padrão: nulo (todos os adultos)');
select throws_ok($$ update public.stories set era = 'futuristic' where slug = 'era-default' $$, '23514', null, 'época fora da lista é recusada');
select throws_ok($$ update public.stories set era = null where slug = 'era-default' $$, '23502', null, 'época não pode ser nula');
select throws_ok($$ update public.stories set audience_min_age = 35 where slug = 'era-default' $$, '23514', null, 'público-alvo fora de 30/40/50 é recusado');
select throws_ok($$ update public.stories set audience_min_age = 18 where slug = 'era-default' $$, '23514', null, 'público-alvo 18 é recusado (nulo = todos os adultos)');
select lives_ok($$ update public.stories set audience_min_age = 50, era = 'renaissance' where slug = 'era-default' $$, 'público-alvo 50 e época renaissance valem');
select lives_ok($$ update public.stories set audience_min_age = null where slug = 'era-default' $$, 'público-alvo volta a nulo');

-- Catálogo (admin/dono: vê tudo) ------------------------------------------------------
select is((select era from public.story_catalog where slug = 'era-pub'), 'eighteenth', 'catálogo expõe a época');
select is((select audience_min_age from public.story_catalog where slug = 'era-pub'), 40, 'catálogo expõe o público-alvo');
select is((select avg_age from public.story_catalog where slug = 'era-pub'), 41,
  'idade média: casal pelos membros, cada pessoa uma vez, personagem em rascunho fora');
select is((select avg_age from public.story_catalog where slug = 'era-couple'), 36, 'idade média só do casal: (30+41)/2 = 35,5 arredonda para 36');
select is((select avg_age from public.story_catalog where slug = 'era-nocast'), null, 'sem elenco (nenhuma idade conhecida): idade média nula');

-- Visitante (anon): só lançadas; nada de rascunho --------------------------------------
set local role anon;
select set_eq($$ select slug from public.story_catalog where slug like 'era-%' $$, $$ values ('era-pub'), ('era-nocast'), ('era-couple'), ('era-default') $$,
  'visitante: catálogo sem a história em rascunho (nem a época dela)');
select is((select count(*)::int from public.story_catalog where era = 'medieval'), 0, 'visitante: filtrar pela época do rascunho não acha nada');
select is((select avg_age from public.story_catalog where slug = 'era-pub'), 41, 'visitante: idade média só com personagens publicadas');
select throws_ok($$ update public.stories set era = 'medieval' where slug = 'era-pub' $$, '42501', null, 'visitante não escreve a época');
reset role;

select * from finish();
rollback;
