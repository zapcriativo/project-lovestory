# Deploy do Entrelinhas (Vercel + Railway)

Guia curto e na ordem certa. **Nada aqui roda sozinho contra a produção:** cada comando é executado por você, no seu terminal, e os scripts de `scripts/prod/` começam em modo **dry-run** (só mostram o que fariam). Para escrever de verdade, use `--apply`; o script pede para você digitar o host de destino.

Arquitetura: **Vercel** (app Next.js) → **Railway** (Postgres e bucket S3 privado, projeto `entrelinhas`). O login é o Better Auth (cookies de sessão, tabelas no schema `auth` do mesmo Postgres).

## Regras de ouro

- Credenciais **só** em variáveis de ambiente exportadas no seu terminal (ou no painel da Vercel). Nunca em arquivo versionado, nunca em `.env.local` para produção, nunca coladas em chat.
- Nunca commite `.env*` (o `.gitignore` já ignora; só `.env.example`, sem valores, é versionado).
- Todo script aceita `--dry-run` (padrão) e `--apply`. Os scripts **recusam host local sem `--simulate`** (e host remoto com `--simulate`): se você apontar para o banco errado, eles param.
- `--simulate` é só para ensaiar contra um Postgres/S3 **locais descartáveis** (bancos `entrelinhas_sim*`, bucket `entrelinhas-sim*`).

## Ordem de execução

1. (opcional) Mover o Postgres do Railway para a região `iad`  →  seção 1
2. Ativar o acesso público do Postgres e `setup-db`            →  seções 2 e 3
3. `seed-admin`                                                 →  seção 4
4. Criar o bucket e copiar as chaves                            →  seção 5
5. `copy-content` e depois `copy-files`                         →  seções 6 e 7
6. Variáveis na Vercel e deploy                                 →  seções 8 e 9
7. Smoke test                                                   →  seção 11

## 1. Região do Postgres (opcional, decisão sua)

A função da Vercel roda por padrão em `iad1` (Washington, D.C.); o bucket do Railway foi criado em `iad`. Postgres na mesma região diminui a latência de cada consulta (o app faz várias por página). No Railway:

1. Abra o projeto `entrelinhas` → serviço **Postgres** → **Settings**.
2. Em **Region** (seção de deploy/regiões), escolha a região `iad` (US East, Virginia) e confirme. O Railway migra o volume; o serviço reinicia e pode ficar indisponível por alguns minutos.
3. Faça isso **antes** de gravar dados (com o banco ainda vazio, não há risco). Se o banco já tiver dados, tire um backup (seção 12) antes.

A região do bucket não muda depois de criado.

## 2. Habilitar acesso externo ao Postgres

A Vercel **não** enxerga a rede privada do Railway, então o app e os scripts usam o endereço público (TCP Proxy).

1. Serviço **Postgres** → **Settings** → **Networking** → **Public Networking**: gere o domínio TCP (Public Access). A variável `DATABASE_PUBLIC_URL` passa a existir na aba **Variables**.
2. Copie `DATABASE_PUBLIC_URL` (`postgresql://postgres:<senha>@<host>:<porta>/railway`). É o usuário **administrador do serviço** (`postgres`, superusuário): use-o **só** no `setup-db`, nunca na Vercel.
3. O tráfego por esse proxy conta como egress de rede do Railway (veja custo na seção 12).

O Postgres do Railway usa certificado **autoassinado**. Por isso o app e os scripts usam `DATABASE_SSL=require` / `PROD_DATABASE_SSL=require` (criptografa sem validar o certificado). **Não** coloque `?sslmode=require` na URL: o driver `pg` trata isso como "verificar certificado" e a conexão falharia (o código remove o `sslmode` da URL de qualquer forma).

## 3. `setup-db` (roles, banco, migrations, seed)

No seu terminal (o histórico do shell guarda o que você digita; use `HISTCONTROL=ignorespace` e um espaço antes do `export`, ou `unset` depois):

