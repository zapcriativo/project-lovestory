-- Regras de acesso do Entrelinhas (histórias completas): cadastro 18+, amostra grátis (~25%),
-- grátis do mês dentro/fora da janela, sempre grátis (stories.always_free), Premium (ativa, cancelada, expirada), áudio/mídia só com
-- acesso completo, progresso preservado e lançamento agendado (publish_at).
begin;
create extension if not exists pgtap with schema extensions;
select plan(87);

-- Helpers ---------------------------------------------------------------------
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


-- Cadastro --------------------------------------------------------------------
select throws_ok(
  $$ insert into auth.users (id, email, raw_user_meta_data)
     values (gen_random_uuid(), 'menor@teste.test',
             jsonb_build_object('birth_date', (current_date - interval '17 years')::date, 'terms_accepted', true)) $$,
  'P0001', 'underage_or_missing_birth_date', 'cadastro de menor de 18 é recusado'
);
select throws_ok(
  $$ insert into auth.users (id, email, raw_user_meta_data)
     values (gen_random_uuid(), 'semtermo@teste.test',
             jsonb_build_object('birth_date', '1990-01-01', 'terms_accepted', false)) $$,
  'P0001', 'terms_not_accepted', 'cadastro sem aceite dos termos é recusado'
);

insert into auth.users (id, email, raw_user_meta_data) values
  ('11111111-1111-1111-1111-111111111111', 'leitora@teste.test', '{"birth_date": "1995-05-10", "terms_accepted": true}'),
  ('22222222-2222-2222-2222-222222222222', 'premium@teste.test', '{"birth_date": "1991-02-02", "terms_accepted": true}'),
  ('33333333-3333-3333-3333-333333333333', 'expirada@teste.test', '{"birth_date": "1990-03-03", "terms_accepted": true}'),
  ('44444444-4444-4444-4444-444444444444', 'cancelada@teste.test', '{"birth_date": "1989-04-04", "terms_accepted": true}'),
  ('99999999-9999-9999-9999-999999999999', 'admin@teste.test', '{"birth_date": "1985-05-05", "terms_accepted": true}');
update public.profiles set role = 'admin' where id = '99999999-9999-9999-9999-999999999999';

select is(
  (select age_verification_status::text from public.profiles where id = '11111111-1111-1111-1111-111111111111'),
  'self_declared', 'perfil nasce com idade autodeclarada'
);

insert into public.subscriptions (user_id, provider, status, current_period_end, cancel_at_period_end) values
  ('22222222-2222-2222-2222-222222222222', 'fake', 'active', now() + interval '30 days', false),
  ('33333333-3333-3333-3333-333333333333', 'fake', 'expired', now() - interval '1 minute', false),
  ('44444444-4444-4444-4444-444444444444', 'fake', 'canceled', now() + interval '10 days', true);

-- Fixtures --------------------------------------------------------------------
insert into public.stories (slug, title, status, publish_at) values
  ('x-pub', 'Publicada', 'published', now() - interval '3 days'),
  ('x-free', 'Grátis do mês', 'published', now() - interval '20 days'),
  ('x-old-free', 'Já foi grátis', 'published', now() - interval '60 days'),
  ('x-next-free', 'Grátis do mês que vem', 'published', now() - interval '10 days'),
  ('x-future', 'Agendada', 'published', now() + interval '2 days'),
  ('x-draft', 'Rascunho', 'draft', now() - interval '1 day'),
  ('x-always', 'Sempre grátis', 'published', now() - interval '7 days'),
  ('x-always-draft', 'Sempre grátis em rascunho', 'draft', now() - interval '1 day'),
  ('x-always-future', 'Sempre grátis agendada', 'published', now() + interval '2 days');
update public.stories set always_free = true where slug like 'x-always%';

-- Ids lidos como postgres: sob RLS a leitora nem enxerga rascunho/agendada (pg_temp.story devolveria null).
create temporary table t_ids as select slug, id from public.stories where slug like 'x-%';
create function pg_temp.sid(p_slug text) returns uuid language sql as $$
  select id from t_ids where slug = p_slug;
