begin;
select plan(4);
select ok(exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'generation_step_kind' and e.enumlabel = 'translate_text'), 'enum translate_text');
select ok(exists (select 1 from pg_enum e join pg_type t on t.oid = e.enumtypid where t.typname = 'generation_step_kind' and e.enumlabel = 'translate_meta'), 'enum translate_meta');
select ok(exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'generation_steps' and column_name = 'language'), 'generation_steps.language existe');
select throws_ok($$insert into public.generation_steps (job_id, position, kind, language)
  values (gen_random_uuid(), 0, 'translate_text', 'xx-nope')$$, '23503', null, 'idioma inexistente recusado (FK)');
select * from finish();
rollback;
