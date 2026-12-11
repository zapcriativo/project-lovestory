-- Categorias (temas) e séries (migration 20261221000000): leitura por visitante/leitora/admin, categoria/série não
-- publicada, história em rascunho/agendada nunca vaza pelos vínculos, escrita só admin, uma história em uma só série,
-- posição única (deferível), cascatas e views (contagens só de histórias lançadas).
begin;
create extension if not exists pgtap with schema extensions;
select plan(52);

create function pg_temp.login(p_uid uuid) returns void language plpgsql as $$
begin
  perform set_config('request.jwt.claims', json_build_object('sub', p_uid, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);
end;
$$;

create function pg_temp.logout() returns void language plpgsql as $$
begin
  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', '', true);
end;
$$;

create function pg_temp.story(p_slug text) returns uuid language sql as $$
  select id from public.stories where slug = p_slug;
$$;
create function pg_temp.cat(p_slug text) returns uuid language sql as $$
  select id from public.categories where slug = p_slug;
$$;
create function pg_temp.ser(p_slug text) returns uuid language sql as $$
  select id from public.series where slug = p_slug;
$$;
create function pg_temp.chr(p_slug text) returns uuid language sql as $$
  select id from public.characters where slug = p_slug;
$$;

grant execute on all functions in schema pg_temp to authenticated, anon;

-- Pessoas ---------------------------------------------------------------------
insert into auth.users (id, email, raw_user_meta_data) values
  ('a1111111-1111-1111-1111-111111111111', 'leitora-cs@teste.test',
   '{"birth_date": "1995-05-10", "terms_accepted": true, "display_name": "Leitora"}'),
  ('a9999999-9999-9999-9999-999999999999', 'admin-cs@teste.test',
   '{"birth_date": "1985-03-03", "terms_accepted": true, "display_name": "Admin"}');
update public.profiles set role = 'admin' where id = 'a9999999-9999-9999-9999-999999999999';

-- Fixtures --------------------------------------------------------------------
insert into public.stories (slug, title, status, publish_at) values
  ('cs-pub-1', 'Publicada 1', 'published', now() - interval '20 days'),
  ('cs-pub-2', 'Publicada 2', 'published', now() - interval '5 days'),
  ('cs-pub-3', 'Publicada 3', 'published', now() - interval '2 days'),
  ('cs-draft', 'Rascunho', 'draft', now() - interval '1 day'),
  ('cs-agendada', 'Agendada', 'published', now() + interval '3 days'),
  ('cs-solta', 'Solta', 'published', now() - interval '1 day');

insert into public.characters (slug, name, kind, origin_country, age, status) values
  ('cs-ana', 'Ana', 'individual', 'BR', 30, 'published'),
  ('cs-bia', 'Bia', 'individual', 'FR', 28, 'published');
insert into public.characters (slug, name, kind, status) values ('cs-casal', 'Ana & Bia', 'couple', 'published');
insert into public.character_members (couple_id, member_id) values
  (pg_temp.chr('cs-casal'), pg_temp.chr('cs-ana')),
  (pg_temp.chr('cs-casal'), pg_temp.chr('cs-bia'));

insert into public.categories (slug, name, description, brief_theme, brief_context, published, sort_order) values
  ('cs-cat-pub', 'Categoria publicada', 'Descrição.', 'Tema do briefing', 'Contexto do briefing', true, 1),
  ('cs-cat-rasc', 'Categoria em rascunho', '', '', '', false, 2);

insert into public.story_categories (story_id, category_id) values
  (pg_temp.story('cs-pub-1'), pg_temp.cat('cs-cat-pub')),
  (pg_temp.story('cs-pub-2'), pg_temp.cat('cs-cat-pub')),
  (pg_temp.story('cs-draft'), pg_temp.cat('cs-cat-pub')),
  (pg_temp.story('cs-agendada'), pg_temp.cat('cs-cat-pub')),
  (pg_temp.story('cs-pub-1'), pg_temp.cat('cs-cat-rasc')),
  (pg_temp.story('cs-pub-2'), pg_temp.cat('cs-cat-rasc'));

insert into public.series (slug, title, synopsis, character_id, published, sort_order) values
  ('cs-serie-pub', 'Série publicada', 'Sinopse.', pg_temp.chr('cs-casal'), true, 1),
  ('cs-serie-rasc', 'Série em rascunho', '', null, false, 2);

insert into public.series_stories (story_id, series_id, position) values
  (pg_temp.story('cs-pub-1'), pg_temp.ser('cs-serie-pub'), 1),
  (pg_temp.story('cs-draft'), pg_temp.ser('cs-serie-pub'), 2),
  (pg_temp.story('cs-pub-2'), pg_temp.ser('cs-serie-pub'), 3),
  (pg_temp.story('cs-agendada'), pg_temp.ser('cs-serie-pub'), 4),
  (pg_temp.story('cs-pub-3'), pg_temp.ser('cs-serie-rasc'), 1);

-- Ids por slug (as funções acima leem as tabelas sob o RLS de quem chama; esta tabela não, então vale para a leitora).
create temp table t_ids as
  select slug as k, id from public.stories where slug like 'cs-%'
  union all select slug, id from public.categories where slug like 'cs-%'
  union all select slug, id from public.series where slug like 'cs-%'
  union all select slug, id from public.characters where slug like 'cs-%';
grant select on t_ids to authenticated, anon;
create function pg_temp.id(p_key text) returns uuid language sql as $$
  select id from t_ids where k = p_key;
$$;
grant execute on function pg_temp.id(text) to authenticated, anon;

-- Banco: integridade -------------------------------------------------------------
select throws_ok(
  $$ insert into public.categories (slug, name) values ('Slug Inválido', 'Ruim') $$,
  '23514', null, 'slug de categoria só com minúsculas, números e hífen'
);
select throws_ok(
  $$ insert into public.categories (slug, name) values ('cs-cat-pub', 'Repetida') $$,
  '23505', null, 'slug de categoria é único'
);
select throws_ok(
  $$ insert into public.categories (slug, name) values ('cs-sem-nome', '   ') $$,
  '23514', null, 'categoria exige nome'
);
select throws_ok(
  $$ insert into public.series (slug, title) values ('Série Ruim', 'Ruim') $$,
  '23514', null, 'slug de série só com minúsculas, números e hífen'
);
select throws_ok(
  format($$ insert into public.series_stories (story_id, series_id, position) values (%L, %L, 1) $$,
    pg_temp.id('cs-solta'), pg_temp.id('cs-serie-pub')),
  '23505', null, 'posição única por série: já existe a parte 1'
);
select throws_ok(
  format($$ insert into public.series_stories (story_id, series_id, position) values (%L, %L, 9) $$,
    pg_temp.id('cs-pub-1'), pg_temp.id('cs-serie-rasc')),
  '23505', null, 'uma história só pode estar em uma série'
);
select throws_ok(
  format($$ update public.series_stories set position = 0 where story_id = %L $$, pg_temp.id('cs-pub-1')),
  '23514', null, 'posição começa em 1'
);

-- A unique de posição é deferível: trocar posições num único comando não esbarra em duplicata passageira.
select lives_ok(
  format($$ update public.series_stories set position = case position when 1 then 3 when 3 then 1 end
            where series_id = %L and position in (1, 3) $$, pg_temp.id('cs-serie-pub')),
  'reordenar (trocar posições) num único comando funciona'
);
select is(
  (select array_agg(s.slug order by ss.position) from public.series_stories ss join public.stories s on s.id = ss.story_id
    where ss.series_id = pg_temp.id('cs-serie-pub')),
  array['cs-pub-2', 'cs-draft', 'cs-pub-1', 'cs-agendada'],
  'a ordem da série reflete a troca'
);
select lives_ok(
  format($$ update public.series_stories set position = case position when 1 then 3 when 3 then 1 end
            where series_id = %L and position in (1, 3) $$, pg_temp.id('cs-serie-pub')),
  'trocar de volta'
);

select is(
  (select (select reloptions from pg_class where relname = 'category_catalog' and relnamespace = 'public'::regnamespace) @> array['security_invoker=on']),
  true, 'category_catalog é security_invoker'
);
select is(
  (select (select reloptions from pg_class where relname = 'series_catalog' and relnamespace = 'public'::regnamespace) @> array['security_invoker=on']),
  true, 'series_catalog é security_invoker'
);

-- Visitante (anon) ---------------------------------------------------------------
set local role anon;
select is((select count(*)::int from public.categories where slug like 'cs-%'), 1, 'visitante vê só a categoria publicada');
select is((select count(*)::int from public.story_categories where category_id = pg_temp.id('cs-cat-rasc')), 0, 'visitante não vê vínculos de categoria não publicada');
select is((select count(*)::int from public.series where slug like 'cs-%'), 1, 'visitante vê só a série publicada');
select is(
  (select array_agg(s.slug order by ss.position) from public.series_stories ss join public.stories s on s.id = ss.story_id
    where ss.series_id = pg_temp.id('cs-serie-pub')),
  array['cs-pub-1', 'cs-pub-2'], 'visitante: série só mostra histórias lançadas (sem rascunho nem agendada)');
select is((select published_stories from public.category_catalog where slug = 'cs-cat-pub'), 2, 'visitante: category_catalog conta só histórias lançadas');
select is((select published_stories from public.series_catalog where slug = 'cs-serie-pub'), 2, 'visitante: series_catalog conta só histórias lançadas');
reset role;

-- Leitora ------------------------------------------------------------------------
select pg_temp.login('a1111111-1111-1111-1111-111111111111');

select is((select count(*)::int from public.categories where slug like 'cs-%'), 1, 'leitora vê só a categoria publicada');
select is((select count(*)::int from public.story_categories where category_id = pg_temp.id('cs-cat-rasc')), 0,
  'vínculos de categoria não publicada ficam invisíveis');
select is(
  (select array_agg(s.slug order by s.slug) from public.story_categories sc join public.stories s on s.id = sc.story_id
    where sc.category_id = pg_temp.id('cs-cat-pub')),
  array['cs-pub-1', 'cs-pub-2'],
  'vínculos da categoria publicada só mostram histórias lançadas (sem rascunho nem agendada)'
);
select is((select count(*)::int from public.story_categories where story_id in (pg_temp.id('cs-draft'), pg_temp.id('cs-agendada'))), 0,
  'vínculo de história em rascunho/agendada invisível');
select is((select published_stories from public.category_catalog where slug = 'cs-cat-pub'), 2,
  'category_catalog conta só histórias lançadas');
select is((select count(*)::int from public.category_catalog where slug = 'cs-cat-rasc'), 0, 'category_catalog não mostra categoria não publicada');

select is((select count(*)::int from public.series where slug like 'cs-%'), 1, 'leitora vê só a série publicada');
select is((select count(*)::int from public.series_stories where series_id = pg_temp.id('cs-serie-rasc')), 0,
  'vínculos de série não publicada ficam invisíveis');
select is(
  (select array_agg(s.slug order by ss.position) from public.series_stories ss join public.stories s on s.id = ss.story_id
    where ss.series_id = pg_temp.id('cs-serie-pub')),
  array['cs-pub-1', 'cs-pub-2'],
  'série publicada só mostra histórias lançadas, em ordem (as posições têm lacunas)'
);
select is((select count(*)::int from public.series_stories where story_id in (pg_temp.id('cs-draft'), pg_temp.id('cs-agendada'))), 0,
  'história em rascunho/agendada não aparece na série');
select is((select published_stories from public.series_catalog where slug = 'cs-serie-pub'), 2,
  'series_catalog conta só histórias lançadas');
select is((select owner_slug from public.series_catalog where slug = 'cs-serie-pub'), 'cs-casal', 'series_catalog traz o dono (casal)');
select is((select count(*)::int from public.series_catalog where slug = 'cs-serie-rasc'), 0, 'series_catalog não mostra série não publicada');

select throws_ok(
  $$ insert into public.categories (slug, name) values ('cs-hack', 'Hack') $$,
  '42501', null, 'leitora não cria categoria'
);
select throws_ok(
  $$ insert into public.series (slug, title) values ('cs-hack', 'Hack') $$,
  '42501', null, 'leitora não cria série'
);
select throws_ok(
  format($$ insert into public.story_categories (story_id, category_id) values (%L, %L) $$, pg_temp.id('cs-pub-3'), pg_temp.id('cs-cat-pub')),
  '42501', null, 'leitora não liga história a categoria'
);
select throws_ok(
  format($$ insert into public.series_stories (story_id, series_id, position) values (%L, %L, 9) $$, pg_temp.id('cs-pub-3'), pg_temp.id('cs-serie-pub')),
  '42501', null, 'leitora não liga história a série'
);
update public.categories set name = 'Invadida' where slug = 'cs-cat-pub';
delete from public.series where slug = 'cs-serie-pub';

select pg_temp.logout();
select is((select name from public.categories where slug = 'cs-cat-pub'), 'Categoria publicada', 'leitora não altera categoria (update não pega nenhuma linha)');
select is((select count(*)::int from public.series where slug = 'cs-serie-pub'), 1, 'leitora não apaga série (delete não pega nenhuma linha)');

-- Admin --------------------------------------------------------------------------
select pg_temp.login('a9999999-9999-9999-9999-999999999999');

select is((select count(*)::int from public.categories where slug like 'cs-%'), 2, 'admin vê categorias não publicadas');
select is((select count(*)::int from public.story_categories where category_id = pg_temp.id('cs-cat-pub')), 4,
  'admin vê todos os vínculos (inclui rascunho e agendada)');
select is((select count(*)::int from public.series where slug like 'cs-%'), 2, 'admin vê séries não publicadas');
select is((select count(*)::int from public.series_stories where series_id = pg_temp.id('cs-serie-pub')), 4,
  'admin vê todas as histórias da série (inclui rascunho e agendada)');
select is((select published_stories from public.series_catalog where slug = 'cs-serie-pub'), 2,
  'admin: published_stories continua contando só as lançadas');
select is((select published_stories from public.category_catalog where slug = 'cs-cat-pub'), 2,
  'admin: category_catalog continua contando só as lançadas');

select lives_ok(
  $$ insert into public.categories (slug, name, published) values ('cs-nova', 'Nova', true) $$,
  'admin cria categoria'
);
select lives_ok(
  format($$ insert into public.series_stories (story_id, series_id, position) values (%L, %L, 5) $$,
    pg_temp.id('cs-solta'), pg_temp.id('cs-serie-pub')),
  'admin liga uma história solta à série'
);

-- Cascatas (como dono do banco) ---------------------------------------------------
select pg_temp.logout();

delete from public.characters where slug = 'cs-casal';
select is((select count(*)::int from public.series where slug = 'cs-serie-pub' and character_id is null), 1,
  'excluir o dono deixa a série sem dono (set null), sem apagá-la');

delete from public.stories where slug = 'cs-pub-2';
select is((select count(*)::int from public.story_categories sc join public.categories c on c.id = sc.category_id where c.slug like 'cs-%'), 4,
  'excluir a história remove os vínculos com categorias');
select is((select count(*)::int from public.series_stories ss join public.series s on s.id = ss.series_id where s.slug like 'cs-%'), 5,
  'excluir a história remove o vínculo com a série');

delete from public.categories where slug = 'cs-cat-pub';
select is((select count(*)::int from public.story_categories sc join public.categories c on c.id = sc.category_id where c.slug like 'cs-%'), 1,
  'excluir a categoria remove só os vínculos dela');
select is((select count(*)::int from public.stories where slug like 'cs-%'), 5, 'excluir a categoria não apaga histórias');

delete from public.series where slug = 'cs-serie-pub';
select is((select count(*)::int from public.series_stories ss join public.series s on s.id = ss.series_id where s.slug like 'cs-%'), 1,
  'excluir a série remove só os vínculos dela');
select is((select count(*)::int from public.stories where slug like 'cs-%'), 5, 'excluir a série não apaga histórias');

select * from finish();
rollback;