$$;
grant select on t_ids to authenticated, anon;
grant execute on all functions in schema pg_temp to authenticated, anon;

-- 8 parágrafos de 100 caracteres: a amostra (~25%) fica com os 2 primeiros.
insert into public.story_contents (story_id, body)
select id, (
  select string_agg(rpad('Parágrafo ' || n || '.', 99, ' x') || '.', E'\n\n' order by n) from generate_series(1, 8) n
)
from public.stories where slug like 'x-%';

-- Independente do seed: só as janelas deste teste (tudo volta no rollback).
delete from public.monthly_free_stories;
insert into public.monthly_free_stories (story_id, starts_at, ends_at) values
  (pg_temp.story('x-free'), now() - interval '5 days', now() + interval '20 days'),
  (pg_temp.story('x-old-free'), now() - interval '50 days', now() - interval '20 days'),
  (pg_temp.story('x-next-free'), now() + interval '25 days', now() + interval '55 days');

insert into public.story_assets (story_id, kind, path) values
  (pg_temp.story('x-pub'), 'image', pg_temp.story('x-pub') || '/cena.webp'),
  (pg_temp.story('x-free'), 'ambient', pg_temp.story('x-free') || '/ambiente.mp3');
update public.stories set narration_path = id || '/narracao.mp3' where slug in ('x-pub', 'x-free');

-- Amostra: regra pura (espelho de lib/story-text.ts sampleCut) -----------------
select is(
  (select sample from public.story_contents where story_id = pg_temp.story('x-pub')),
  (select string_agg(rpad('Parágrafo ' || n || '.', 99, ' x') || '.', E'\n\n' order by n) from generate_series(1, 2) n),
  'amostra = 2 de 8 parágrafos iguais (fim de parágrafo mais próximo de 25%)'
);
select is(public.story_sample_cut(E'Um parágrafo só. Com várias frases curtas. E mais uma aqui. E outra no fim do texto.'),
  'Um parágrafo só.', 'parágrafo único: corta no fim de frase antes de 25%');
select is(public.story_sample_cut(E'A\n\n{{asset:0f8b8c1e-5d7a-4c55-9a3e-2b1d6a0c9e11}}\n\nB\n\n---\n\nC\n\nD\n\nE\n\nF'),
  E'A\n\nB', 'marcadores de mídia não entram na amostra (nem pesam no corte)');
select is(public.story_sample_cut(E'Primeiro bloco de texto razoável.\n\n---\n\nSegundo bloco.\n\nTerceiro bloco de texto bem mais longo que os outros para pesar.\n\nQuarto bloco.'),
  'Primeiro bloco de texto razoável.', 'separador de cena não fica pendurado no fim da amostra');
select is(public.story_sample_cut(''), '', 'texto vazio → amostra vazia');
select is(public.count_words(E'Uma *noite* longa.\n\n---\n\n{{asset:0f8b8c1e-5d7a-4c55-9a3e-2b1d6a0c9e11}}'), 3,
  'count_words ignora markdown e marcadores (espelho de countWords)');
select is((select word_count from public.stories where slug = 'x-pub'), (select public.count_words(body) from public.story_contents where story_id = pg_temp.story('x-pub')),
  'stories.word_count acompanha o texto (trigger)');

-- Conta grátis ----------------------------------------------------------------
select pg_temp.login('11111111-1111-1111-1111-111111111111');

select is(public.story_access(pg_temp.story('x-pub')), 'sample', 'grátis: história lançada = amostra');
select is((select count(*)::int from public.story_contents where story_id = pg_temp.story('x-pub')), 0,
  'grátis: RLS esconde o texto completo');
