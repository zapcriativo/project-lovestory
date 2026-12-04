-- Roles do cluster (precisa de superusuário; roda uma vez por cluster, é idempotente).
-- Em produção (Railway) rodar o equivalente com o usuário administrativo do serviço.
-- Variáveis psql: :authpw, :svcpw e :loginpw (senhas dos logins; valores locais de desenvolvimento).

-- Dono dos objetos (migrations rodam como ele): NÃO é superusuário e NÃO ignora RLS por atributo,
-- mas, sendo dono das tabelas (sem FORCE ROW LEVEL SECURITY), não é filtrado por RLS.
select 'create role app_owner login nosuperuser nocreatedb nocreaterole noinherit'
 where not exists (select 1 from pg_roles where rolname = 'app_owner') \gexec

-- Papéis de acesso (espelham o Supabase). Sem login: só se chega neles via SET ROLE.
select 'create role anon nologin noinherit' where not exists (select 1 from pg_roles where rolname = 'anon') \gexec
select 'create role authenticated nologin noinherit' where not exists (select 1 from pg_roles where rolname = 'authenticated') \gexec
select 'create role service_role nologin noinherit bypassrls' where not exists (select 1 from pg_roles where rolname = 'service_role') \gexec

-- Login do app para tráfego de usuárias: só pode virar anon/authenticated. NÃO é membro de service_role.
select format('create role app_authenticator login noinherit nosuperuser password %L', :'authpw')
 where not exists (select 1 from pg_roles where rolname = 'app_authenticator') \gexec
select format('alter role app_authenticator password %L', :'authpw') \gexec
grant anon, authenticated to app_authenticator;

-- Login privilegiado separado (webhook de pagamento, seed): membro de service_role.
select format('create role app_service login noinherit nosuperuser password %L', :'svcpw')
 where not exists (select 1 from pg_roles where rolname = 'app_service') \gexec
select format('alter role app_service password %L', :'svcpw') \gexec
grant service_role to app_service;

-- O dono precisa poder dar grants a esses papéis (os grants nas migrations são "to authenticated" etc.).
-- Sem membership: GRANT em objeto próprio não exige ser membro do papel destino.

-- Login do Better Auth (Fase 1): escreve SÓ nas tabelas do schema auth (usuárias, sessões, contas) e consulta
-- se um perfil existe (auth.profile_exists). Não é membro de nenhum papel e não lê conteúdo. NUNCA use para consultas
-- de conteúdo (isso é papel de app_authenticator/withViewer, Fase 2). search_path=auth: as tabelas do Better Auth
-- são referidas sem schema.
select format('create role app_auth login noinherit nosuperuser password %L', :'loginpw')
 where not exists (select 1 from pg_roles where rolname = 'app_auth') \gexec
select format('alter role app_auth password %L', :'loginpw') \gexec
alter role app_auth set search_path = auth, pg_catalog;