```bash
export PROD_DATABASE_URL_ADMIN='postgresql://postgres:<senha>@<host>:<porta>/railway'
pnpm prod:setup-db              # dry-run: lista roles, banco e passos pendentes
pnpm prod:setup-db --apply   # aplica (digite o host para confirmar)
```

O que faz, em ordem: cria as roles (`app_owner`, `anon`, `authenticated`, `service_role`, `app_authenticator`, `app_service`, `app_auth`; `service_role` tem `BYPASSRLS`, por isso precisa do superusuário), cria o banco `entrelinhas` (nome em `PROD_APP_DB`) com dono `app_owner`, aplica `db/compat.sql`, `db/auth.sql`, todas as migrations de `supabase/migrations/` e `supabase/seed.sql` (só as tags; os exemplos de categorias e série para desenvolvimento ficam em `supabase/seed.dev.sql`, que só o `pnpm db:reset` local aplica). As migrations rodam como `app_owner` (`SET ROLE`), como no ambiente local, e cada passo é registrado em `ops.applied_steps` (nome + checksum): rodar de novo só aplica o que falta, e **recusa** uma migration já aplicada que tenha mudado (nunca edite migration aplicada; crie uma nova).

**Senhas:** geradas pelo script (192 bits) só para os logins que ainda não existem e gravadas num arquivo de permissão `0600` em `~/.entrelinhas-prod/` (mude com `PROD_SECRETS_DIR`; dentro do repositório é recusado). O terminal mostra só o caminho do arquivo e as URLs com `<SENHA>`. Guarde o conteúdo no seu gerenciador de senhas; o script não repete as senhas. Para trocá-las depois: `--rotate-passwords` (e atualize a Vercel). O script testa o login de cada role nova antes de terminar.

No fim ele imprime as 3 URLs (sem senha) e a lista do que foi aplicado:

| Variável (Vercel) | Login | Uso |
| --- | --- | --- |
| `DATABASE_URL` | `app_auth` | Better Auth (só o schema `auth`) |
| `DATABASE_URL_APP` | `app_authenticator` | tráfego de usuárias, vira `anon`/`authenticated` por transação (RLS decide) |
| `DATABASE_URL_SERVICE` | `app_service` | só webhook de pagamento (ignora RLS) |

Extensões: nenhuma é necessária em produção (pgTAP é só dos testes locais).

## 4. Conta admin

```bash
export PROD_DATABASE_URL='<URL do app_auth, do arquivo de senhas>'            # DATABASE_URL
export PROD_DATABASE_URL_SERVICE='<URL do app_service, do arquivo de senhas>' # DATABASE_URL_SERVICE
export ADMIN_EMAIL='voce@exemplo.com'     # opcional (senão pergunta)
export ADMIN_BIRTH_DATE='1990-01-31'      # opcional (senão pergunta); precisa ser 18+
pnpm prod:seed-admin               # dry-run
pnpm prod:seed-admin --apply    # a senha é pedida SEM eco (ou ADMIN_PASSWORD; mínimo 12 caracteres)
```

Cria a conta pelo mesmo hash do login do app (`better-auth/crypto`), com data de nascimento e aceite dos termos, e promove `profiles.role = 'admin'`. Se a conta já existir, só garante o papel admin (não troca a senha). **Não** cria contas `@entrelinhas.test` (e recusa esse domínio).

## 5. Bucket de arquivos (Railway)