select is((select count(*)::int from public.story_sample(pg_temp.story('x-pub'))), 1, 'grátis: recebe a amostra');
select ok((select char_length(sample) < 300 from public.story_sample(pg_temp.story('x-pub'))), 'grátis: amostra é só o começo');
select ok((select sample_ratio between 0.2 and 0.3 from public.story_sample(pg_temp.story('x-pub'))), 'sample_ratio ≈ 25%');
select is((select count(*)::int from public.story_assets where story_id = pg_temp.story('x-pub')), 0, 'grátis: sem imagens/áudio da história');
select ok(not public.can_read_story_media(pg_temp.story('x-pub') || '/narracao.mp3'), 'grátis: sem URL assinada da narração');
select ok(not public.can_read_story_media('nao-e-uuid/narracao.mp3'), 'pasta inválida no Storage é negada');

-- Grátis do mês dentro da janela
select is(public.story_access(pg_temp.story('x-free')), 'full', 'grátis do mês na janela: completo para conta grátis');
select is((select count(*)::int from public.story_contents where story_id = pg_temp.story('x-free')), 1, 'grátis do mês: texto completo visível');
select ok(public.can_read_story_media(pg_temp.story('x-free') || '/narracao.mp3'), 'grátis do mês: narração liberada');
select is((select count(*)::int from public.story_assets where story_id = pg_temp.story('x-free')), 1, 'grátis do mês: som ambiente liberado');
select is((select is_free_now from public.story_catalog where slug = 'x-free'), true, 'catálogo marca a grátis do mês');
-- Fora da janela (passada ou futura)
select is(public.story_access(pg_temp.story('x-old-free')), 'sample', 'grátis do mês que já acabou volta à amostra');
select is(public.story_access(pg_temp.story('x-next-free')), 'sample', 'grátis do mês agendada ainda não libera');
select is((select count(*)::int from public.monthly_free_stories), 1, 'leitora só enxerga a janela vigente');
select throws_ok(
  format($$ insert into public.monthly_free_stories (story_id, starts_at, ends_at) values (%L, now(), now() + interval '1 day') $$, pg_temp.story('x-pub')),
  '42501', null, 'leitora não marca grátis do mês'
);

-- Lançamento agendado e rascunho
select is(public.story_access(pg_temp.story('x-future')), 'none', 'agendada: sem acesso antes do publish_at');
select is((select count(*)::int from public.stories where slug in ('x-future', 'x-draft')), 0, 'agendada e rascunho invisíveis para leitora');
select is((select count(*)::int from public.story_sample(pg_temp.story('x-future'))), 0, 'agendada: nem amostra');
select is(public.story_access(pg_temp.story('x-draft')), 'none', 'rascunho: sem acesso');

-- Escrita protegida
select throws_ok(
  format($$ insert into public.story_contents (story_id, body) values (%L, 'hack') $$, pg_temp.story('x-draft')),
  '42501', null, 'leitora não escreve texto'
);
update public.story_contents set body = 'hack' where story_id = pg_temp.story('x-free');
select throws_ok(
  $$ update public.profiles set role = 'admin' where id = '11111111-1111-1111-1111-111111111111' $$,
  '42501', null, 'leitora não consegue virar admin'
);

-- Biblioteca e progresso
select lives_ok(
  format($$ insert into public.library_entries (user_id, story_id) values ('11111111-1111-1111-1111-111111111111', %L) $$, pg_temp.story('x-pub')),
  'salvar na biblioteca não depende de vaga'
);
select throws_ok(
  format($$ insert into public.library_entries (user_id, story_id) values ('11111111-1111-1111-1111-111111111111', %L) $$, pg_temp.story('x-future')),
  '42501', null, 'não salva história agendada'
);
select throws_ok(
  format($$ insert into public.library_entries (user_id, story_id) values ('22222222-2222-2222-2222-222222222222', %L) $$, pg_temp.story('x-pub')),
  '42501', null, 'não salva na biblioteca de outra pessoa'
);
select lives_ok(
  format($$ insert into public.reading_progress (user_id, story_id, position, audio_seconds) values ('11111111-1111-1111-1111-111111111111', %L, 0.8, 120) $$, pg_temp.story('x-free')),
  'grátis do mês: salva leitura e escuta'
);
select throws_ok(
  format($$ insert into public.reading_progress (user_id, story_id, position) values ('11111111-1111-1111-1111-111111111111', %L, 0.1) $$, pg_temp.story('x-future')),
  '42501', null, 'não salva progresso de história agendada'
);

