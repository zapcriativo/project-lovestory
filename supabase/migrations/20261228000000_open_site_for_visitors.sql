-- Site aberto: o visitante (sem login, papel `anon`) navega e lê como uma conta GRÁTIS.
--
--   visitante ........ catálogo, vitrines, busca, categoria, série, personagem; amostra (~25%) de toda história lançada,
--                      sem áudio; texto e áudio INTEIROS só das "sempre grátis" e da "grátis do mês" na janela
--                      (a mesma regra da conta grátis; `is_free_now`). Imagens comuns da amostra sim; íntimas, nunca.
--   NÃO tem .......... progresso, biblioteca, seguir, perfil, assinatura, Prazer Guiado, admin (sem política nem grant).
--
-- Tudo continua decidido no banco: `story_access` é a única fonte da regra (a interface só espelha, lib/access.ts) e as
-- políticas de `anon` são só de LEITURA e só de conteúdo lançado/publicado. Rascunho e agendada seguem invisíveis.
-- O portão de 18+ passa a ser do front (modal + cookie), então as políticas de anon não exigem `is_adult()`.

-------------------------------------------------------------------------------
-- 1. story_access: visitante = conta grátis (só quando o papel é mesmo `anon`)
-------------------------------------------------------------------------------
-- `auth.uid()` nulo + `set role anon` = visitante (o app faz `set local role anon` em withViewer). Nulo em qualquer outro
-- papel (ex.: service_role, scripts) continua 'none', como antes: não vira porta dos fundos. `current_setting('role')`
-- não muda dentro de função security definer, por isso serve para identificar quem chamou.
create or replace function public.story_access(p_story uuid)
returns text
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if (select auth.uid()) is null then
    if current_setting('role', true) is distinct from 'anon' or not public.story_is_released(p_story) then
      return 'none';
    end if;
    -- Visitante: amostra, ou completo se a história está aberta a todos agora (sempre grátis / grátis do mês).
    return case when public.is_free_now(p_story) then 'full' else 'sample' end;
  end if;
  if public.is_admin() then
    return 'full';
  end if;
  if not public.is_adult() or not public.story_is_released(p_story) then
    return 'none';
  end if;
  if public.has_premium() or public.is_free_now(p_story) then
    return 'full';
  end if;
  return 'sample';
end;
$$;

comment on function public.story_access(uuid) is
  'full | sample | none. Conta: admin, Premium, grátis (sempre grátis/do mês) = full; demais lançadas = sample. Visitante (anon): sample, ou full se aberta a todos agora. Espelho: lib/access.ts.';

-------------------------------------------------------------------------------
-- 2. Funções que o anon precisa chamar (todas já checam o acesso por dentro)
-------------------------------------------------------------------------------
-- security definer (decidem via story_access): story_access, can_read_full, story_is_released, is_free_now, story_sample,
-- story_sample_ratios, can_read_story_media, readable_story_media, story_inline_images.
-- invoker (o RLS do anon vale, e só enxerga o publicado): story_in_language e as contagens por idioma.
grant execute on function
  public.story_access(uuid),
  public.can_read_full(uuid),
  public.story_is_released(uuid),
  public.is_free_now(uuid),
  public.story_sample(uuid, text),
  public.story_sample_ratios(uuid[], text),
  public.can_read_story_media(text, text),
  public.readable_story_media(text[], text),
  public.story_inline_images(uuid, text),
  public.story_in_language(uuid, text),
  public.character_story_counts(text),
  public.category_story_counts(text),
  public.series_story_counts(text)
to anon;

-------------------------------------------------------------------------------
-- 3. Menor privilégio: tabelas pessoais/administrativas não ficam abertas ao anon
-------------------------------------------------------------------------------
-- O privilégio padrão do banco dá tudo ao anon em tabela nova; o RLS já negava, mas o grant nem deveria existir.
revoke all on public.profiles, public.subscriptions, public.library_entries, public.reading_progress,
  public.generation_jobs, public.generation_steps from anon;