1. Projeto `entrelinhas` → **New** → **Bucket**; escolha a região `iad`. (A região não pode ser mudada depois.)
2. Abra o bucket → aba **Credentials**. Anote: **Endpoint** (ex.: `https://t3.storageapi.dev`), **Bucket** (nome S3, único globalmente; **não** é o nome exibido no Railway), **Region** (o que a aba mostrar; no exemplo da documentação é `auto`), **Access Key ID**, **Secret Access Key** e o estilo de URL.
3. O bucket é privado (o Railway não tem bucket público) e usa endereço *virtual-hosted* por padrão, ou seja `S3_FORCE_PATH_STYLE=false`. Se a aba Credentials disser *path-style* (buckets antigos), use `true`.
4. Um bucket só serve os três "buckets lógicos" do app, separados por prefixo da chave: `story-media/`, `covers/`, `character-avatars/`, `act-references/` (referências de pose dos atos, só admin, nunca pública) e `guided-media/` (Prazer Guiado: ilustrações dos atos, falas da narradora e músicas; só por URL assinada depois de `readable_guided_media`, Premium/admin, e a introdução para adulta sem Premium). Sem leitura pública: capas e fotos saem pela rota `/media/...` (que lê o bucket), e áudio/imagens de história e do Prazer Guiado só por URL assinada depois de o banco confirmar o acesso. O avatar da narradora do Prazer Guiado fica em `character-avatars/guia-<id>/` (público, como as fotos de personagem). **Configure CORS no bucket** (`GET`/`HEAD` a partir do domínio do site): a música da cena principal é baixada direto do bucket pelo navegador (Web Audio). Sem CORS ela cai num plano B (`<audio>` comum), que funciona no desktop e no Android, mas **no iPhone fica sem música**. Para conferir: `curl -I -H "Origin: https://<seu-site>" "<URL assinada da música>"` e procure `access-control-allow-origin`.

## Importar o conteúdo do Supabase local (ambiente antigo)

Só para quem ainda tem o conteúdo no Supabase local antigo (Docker `supabase_*_project-lovestory`) e precisa trazê-lo para o Postgres/S3 locais novos antes de rodar as seções 6 e 7. O script só LÊ o Supabase antigo e só escreve em destino local.

```bash
export LEGACY_DATABASE_URL='postgres://postgres:<senha local>@127.0.0.1:56322/postgres'
export LEGACY_SUPABASE_URL='http://127.0.0.1:56321'
export LEGACY_SUPABASE_SERVICE_KEY='<SUPABASE_SECRET_KEY do .env.local antigo>'   # chave de desenvolvimento local
# backup ANTES (fora do repositório): SQL do schema public e todos os objetos do Storage
docker exec supabase_db_project-lovestory pg_dump -U postgres -d postgres --schema=public --no-owner > ~/.entrelinhas-backup-supabase-local/public.sql
node scripts/prod/import-legacy-supabase.mjs --backup-dir=$HOME/.entrelinhas-backup-supabase-local
node scripts/prod/import-legacy-supabase.mjs            # dry-run (transação desfeita)
node scripts/prod/import-legacy-supabase.mjs --apply    # grava e confere (pede o host: 127.0.0.1)
```

Copia (UUIDs preservados, upsert idempotente) `tags`, `characters`, `character_members`, `stories` (inclui rascunhos), `categories`, `series`, `story_contents` (`sample` é recalculada), `story_assets`, `story_tags`, `story_characters`, `story_categories`, `series_stories` e `monthly_free_stories` (`created_by` vira NULL), o catálogo inteiro do Prazer Guiado (`guided_narrators`, `guided_acts`, `guided_lines`, `guided_music`, espelhado; `queue_id` vira NULL; rascunhos ficam invisíveis pelo RLS), e os arquivos referenciados (`covers/` — inclusive as capas de categorias e séries —, `story-media/`, `character-avatars/` — inclusive o avatar da narradora —, `guided-media/`) com a mesma chave do `lib/storage.ts`. Ignora pedaços temporários `tmp-*` e órfãos. **Não** copia perfis/contas, assinaturas, biblioteca, progresso, seguidas, `guided_sessions` nem `generation_jobs/steps`. Confere contagem e hash por tabela e que cada referência existe no S3 novo. Destino padrão: `LOCAL_DATABASE_URL_SERVICE` e `LOCAL_S3_*` (os mesmos de `copy-content`/`copy-files`).