-- A janela termina: volta à amostra, progresso preservado e ainda atualizável.
select pg_temp.logout();
update public.monthly_free_stories set ends_at = now() - interval '1 second' where story_id = pg_temp.story('x-free') and ends_at > now();
select pg_temp.login('11111111-1111-1111-1111-111111111111');
select is(public.story_access(pg_temp.story('x-free')), 'sample', 'fim da janela: grátis do mês volta à amostra');
select is((select count(*)::int from public.story_contents where story_id = pg_temp.story('x-free')), 0, 'fim da janela: texto completo some');
select ok(not public.can_read_story_media(pg_temp.story('x-free') || '/narracao.mp3'), 'fim da janela: áudio some');
select is((select position from public.reading_progress where story_id = pg_temp.story('x-free')), 0.8000::numeric(5, 4),
  'fim da janela: progresso preservado');
update public.reading_progress set position = 0.2 where story_id = pg_temp.story('x-free');
select is((select position from public.reading_progress where story_id = pg_temp.story('x-free')), 0.2000::numeric(5, 4),
  'na amostra o progresso continua atualizável');

-- Sempre grátis (stories.always_free) -------------------------------------------
select pg_temp.logout();
insert into public.story_assets (story_id, kind, path) values
  (pg_temp.sid('x-always'), 'ambient', pg_temp.sid('x-always') || '/ambiente.mp3');
update public.stories set narration_path = id || '/narracao.mp3' where slug = 'x-always';
select pg_temp.login('11111111-1111-1111-1111-111111111111');

select is(public.story_access(pg_temp.sid('x-always')), 'full', 'sempre grátis: completo para conta grátis');
select ok(public.is_free_now(pg_temp.sid('x-always')), 'is_free_now() inclui as sempre grátis');
select is((select count(*)::int from public.story_contents where story_id = pg_temp.sid('x-always')), 1, 'sempre grátis: texto completo visível');
select is((select count(*)::int from public.story_assets where story_id = pg_temp.sid('x-always')), 1, 'sempre grátis: som ambiente/mídia liberados');
select ok(public.can_read_story_media(pg_temp.sid('x-always') || '/narracao.mp3'), 'sempre grátis: narração liberada (Storage)');
select is((select always_free from public.story_catalog where slug = 'x-always'), true, 'catálogo expõe always_free');
select is((select is_free_now from public.story_catalog where slug = 'x-always'), false,
  'story_catalog.is_free_now continua sendo só a grátis do mês (janela)');
select is(public.story_access(pg_temp.sid('x-always-draft')), 'none', 'sempre grátis em rascunho: nada para leitora');
select is(public.story_access(pg_temp.sid('x-always-future')), 'none', 'sempre grátis agendada: nada antes do lançamento');
select is((select count(*)::int from public.story_contents where story_id in (pg_temp.sid('x-always-draft'), pg_temp.sid('x-always-future'))), 0,
  'sempre grátis em rascunho/agendada: texto completo negado (RLS)');
select ok(not public.can_read_story_media(pg_temp.sid('x-always-draft') || '/narracao.mp3'), 'sempre grátis em rascunho: sem áudio (Storage)');
select ok(not public.can_read_story_media(pg_temp.sid('x-always-future') || '/narracao.mp3'), 'sempre grátis agendada: sem áudio (Storage)');
select lives_ok(
  format($$ insert into public.reading_progress (user_id, story_id, position, audio_seconds) values ('11111111-1111-1111-1111-111111111111', %L, 0.6, 90) $$, pg_temp.sid('x-always')),
  'sempre grátis: salva leitura e escuta'
);
-- Leitora não liga nem desliga (RLS de stories: escrita só admin; o update não afeta nada).
update public.stories set always_free = true where slug = 'x-pub';
update public.stories set always_free = false where slug = 'x-always';
select pg_temp.logout();
select is((select always_free from public.stories where slug = 'x-pub'), false, 'leitora não liga sempre grátis');
select is((select always_free from public.stories where slug = 'x-always'), true, 'leitora não desliga sempre grátis');

