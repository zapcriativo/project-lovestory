-- "Gerar novo texto com IA" (admin): o texto novo SUBSTITUI story_contents.body; o anterior fica guardado aqui para o
-- admin poder desfazer (restoreStoryText). Um backup por história (o último texto substituído; desfazer troca os dois,
-- então dá para ir e voltar). Guarda também a marcação que dependia do índice de parágrafo (cena principal, plano do modo
-- ouvir, ambiente por trecho), que a troca do texto zera/invalida.
-- Fica numa tabela à parte (e não em colunas de story_contents) para a leitora com acesso completo nunca enxergar o
-- texto antigo: só admin lê e escreve; visitante e conta comum, nada.
create table public.story_text_backups (
  story_id uuid primary key references public.stories (id) on delete cascade,
  body text not null,
  main_scene jsonb,
  listen_plan jsonb,
  ambient_plan jsonb,
  job_id uuid references public.generation_jobs (id) on delete set null,
  replaced_by uuid references public.profiles (id) on delete set null,
  replaced_at timestamptz not null default now()
);

create index story_text_backups_job_id_idx on public.story_text_backups (job_id);
create index story_text_backups_replaced_by_idx on public.story_text_backups (replaced_by);

alter table public.story_text_backups enable row level security;

revoke all on public.story_text_backups from public, anon, authenticated;
grant select, insert, update, delete on public.story_text_backups to authenticated;
grant all on public.story_text_backups to service_role;

create policy "story_text_backups: admin" on public.story_text_backups
  for all to authenticated using ((select public.is_admin())) with check ((select public.is_admin()));