## 6. Copiar o conteúdo do banco local

Pré-requisito: Postgres local no ar (`pnpm db:up`) com o conteúdo que você quer publicar.

```bash
export PROD_DATABASE_URL_SERVICE='<URL do app_service>'
pnpm prod:copy-content              # dry-run: roda tudo numa transação que é DESFEITA e mostra a conferência
pnpm prod:copy-content --apply   # grava (só confirma se contagem e hash de cada tabela baterem)
```

Copia `tags`, `characters`, `character_members`, `stories`, `categories`, `series`, `story_contents`, `story_assets`, `story_tags`, `story_characters`, `story_categories`, `series_stories` e `monthly_free_stories`, mantendo UUIDs, `status`, `publish_at` e `always_free`. Só histórias **publicadas** (e as personagens delas); `--include-drafts` leva também os rascunhos. Categorias e séries: só as **publicadas** (todas com `--include-drafts`); o dono de uma série entra no escopo de personagens, e os vínculos (`story_categories`, `series_stories`) só vão quando os dois lados estão no escopo (uma história em rascunho não leva a série dela junto). **Não** copia usuárias, perfis, sessões, assinaturas, biblioteca, progresso nem jobs/custos de geração. Se a origem não for o banco de desenvolvimento padrão, defina `LOCAL_DATABASE_URL_SERVICE`. É idempotente (pode rodar de novo; vínculos removidos na origem somem no destino).

## 7. Copiar os arquivos

```bash
export PROD_S3_ENDPOINT='https://t3.storageapi.dev'     # da aba Credentials
export PROD_S3_REGION='auto'                            # da aba Credentials
export PROD_S3_BUCKET='<nome do bucket S3>'
export PROD_S3_ACCESS_KEY_ID='...'
export PROD_S3_SECRET_ACCESS_KEY='...'
export PROD_S3_FORCE_PATH_STYLE=false
pnpm prod:copy-files              # dry-run: lista o que copiaria e os faltantes
pnpm prod:copy-files --apply   # copia e confere tamanho, MD5 e Content-Type
```

Copia **só** os arquivos referenciados pelo conteúdo (`stories.cover_path`, `stories.narration_path`, `story_assets.path`, `characters.avatar_path`). Origem padrão: o S3 local de desenvolvimento (`LOCAL_S3_*` para trocar). Termina com código 1 e lista os arquivos que o banco referencia mas o S3 local não tem. Resolva antes de divulgar (regerar ou remover a referência).

## 8. Variáveis de ambiente na Vercel

Projeto na Vercel → **Settings** → **Environment Variables**. Marque como **Sensitive** (valor invisível depois de salvo) tudo o que for segredo. Defina para **Production** (e **Preview**, se for usar).