-- Admin desliga: volta à amostra, progresso preservado.
select pg_temp.login('99999999-9999-9999-9999-999999999999');
update public.stories set always_free = false where slug = 'x-always';
select pg_temp.login('11111111-1111-1111-1111-111111111111');
select is(public.story_access(pg_temp.sid('x-always')), 'sample', 'desligou sempre grátis: volta à amostra');
select is((select count(*)::int from public.story_contents where story_id = pg_temp.sid('x-always')), 0, 'desligou: texto completo some');
select ok(not public.can_read_story_media(pg_temp.sid('x-always') || '/narracao.mp3'), 'desligou: áudio some');
select is((select position from public.reading_progress where story_id = pg_temp.sid('x-always')), 0.6000::numeric(5, 4),
  'desligou: progresso preservado');

-- Sem login: nada, mesmo sempre grátis.
select pg_temp.logout();
update public.stories set always_free = true where slug = 'x-always';
select set_config('role', 'authenticated', true); -- papel authenticated sem `sub` (sem conta)
select is(public.story_access(pg_temp.sid('x-always')), 'none', 'sem login: sempre grátis não libera nada');
select is((select count(*)::int from public.story_contents where story_id = pg_temp.sid('x-always')), 0, 'sem login: texto completo negado');
select ok(not public.can_read_story_media(pg_temp.sid('x-always') || '/narracao.mp3'), 'sem login: sem áudio');
select pg_temp.logout();
set local role anon;
select is((select count(*)::int from public.story_contents where story_id = (select id from public.stories where slug = 'x-pub')), 0,
  'visitante (anon) não lê o texto completo de história que não é grátis');
reset role;

-- Premium ----------------------------------------------------------------------
select pg_temp.login('22222222-2222-2222-2222-222222222222');
select is(public.story_access(pg_temp.story('x-pub')), 'full', 'Premium: completo');
select is((select count(*)::int from public.story_contents where story_id = pg_temp.story('x-pub')), 1, 'Premium: texto completo visível');
select ok(public.can_read_story_media(pg_temp.story('x-pub') || '/narracao.mp3'), 'Premium: narração liberada');
select is(public.story_access(pg_temp.story('x-future')), 'none', 'Premium também espera o lançamento');

select pg_temp.login('44444444-4444-4444-4444-444444444444');
select is(public.story_access(pg_temp.story('x-pub')), 'full', 'cancelada vale até o fim do período');

select pg_temp.login('33333333-3333-3333-3333-333333333333');
select is(public.story_access(pg_temp.story('x-pub')), 'sample', 'expirada volta à amostra');
select ok(not public.can_read_story_media(pg_temp.story('x-pub') || '/narracao.mp3'), 'expirada: sem áudio');

-- Admin ------------------------------------------------------------------------
select pg_temp.login('99999999-9999-9999-9999-999999999999');
select is(public.story_access(pg_temp.story('x-draft')), 'full', 'admin lê rascunho');
select throws_ok(
  format($$ insert into public.monthly_free_stories (story_id, starts_at, ends_at) values (%L, now() + interval '30 days', now() + interval '40 days') $$, pg_temp.story('x-pub')),
  '23P01', null, 'duas grátis do mês na mesma janela são recusadas'
);
-- Bug "Encerrar agora": a grátis vigente (x-free) foi encerrada acima (ends_at = agora − 1s). Marcar outra
-- "Este mês" a partir do dia 1º cruza a encerrada; a partir de agora (setFreeMonth/clampFreeWindow) passa.
select throws_ok(
  format($$ insert into public.monthly_free_stories (story_id, starts_at, ends_at) values (%L, now() - interval '10 days', now() + interval '20 days') $$, pg_temp.story('x-pub')),
  '23P01', null, 'janela que começa antes do fim da encerrada é recusada (comportamento antigo)'
);
select lives_ok(
  format($$ insert into public.monthly_free_stories (story_id, starts_at, ends_at) values (%L, now(), now() + interval '20 days') $$, pg_temp.story('x-pub')),
  'depois de "Encerrar agora", nova grátis do mês começando agora é aceita'
);