revoke all on public.stories, public.tags, public.story_tags from anon;
revoke all on all sequences in schema public from anon;

-------------------------------------------------------------------------------
-- 4. Leitura para anon: só catálogo publicado/lançado (somente SELECT)
-------------------------------------------------------------------------------
grant select on
  public.stories, public.story_contents, public.story_assets, public.monthly_free_stories,
  public.tags, public.story_tags,
  public.characters, public.character_members, public.story_characters,
  public.categories, public.story_categories, public.series, public.series_stories,
  public.story_translations, public.story_translation_contents,
  public.category_translations, public.series_translations, public.character_translations, public.tag_translations,
  public.story_catalog, public.character_catalog, public.category_catalog, public.series_catalog
to anon;

-- Histórias: só as lançadas (publicada e publish_at <= agora). Rascunho e agendada não existem para o visitante.
create policy "stories: visitor read released" on public.stories
  for select to anon
  using (status = 'published' and publish_at is not null and publish_at <= now());

-- Texto completo, assets (imagens, narração, ambiente...) e tradução completa: só com acesso completo (sempre grátis /
-- grátis do mês). A amostra sai por story_sample()/story_inline_images(); nunca por estas tabelas.
create policy "story_contents: visitor read if full access" on public.story_contents
  for select to anon using (public.can_read_full(story_id));
create policy "story_assets: visitor read if full access" on public.story_assets
  for select to anon using (public.can_read_full(story_id));
create policy "story_translation_contents: visitor read if full access" on public.story_translation_contents
  for select to anon using (public.can_read_full(story_id));

-- Metadados da tradução: de história lançada e idioma ativo.
create policy "story_translations: visitor read released" on public.story_translations
  for select to anon
  using (
    public.story_is_released(story_id)
    and exists (select 1 from public.languages l where l.code = language and l.enabled)
  );

-- Selo "Grátis do mês": só a janela vigente.
create policy "monthly_free_stories: visitor read current" on public.monthly_free_stories
  for select to anon using (starts_at <= now() and ends_at > now());

-- Tags: as tags em si e os vínculos só de história lançada.
create policy "tags: visitor read" on public.tags for select to anon using (true);
create policy "tag_translations: visitor read" on public.tag_translations for select to anon using (true);
create policy "story_tags: visitor read released" on public.story_tags
  for select to anon using (public.story_is_released(story_id));

-- Personagens: só as publicadas (a vitrine ainda esconde quem não tem história lançada, nas consultas/views).
create policy "characters: visitor read published" on public.characters
  for select to anon using (status = 'published');
create policy "character_members: visitor read visible" on public.character_members
  for select to anon
  using (
    exists (select 1 from public.characters c where c.id = couple_id)
    and exists (select 1 from public.characters c where c.id = member_id)
  );
create policy "story_characters: visitor read visible" on public.story_characters
  for select to anon
  using (
    exists (select 1 from public.stories s where s.id = story_id)
    and exists (select 1 from public.characters c where c.id = character_id)
  );
create policy "character_translations: visitor read visible" on public.character_translations
  for select to anon using (exists (select 1 from public.characters c where c.id = character_id));

-- Categorias e séries: só as publicadas, com vínculos só de história lançada.
create policy "categories: visitor read published" on public.categories
  for select to anon using (published);
create policy "story_categories: visitor read visible" on public.story_categories
  for select to anon
  using (
    public.story_is_released(story_id)
    and exists (select 1 from public.categories c where c.id = category_id and c.published)
  );
create policy "category_translations: visitor read visible" on public.category_translations
  for select to anon using (exists (select 1 from public.categories c where c.id = category_id and c.published));

create policy "series: visitor read published" on public.series
  for select to anon using (published);
create policy "series_stories: visitor read visible" on public.series_stories
  for select to anon
  using (
    public.story_is_released(story_id)
    and exists (select 1 from public.series s where s.id = series_id and s.published)
  );
create policy "series_translations: visitor read visible" on public.series_translations
  for select to anon using (exists (select 1 from public.series s where s.id = series_id and s.published));