| Variável | Valor / origem | Sensível |
| --- | --- | --- |
| `NEXT_PUBLIC_SITE_URL` | Endereço público da Vercel, com `https://` e sem barra final (ex.: `https://entrelinhas.vercel.app` ou o domínio próprio). É lida na hora do build/execução: redeploy ao mudar o domínio | não |
| `BETTER_AUTH_URL` | Igual a `NEXT_PUBLIC_SITE_URL` | não |
| `BETTER_AUTH_SECRET` | Gere com `openssl rand -base64 32` e guarde no gerenciador de senhas. Trocar invalida todas as sessões | **sim** |
| `DATABASE_URL` | URL do login `app_auth` (arquivo de senhas do `setup-db`), pelo **endereço público** (TCP Proxy), **sem** `sslmode` na URL | **sim** |
| `DATABASE_URL_APP` | URL do login `app_authenticator`, idem | **sim** |
| `DATABASE_URL_SERVICE` | URL do login `app_service`, idem | **sim** |
| `DATABASE_SSL` | `require` | não |
| `DATABASE_POOL_MAX` | Opcional. Padrão 5 (usuárias) e 2 (serviço) por instância; em serverless mantenha baixo (o Postgres do Railway tem limite de conexões) | não |
| `S3_ENDPOINT` | Endpoint da aba Credentials do bucket (ex.: `https://t3.storageapi.dev`) | não |
| `S3_REGION` | Region da aba Credentials (ex.: `auto`) | não |
| `S3_BUCKET` | Nome do bucket S3 (aba Credentials) | não |
| `S3_ACCESS_KEY_ID` | Aba Credentials | **sim** |
| `S3_SECRET_ACCESS_KEY` | Aba Credentials | **sim** |
| `S3_FORCE_PATH_STYLE` | `false` (Railway usa endereço virtual-hosted; `true` só se a aba Credentials disser path-style) | não |
| `TRUST_PROXY` | `true` (a Vercel sobrescreve os cabeçalhos de IP; sem isso o limite de tentativas não enxerga o IP) | não |
| `TRUSTED_IP_HEADER` | `x-real-ip` | não |
| `SIGNUPS_OPEN` | Novos cadastros. Não defina (ou deixe vazio) = **fechado**: a landing e `/cadastro` mostram "cadastros em breve" e a API de cadastro recusa; quem já tem conta continua entrando. Para reabrir: defina `true` e faça redeploy | não |
| `BILLING_PROVIDER` | `fake` **só em Preview**. Em **Production** o código **recusa** o provedor fake (`VERCEL_ENV=production`): a página de assinatura fica indisponível até existir um gateway real. Não force o fake em produção | não |
| `PREMIUM_PRICE_CENTS` | Preço do Premium em centavos (ex.: `1990`) | não |
| `VENICE_API_KEY` | Só se for gerar conteúdo **pela Vercel** (veja a seção 10; no MVP o recomendado é não colocar) | **sim** |
| `VENICE_TEXT_MODEL`, `VENICE_IMAGE_MODEL` (capa e avatares; vazio = `seedream-v5-5`), `VENICE_SCENE_IMAGE_MODEL` (cenas e modo ouvir; vazio = o Seedream mais barato, `seedream-v5-5`), `VENICE_INTIMATE_EDIT_MODEL` (cena de sexo a partir dos avatares; vazio = o Seedream de edição mais barato para o nº de imagens base), `VENICE_INTIMATE_IMAGE_MODEL` (cena de sexo gerada do zero; vazio = `seedream-v5-5`), `VENICE_IMAGE_FALLBACK_MODEL` / `VENICE_IMAGE_FALLBACK_EDIT_MODEL` (2ª opção se o Seedream borrar/bloquear/falhar; padrão `qwen-image-3-pro` / `qwen-image-3-pro-edit`), `VENICE_TTS_MODEL`, `VENICE_TTS_VOICE`, `VENICE_TTS_LANGUAGE`, `VENICE_TTS_CONCURRENCY`, `VENICE_TTS_CHARACTER_STYLE`, `VENICE_SFX_MODEL`, `VENICE_SFX_SECONDS`, `VENICE_MUSIC_MODEL`, `VENICE_MUSIC_SECONDS` | Opcionais; vazio = padrão do código. Só têm efeito com `VENICE_API_KEY` | não |

**NÃO coloque em produção:**

- `VENICE_BASE_URL`: deixe **vazio/ausente** (é só do mock local `scripts/mock-venice.mjs`; apontar para ele em produção desvia as chamadas de IA).
- `STORAGE_TEST_DRIVER`: nunca (o driver em memória é só de testes e o código o recusa com `NODE_ENV=production`).
- `SEED_SERVICE_DATABASE_URL`, `PROD_*`, `LOCAL_*`: são dos scripts, não do app.
- Qualquer URL `127.0.0.1`/`localhost`, a URL do usuário administrador `postgres` ou as senhas de desenvolvimento do `docker-compose.db.yml`.
- `?sslmode=` nas URLs do banco.

## 9. Deploy

