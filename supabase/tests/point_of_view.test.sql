-- Ponto de vista e conto anônimo: defaults, CHECKs, FK da narradora e catálogo.
begin;
create extension if not exists pgtap with schema extensions;
select plan(12);

insert into public.characters (id, slug, name, kind, age, status)
values ('aaaaaaaa-0000-0000-0000-000000000001', 'pov-ana', 'Ana', 'individual', 30, 'published');

insert into public.stories (slug, title, status, publish_at)
values ('pov-padrao', 'Padrão', 'published', now() - interval '1 day');

select is((select point_of_view from public.stories where slug = 'pov-padrao'), 'third', 'padrão: terceira pessoa');
select is((select format from public.stories where slug = 'pov-padrao'), 'story', 'padrão: história');
select ok((select narrator_character_id is null and signature_name is null and signature_city is null from public.stories where slug = 'pov-padrao'), 'padrão: sem narradora nem assinatura');

select throws_ok($$update public.stories set point_of_view = 'second' where slug = 'pov-padrao'$$, '23514', null, 'ponto de vista fora da lista é recusado');
select throws_ok($$update public.stories set format = 'serial' where slug = 'pov-padrao'$$, '23514', null, 'formato fora da lista é recusado');
select throws_ok($$update public.stories set format = 'anonymous' where slug = 'pov-padrao'$$, '23514', null, 'anônimo exige 1ª pessoa');
select lives_ok(
  $$update public.stories set point_of_view = 'first', format = 'anonymous', narrator_character_id = 'aaaaaaaa-0000-0000-0000-000000000001', signature_name = 'Sidney', signature_city = 'Nova York' where slug = 'pov-padrao'$$,
  'conto anônimo em 1ª pessoa com narradora e assinatura'
);
select throws_ok($$update public.stories set signature_name = repeat('x', 61) where slug = 'pov-padrao'$$, '23514', null, 'assinatura longa demais é recusada');
select is(
  (select signature_name || ' - ' || signature_city from public.story_catalog where slug = 'pov-padrao'),
  'Sidney - Nova York',
  'o catálogo expõe a assinatura'
);
select is((select format from public.story_catalog where slug = 'pov-padrao'), 'anonymous', 'o catálogo expõe o formato');

delete from public.characters where slug = 'pov-ana';
select is((select narrator_character_id from public.stories where slug = 'pov-padrao'), null, 'personagem excluída: narradora vira nula');
select is((select point_of_view from public.stories where slug = 'pov-padrao'), 'first', 'o ponto de vista continua');

select * from finish();
rollback;