-- Biblioteca: fração da amostra em lote (story_sample_ratios = story_sample().sample_ratio) ---------
select pg_temp.login('11111111-1111-1111-1111-111111111111');
select is(
  (select sample_ratio from public.story_sample_ratios(array[pg_temp.story('x-pub')])),
  (select sample_ratio from public.story_sample(pg_temp.story('x-pub'))),
  'story_sample_ratios = sample_ratio de story_sample'
);
select is((select count(*)::int from public.story_sample_ratios(array[pg_temp.story('x-pub'), pg_temp.story('x-future'), pg_temp.story('x-draft')])), 1,
  'story_sample_ratios ignora agendada e rascunho (mesma regra de acesso)');

-- Custo da geração: soma atômica, só admin --------------------------------------------
select pg_temp.logout();
insert into public.generation_jobs (id, theme, created_by) values
  ('77777777-7777-7777-7777-777777777777', 'teste de custo', '99999999-9999-9999-9999-999999999999');
select pg_temp.login('99999999-9999-9999-9999-999999999999');
select public.add_generation_cost('77777777-7777-7777-7777-777777777777', 0.0021);
select public.add_generation_cost('77777777-7777-7777-7777-777777777777', 0.1740);
select is((select cost_usd from public.generation_jobs where id = '77777777-7777-7777-7777-777777777777'), 0.1761::numeric,
  'add_generation_cost soma LLM + TTS no job');
select pg_temp.login('11111111-1111-1111-1111-111111111111');
select public.add_generation_cost('77777777-7777-7777-7777-777777777777', 100);
select pg_temp.logout();
select is((select cost_usd from public.generation_jobs where id = '77777777-7777-7777-7777-777777777777'), 0.1761::numeric,
  'leitora não mexe no custo (RLS)');

-- Sessão órfã (conta apagada com o JWT ainda válido) ------------------------------
-- As actions da leitora tratam a falha como "session_expired" quando o perfil não existe mais.
select pg_temp.logout();
insert into auth.users (id, email, raw_user_meta_data) values
  ('55555555-5555-5555-5555-555555555555', 'apagada@teste.test', '{"birth_date": "1992-06-06", "terms_accepted": true}');
delete from auth.users where id = '55555555-5555-5555-5555-555555555555';
select pg_temp.login('55555555-5555-5555-5555-555555555555');
select is((select count(*)::int from public.profiles where id = '55555555-5555-5555-5555-555555555555'), 0,
  'sessão órfã: o perfil não existe mais (é o que isSessionOrphaned consulta)');
select throws_ok(
  format($$ insert into public.library_entries (user_id, story_id) values ('55555555-5555-5555-5555-555555555555', %L) $$, pg_temp.story('x-pub')),
  null, null, 'sessão órfã: salvar na biblioteca falha'
);
select throws_ok(
  format($$ insert into public.reading_progress (user_id, story_id, position) values ('55555555-5555-5555-5555-555555555555', %L, 0.1) $$, pg_temp.story('x-pub')),
  null, null, 'sessão órfã: salvar progresso falha'
);
select is((select count(*)::int from public.profiles where id = '11111111-1111-1111-1111-111111111111'), 0,
  'perfil de outra pessoa não aparece (por isso a checagem usa o próprio id)');

-- Sem login --------------------------------------------------------------------
select pg_temp.logout();
select is((select body from public.story_contents where story_id = pg_temp.story('x-free')) like 'Parágrafo 1%', true,
  'leitora não alterou o texto (update sem efeito)');
set local role anon;
select is((select count(*)::int from public.story_sample(gen_random_uuid())), 0, 'visitante: story_sample de história inexistente não devolve nada');
reset role;

select * from finish();
rollback;