1. Importe o repositório na Vercel (Framework: Next.js; comando de build `pnpm build`, padrão). Confira **Settings → Functions → Region** = `iad1` (padrão), a mesma região do Postgres/bucket.
2. Cadastre as variáveis (seção 8) **antes** do primeiro deploy.
3. **Deploy.** Para o domínio próprio, adicione-o em **Settings → Domains** e atualize `NEXT_PUBLIC_SITE_URL`/`BETTER_AUTH_URL`, depois faça redeploy.
4. O plano **Hobby** da Vercel não permite uso comercial: ao cobrar assinatura, mude para Pro.

## 10. Geração com IA e `maxDuration` (Vercel Hobby)

Fato conferido na documentação da Vercel (Functions, com Fluid compute, que vem ativado por padrão): no **Hobby**, a duração **padrão e máxima** de uma função é **300 s (5 min)**; no Pro o máximo é 800 s (e há um beta de até 30 min). O app já declara `export const maxDuration = 300` em `app/(app)/admin/gerar/[id]/page.tsx` (as server actions da geração rodam nessa rota), que é exatamente o teto do Hobby, então **não há nada a ajustar** nele. Cada passo da geração (parte do texto, lote de narração…) é uma chamada própria, retomável, e foi desenhado para caber em 300 s; a narração de histórias longas é dividida em lotes de até 30 trechos.

Limites que importam para o admin na Vercel:

