-- Seed SÓ de desenvolvimento local (aplicado por `pnpm db:reset`, depois de supabase/seed.sql). NUNCA vai para
-- produção: `scripts/prod/setup-db.mjs` aplica apenas supabase/seed.sql.
--
-- Exemplos para dev/QA locais: categorias (temas) e uma série. Nascem NÃO publicadas (publique em /admin/categorias e
-- /admin/series para testar; o `copy-content` de produção também só leva as publicadas). As categorias reais e as séries reais são definidas pela equipe de conteúdo.
insert into public.categories (slug, name, description, brief_theme, brief_context, published, sort_order) values
  ('exemplo-reencontros', 'Exemplo: Reencontros',
   'Histórias de quem volta a se encontrar depois de muito tempo e descobre que o desejo continuou lá.',
   'Duas pessoas se reencontram anos depois e a antiga química volta de uma vez.',
   'O reencontro acontece em um lugar cotidiano e inesperado. Os dois mudaram, mas a tensão que ficou sem resolução ainda existe. Mostrar o passado em poucas pinceladas, sem esconder o desejo.',
   false, 10),
  ('exemplo-viagens', 'Exemplo: Viagens',
   'Histórias que acontecem longe de casa, onde tudo parece permitido.',
   'Duas pessoas se conhecem durante uma viagem e deixam a noite decidir o que acontece.',
   'Cidade estrangeira, clima de liberdade e de despedida marcada. Cenário descrito com sentidos (cheiro, som, temperatura) e diálogo leve que vai ficando cada vez mais próximo.',
   false, 20),
  ('exemplo-segredos', 'Exemplo: Segredos',
   'Histórias em que o que não pode ser dito pesa tanto quanto o que acontece.',
   'Um segredo compartilhado aproxima duas pessoas e muda a relação entre elas.',
   'A tensão vem do que precisa ficar escondido. Os dois cuidam de manter as aparências em público, e a intimidade só existe a sós.',
   false, 30);

insert into public.series (slug, title, synopsis, published, sort_order) values
  ('exemplo-serie', 'Série de exemplo',
   'Série de exemplo para o desenvolvimento: três histórias que se completam, cada uma com começo, meio e fim. Adicione histórias em /admin/series.',
   false, 10);