- **Corpo de requisição das funções:** a Vercel limita o tamanho do corpo enviado a uma função (confira o valor atual em <https://vercel.com/docs/functions/limitations>; historicamente 4,5 MB). O `bodySizeLimit: "20mb"` do Next não o contorna. Upload manual de narração (MP3 grande) ou de imagem maior que isso, **pelo admin hospedado na Vercel, pode falhar**. A geração com IA não é afetada (o servidor grava no bucket direto, sem passar pelo corpo da requisição).
- Passos que passem de 300 s falham e são retomados pelo botão "Tentar de novo".

**Opção recomendada para o MVP: gerar localmente apontando para o banco e o bucket de produção** (a chave da Venice nunca vai para a Vercel):

1. Crie um arquivo `.env.production.local` **fora do repositório** ou exporte as variáveis no terminal: as 3 `DATABASE_URL*` e `DATABASE_SSL=require`, `S3_*` de produção, `BETTER_AUTH_SECRET`/URLs, `VENICE_API_KEY` real. (`.env*` é ignorado pelo Git, mas **não** use o `.env.local` do desenvolvimento para isso, para não misturar.)
2. `pnpm dev`, entre como admin em `/admin/gerar` e gere. O conteúdo nasce **rascunho** em produção; revise e publique pela interface hospedada (ou localmente).
3. Cuidado: enquanto essas variáveis estiverem exportadas, **o app local escreve na produção**. Volte ao `.env.local` de desenvolvimento ao terminar.

**Opção B: gerar pela Vercel.** Coloque `VENICE_API_KEY` (e os `VENICE_*_MODEL` desejados) como Sensitive. Riscos: a chave fica num serviço de terceiros e o gasto dispara a partir de qualquer sessão admin comprometida (o app só libera as ações para `profiles.role = 'admin'`, mas um admin invadido gasta seu saldo); as limitações de duração e de corpo acima; e custo de função. Se escolher esta, mantenha saldo baixo na Venice e uma única conta admin com senha forte.

Em ambos os casos, **não** defina `VENICE_BASE_URL`.

## 11. Smoke test depois do deploy

Abra o endereço da Vercel numa janela anônima e confira:

1. `/` carrega sem erro; o aviso/barreira de 18+ aparece.
2. **Cadastro:** crie uma conta de teste (data de nascimento 18+, aceite dos termos). Ao concluir, você entra logada. Uma data < 18 anos é recusada.
3. **Cookie seguro:** nas ferramentas do navegador (Application → Cookies), o cookie de sessão do Better Auth (`better-auth.session_token`, com prefixo `__Secure-` em https) está `Secure`, `HttpOnly`, `SameSite=Lax`. Se ele não tiver `Secure`, `BETTER_AUTH_URL`/`NEXT_PUBLIC_SITE_URL` estão errados (precisam ser `https://`).
4. **Logout e login:** saia e entre de novo; senha errada mostra "E-mail ou senha incorretos".
5. **Imagens públicas:** capas e fotos de personagem aparecem; teste direto `https://<site>/media/covers/<caminho-da-capa>` (200, `image/*`) e `https://<site>/media/story-media/qualquer` (deve ser **404/negado**: `story-media` nunca sai por `/media`).
6. **História com amostra:** logada como conta grátis, abra uma história que não seja "sempre grátis": aparece só o início (~25%), sem player de áudio. Uma história "sempre grátis" abre inteira, com áudio tocando (URL assinada que expira).
7. **Rota protegida:** deslogada, `/biblioteca` (ou `/admin`) redireciona para `/entrar`; como conta não admin, `/admin` é negado.
8. **Admin:** entre com a conta do `seed-admin`, abra `/admin` e confira as histórias copiadas (status e `publish_at` preservados).
9. **`/api/auth`:** `curl -i https://<site>/api/auth/get-session` responde 200 (`null` sem sessão), e um POST de login errado repetido muitas vezes termina em 429 (limite por IP funcionando; confira nos logs da Vercel que o IP não é vazio).
10. Logs da Vercel (Runtime Logs) sem erros de conexão (`ECONNREFUSED`, `self-signed certificate`, `too many connections`).

Problemas comuns: `self-signed certificate` → faltou `DATABASE_SSL=require` (ou há `sslmode` na URL); `password authentication failed` → URL de outro login/senha errada; assinatura mostrando erro em produção → é o fake billing bloqueado (seção 8).

## 12. Segurança, backups e custo

- **Segredos:** nunca commitar `.env*`; senhas em gerenciador de senhas; a pasta `~/.entrelinhas-prod/` é só sua. Revise quem tem acesso ao projeto Railway e à Vercel (2FA ligado).
- **Rotação:** `pnpm prod:setup-db --apply --rotate-passwords` gera senhas novas para os 3 logins (grava o arquivo `0600`); atualize as 3 `DATABASE_URL*` na Vercel e faça redeploy. Para o `BETTER_AUTH_SECRET`: trocar invalida as sessões (todas as pessoas precisam entrar de novo). Para o bucket: gere novas chaves na aba Credentials e atualize `S3_*`. A senha do `postgres` (administrador) é redefinida no Railway (Variables do serviço Postgres) e só serve para o `setup-db`.
- **Backups do Postgres (Railway):** serviço **Postgres** → aba **Backups** → marque as agendas. Opções do Railway: **diário** (a cada 24 h, retido por 6 dias), **semanal** (7 dias, retido por 27) e **mensal** (30 dias, retido por 89). Recomendado: diário + semanal. Também é possível backup manual antes de mudanças grandes (limitado a 50% do tamanho do volume). Restaurar: escolha o backup → **Restore** → revise em **Details** → **Deploy**. Atenção: apagar o volume apaga os backups, e a restauração só vale dentro do mesmo projeto/ambiente. Os backups **não** cobrem o bucket de arquivos (o Railway Bucket não tem versionamento): mantenha seu S3 local/arquivos de origem como cópia, ou refaça `copy-files` a partir deles.
- **Custo:** Railway → **Usage** (no painel do projeto/workspace) mostra consumo e estimativa. O bucket cobra US$ 0,015/GB-mês (operações S3 e egress do bucket são gratuitos; egress de serviço não é); o Postgres cobra CPU/RAM/volume e o egress pelo TCP Proxy. Acompanhe nos primeiros dias; defina um limite de gasto se o Railway oferecer. Vercel → **Usage** (Hobby tem cotas; ultrapassá-las pausa o projeto).
