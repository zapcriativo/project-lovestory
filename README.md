# Entrelinhas

Biblioteca de histórias completas para maiores de 18 anos, em português, com texto e narração, ligadas a personagens. Cada lançamento é agendado pelo admin. Web + PWA instalável.

**Stack:** Next.js 16 (App Router, TypeScript, Tailwind 4) · Vercel + Railway (Postgres com RLS e bucket S3 privado) · Better Auth (login) · Drizzle · Venice AI (geração no admin). Deploy: [`docs/deploy.md`](docs/deploy.md).

## Rodar localmente

Pré-requisitos: Node 22+, pnpm, Docker.

```bash
pnpm install
pnpm db:up           # sobe Postgres (127.0.0.1:56432) e S3 local (127.0.0.1:56900) em Docker
pnpm db:reset        # aplica roles, compat, auth, migrations e seed (só as tags; sem histórias de amostra)
cp .env.example .env.local   # use os valores locais comentados no .env.example (logins de desenvolvimento do docker-compose.db.yml)
pnpm seed:users      # cria as contas de teste (ver scripts/seed-users.mjs)
pnpm dev             # http://localhost:3100
```

- Banco: `psql` via `bash db/pg.sh psql` (container `entrelinhas_pg`); arquivos no S3 local, bucket `entrelinhas-media`.
- Novos cadastros ficam **fechados** por padrão (`SIGNUPS_OPEN` vazio): a UI mostra "em breve" e o servidor recusa o cadastro; login inalterado. Para abrir localmente, `SIGNUPS_OPEN=true` ao subir o `pnpm dev`; em produção, defina `true` na Vercel e faça redeploy. `seed:users` insere direto no banco e não depende da flag.
- Sem e-mail transacional: o login é e-mail + senha (Better Auth), sem confirmação por e-mail.

## Regras de negócio

As regras moram no banco (`supabase/migrations`, pasta herdada do início do projeto; hoje é Postgres puro), não só na interface:

| Regra | Onde |
| --- | --- |
| Cadastro só com 18+ e aceite dos termos | trigger `handle_new_user` |
| História visível quando publicada e `publish_at <= now()` (data e hora livres, horário de Brasília) | `story_is_released`, RLS em `stories` |
| Plano grátis (conta logada): **amostra** de toda história lançada, do início até ~25% do texto, cortada em fim de parágrafo, sem áudio | `story_sample_cut` (coluna gerada `story_contents.sample`), `story_sample()` |
| **Grátis do mês**: uma história por vez, numa janela início/fim (padrão: mês corrente em Brasília), completa (texto + áudio) para qualquer conta; fora da janela volta à amostra | `monthly_free_stories` (sem sobreposição), `is_free_now` |
| **Sempre grátis**: o admin liga/desliga por história (`setAlwaysFree`); lançada, fica completa (texto + áudio) para qualquer conta 18+, sem prazo | `stories.always_free`, `is_free_now` |
| Premium libera tudo; cancelada vale até o fim do período; expirada volta à amostra, com progresso salvo | `has_premium`, `story_access` |
| Texto completo, imagens e áudios só saem do banco com acesso completo | RLS em `story_contents`, `story_assets` e no bucket `story-media` (`can_read_story_media`) |
| Progresso (posição no texto completo + segundos ouvidos) por pessoa e história | `reading_progress` |

`story_access(story)` devolve `full`, `sample` ou `none`. `lib/access.ts` (`storyAccess`) espelha a regra só para decidir o que mostrar; `lib/story-text.ts` (`sampleCut`) espelha o corte da amostra (testes garantem que batem).

## Pagamento

`lib/billing/` define a interface `BillingProvider`. Hoje só existe o provedor **fake** (`BILLING_PROVIDER=fake`), que simula checkout, cancelamento e fim de período em `/assinatura`. Para um gateway real: implementar `BillingProvider` (checkout, cancelar, reativar e validar o webhook em `/api/billing/webhook/<provedor>`) e registrar em `lib/billing/index.ts`. Atenção: Stripe e vários gateways proíbem conteúdo erótico; confirme os termos antes.

## Admin

Contas com `profiles.role = 'admin'` veem `/admin`: criar/editar histórias e tags, editar o texto único (`/admin/historias/<id>/texto`, markdown simples com prévia e prévia da amostra grátis), enviar a narração e imagens/áudios de cena (`{{asset:<id>}}` no texto), agendar o lançamento (`publish_at`), marcar a grátis do mês (`setFreeMonth`/`unsetFreeMonth` em `lib/actions/admin.ts`) ou sempre grátis (`setAlwaysFree`), trocar vozes e renarrar (`lib/actions/voices.ts`) e gerar capas com a Venice AI (`VENICE_API_KEY`, opcional `VENICE_IMAGE_MODEL`, só capa e avatares). Publicar exige texto e data de lançamento.

Marcação do texto: parágrafos separados por linha em branco, `*itálico*`, `**negrito**`, `## subtítulo`, `---` para troca de cena.

### Personagens

Personagens são a entidade central do catálogo: uma personagem tem várias histórias, uma **origem** (país ISO-2, ex. `BR`, com rótulo e bandeira em `lib/format.ts`), idade **18+** (check no banco) e foto de perfil (bucket público `character-avatars`, upload ou 2 retratos 1:1 gerados na Venice). **Casal** é uma personagem `kind = 'couple'` com 2 membros individuais em `character_members` (herda as origens dos membros); filtrar por uma individual inclui as histórias dos casais dela, filtrar pelo casal mostra só as vinculadas a ele. Uma história pode reunir personagens de sagas diferentes (crossover) via `story_characters`.

- Leitoras só veem personagem **publicada** com ao menos uma história lançada (view `character_catalog`); rascunho é só do admin.
- Regras de acesso (amostra/grátis do mês/Premium) são por história.
- Na geração com IA o editor pode escolher até 4 personagens existentes (`generation_jobs.settings.castIds`): a IA recebe personalidade, aparência e as últimas histórias delas para manter a continuidade; as personagens novas que ela cria nascem como **rascunho** e ficam vinculadas à história.

### Gerar com IA (`/admin/gerar`)

O admin informa **tema**, **contexto do prompt**, **duração da narração** (3 a 60 min — a **intensa vai até 10 min**, `maxMinutesFor(intensity)` em `lib/ai/length.ts`, validado no formulário e na server action; convertida em palavras a **150 palavras/min**, `WORDS_PER_MINUTE` em `lib/story-text.ts`) e intensidade, e a Venice gera, em etapas:

**Atos e posições da cena íntima (`acts`).** `GenerationSettings.acts` é uma lista **ordenada** de ids do catálogo `lib/ai/acts.ts` (módulo puro, importável pelo formulário: `ACT_OPTIONS` = `{ id, label, group }`, grupos `oral` e `posicao`; sexo oral em ela / em ele / 69 e 11 posições). A `startGeneration` recebe o campo repetido `acts` do formulário, na ordem (máx. 6, `MAX_ACTS`; id desconhecido = erro "Ato ou posição inválido."); sem nenhum, sorteia o padrão (`defaultActs()`: 4 itens, **o 1º sempre sexo oral**, os outros 3 aleatórios sem repetir) e grava em `generation_jobs.settings.acts`. `normalizeActs(input)` valida, mantém a ordem e nunca devolve lista vazia. O **texto** percorre os atos na ordem (a escrita de cada parte recebe os seus: `actsForPart`), com o estilo da intensidade (`SCENE_STYLE` em `lib/ai/prompts.ts`): **leve** insinuado (elipse, sem baixo calão nem termo anatômico), **média** explícito moderado em vocabulário polido, **intensa** explícito e direto, coloquial do Brasil com baixo calão moderado, na sequência preliminares → atos → ritmo/mudança de posição → clímax. Consentimento claro e as `SAFETY_RULES` valem em todas. Só o TEXTO ganha detalhe: o `image_prompt`, os momentos da análise e os do modo ouvir são pedidos sem o ato nem o vocabulário, e tudo passa por `sanitizeIntimateScene` (que também remove o vocabulário dos atos, em inglês e português). As **poses** das imagens íntimas combinam com os atos (`ACTS[].poses`; a análise da cena devolve o ato de cada momento, gravado em `moments[].act` e `acts` no resultado de `intimate_scene`; sexo oral usa poses artísticas, nunca contato). Jobs e histórias antigas, sem `acts`, não mudam. A estimativa de custo não depende dos atos.

**Imagem que segue o texto.** Cada parte do texto devolve também `image_cast` (quem aparece), `image_outfit` (roupa conforme a passagem) e `image_place` (lugar, hora e luz do momento); os momentos do modo ouvir devolvem `characters`, `outfit` e `place`. `sceneImagePrompt` mostra só as personagens presentes (traços fixos do `visual`, que a bíblia não deve mais encher de roupa), a roupa e o lugar da passagem (valem mais que qualquer roupa citada no `visual`) e proíbe "roupa casual genérica"; sem a lista da IA, vale quem o trecho cita (`lib/ai/scene-look.ts`). Partes e momentos antigos sem esses campos continuam como antes.

1. **Bíblia** — título, subtítulo, sinopse, tags, personagens (todos 18+), roteiro em partes e descrição da capa. Na **intensa** a bíblia e a escrita seguem uma estrutura própria: abertura curta (~20%), cena de sexo longa no meio (~65%) e desfecho curto (~15%) (`INTENSA_ARC` em `lib/ai/length.ts`).
2. **Avatares das personagens** (com imagens ligadas): 1 retrato 1:1 de cada personagem **criada** por esta geração (as que já existiam não são tocadas), salvo em `character-avatars`.
3. **Capa** (3:4).
4. **Texto** em partes internas de até 1.500 palavras (`lib/ai/length.ts`), cada uma com o resumo e o final da anterior; as partes viram **um texto único**, com diálogos em travessão.
5. **Imagem de cena** (modelo `VENICE_SCENE_IMAGE_MODEL`, padrão `flux-2-pro`, `safe_mode` desligado; borrada duas vezes, o passo falha de forma recuperável; o mesmo vale para as cenas NÃO íntimas do modo ouvir; `flux-2-pro` também faz capa e avatares) inserida depois de ~40% do texto (fora da amostra grátis); na **intensa**, na abertura (~12% do texto, antes da cena de sexo, com um momento ainda sem intimidade física — a amostra nunca mostra mídia); em **todas as intensidades** (leve, média e intensa), uma **análise da cena íntima** (IA de texto, ~US$ 0,008: onde começa/termina a cena de sexo, quem participa, os momentos que viram imagem — cada um com uma **posição** do catálogo `lib/ai/poses.ts`, escolhida pela IA conforme o casal e o cenário e diferente das outras — e pontos de efeito sonoro) e, com imagens ligadas, a **imagem íntima do casal** (`story_assets.kind = 'intimate_image'`, erótica e artística, sem explícito, `safe_mode` desligado; mesmo acesso das outras mídias: só acesso completo). **Cena de sexo = Qwen primeiro:** `generateIntimateImage` (`lib/ai/intimate-image.ts`, usada pela cena principal e pelo modo ouvir) tenta o `qwen-edit-uncensored` (`VENICE_INTIMATE_EDIT_MODEL`, US$ 0,04, `/image/multi-edit` com os 2 avatares dos participantes ou `/image/edit` com 1; resposta binária PNG; prompt de até 1500 caracteres: `buildIntimateEditPrompt`, com as regras de segurança condensadas e a pose) e, sem avatar de algum participante, com erro/recusa (422) ou borrada duas vezes, cai no Seedream (`VENICE_INTIMATE_IMAGE_MODEL`, padrão `seedream-v4`, US$ 0,05, gera do zero). O resultado do passo registra o modelo de cada imagem (`images[].model`, `fallbacks`) e o custo soma o que foi cobrado nas duas tentativas; a estimativa conta o caso normal (Qwen). **Leve e média: 1 imagem**, no começo da cena; **intensa: 2 imagens** dentro da cena (1º e 2º terço, posições diferentes). Sempre depois da amostra grátis e longe da imagem suave; a posição no texto é o marcador `{{asset:id}}`, e o leitor recebe a lista ordenada em `getStoryReading().intimateImages`. Histórias antigas (1 imagem) continuam iguais. Imagem borrada pela Venice (`x-venice-is-blurred`) é refeita uma vez; borrada de novo, o passo falha e pode ser pulado (vale também para os avatares); **narração única** da história inteira em MP3 (em lotes de até 30 trechos por chamada, retomável; cada trecho é salvo assim que fica pronto e nunca é pedido de novo; um arquivo só no fim) e **som ambiente** em loop (fila assíncrona da Venice).

Tudo nasce como **rascunho** e sem data: revise, ajuste, defina o lançamento e publique. A página da geração dirige um passo por vez (funciona em serverless); se fechar, ao voltar ela continua. Em caso de erro: "Tentar de novo" (a narração continua dos trechos que faltam; o que já foi narrado e pago fica salvo) ou "Pular esta etapa" (avatares, imagem, narração e som podem ser pulados). Para renarrar uma história com outras vozes: `renarrateStory` cria uma geração só de narração; o áudio antigo só é trocado quando o novo fica pronto.

Regras fixas de segurança ficam no prompt de sistema (`lib/ai/prompts.ts`): só adultos, consentimento claro, sem pessoas reais. Modelos e voz são configuráveis no `.env.local` (`VENICE_TEXT_MODEL`, `VENICE_TTS_MODEL`, `VENICE_TTS_VOICE`, `VENICE_SFX_MODEL`…). Padrões: texto `deepseek-v4-1-flash-1017-uncensored`, imagem `flux-2-pro` (capa, avatares e cenas), cena de sexo `qwen-edit-uncensored` (fallback `seedream-v4`), voz **`tts-xai-v1`** (US$ 18,75/1M caracteres, ~US$ 0,17 por 10 min de história; 26 vozes, uma por personagem + narrador `ara`), som `elevenlabs-sound-effects-v2` (até 22 s, em loop). Alternativas de voz pelo `.env.local`: `tts-minimax-speech-02-hd` (15 vozes, US$ 125/1M) ou `tts-kokoro` (voz única, barata). O catálogo de vozes é por modelo (`lib/ai/voices.ts`); o banco aceita a união das listas (`is_known_voice`) e trocar de modelo não apaga as vozes escolhidas. Pausas: MiniMax usa `<#0.5#>`, xAI usa `[pause]`/`[long-pause]` (`lib/ai/narration.ts`). Efeitos da cena íntima (todas as intensidades, só com xAI): sons de **prazer** na voz de cada personagem, nunca no narrador, presos à fala dela no parágrafo ou como vocalização curta ("[breath] Ah…", "Hum… [moan]") — leve (até 5) e média (até 8) `breath`/`sigh`/`moan_soft` (gemido baixinho, dentro de `<soft>`), intensa (até 16) também `moan` (gemido pleno) (`lib/ai/intimate.ts`, `lib/ai/narration.ts`); o texto salvo e a amostra não mudam. Montagem da narração no xAI: cada pedido vem em WAV, tem o silêncio das pontas aparado (com fade curto), silêncios internos acima de 1,5 s encurtados, e recebe a pausa do plano (0,28 s troca de voz, 0,5 s parágrafo, 1,1 s entrada/saída da cena); o MP3 final é codificado em JS (`lib/audio/`, `@breezystack/lamejs`, sem ffmpeg). As falas das personagens vão em `<soft>` (`VENICE_TTS_CHARACTER_STYLE=plain` desliga). **Música da cena:** com o som ambiente ligado e cena íntima, a geração ganha o passo `music` (instrumental suave, `VENICE_MUSIC_MODEL`, padrão `sonilo-v1-1-music`, ~US$ 0,26 por 90 s), salvo como `story_assets.kind = 'music'` (mesmo acesso das outras mídias); o início/fim da cena (parágrafos e segundos) fica em `story_contents.main_scene` e chega ao leitor em `getStoryReading().mainScene`/`musicUrl`. Histórias já prontas: `generateSceneMusic(storyId)` (`lib/actions/ambient.ts`) estima os segundos sem renarrar. **Modo ouvir (imagens):** cada história precisa de ~1 imagem por minuto de narração (`round(minutos)`, mínimo 3, contando a de cena e as íntimas). Histórias novas com imagens e narração ganham o passo `listen_images` (antes da narração): uma chamada de texto escolhe os momentos (crescentes, espalhados, com espaçamento mínimo) e as imagens saem **quadradas 1:1** em lotes (cena no modelo de cena, `flux-2-pro`; íntima — só dentro da cena principal e só na média/intensa — pelo mesmo `generateIntimateImage` (Qwen a partir dos avatares, com fallback no Seedream) e com as MESMAS regras da imagem íntima, cada uma com uma posição diferente de todas as outras íntimas da história; fora da cena ou na leve o servidor converte para cena). Ficam em `story_assets.kind = 'listen_image'` (sem marcador no texto, mesmo acesso das outras mídias) e `story_contents.listen_plan` guarda o tempo de início de cada parágrafo (exato, medido na montagem da narração; ou estimado pelo tamanho do texto nas narrações antigas) e a lista de imagens; o leitor recebe tudo em `getStoryReading().listen`. **Falha no meio não perde o que ficou pronto:** os arquivos já gerados ficam em `generation_steps.result.generated` (índice do momento → arquivo; `moments` traz todos os momentos) e a mensagem diz "Geradas X de N imagens do modo ouvir; Y falhou". O admin escolhe tentar de novo (continua do que falta, sem pagar de novo), **salvar e continuar** (`saveAndContinueListenImages` em `lib/actions/generation.ts`: grava só as prontas com `commitListenImages`, mantém as `listen_image` antigas e dá o passo como concluído) ou **pular** (`skipFailedStep` também salva as prontas antes). Histórias publicadas só mudam pela ação de admin `generateListenImages(storyId)` (custo antes: `estimateListenImages(storyId)`, `lib/actions/listen.ts`). Amostras reais antes × depois (centavos, pasta fora do repo): `node --env-file=.env.local --experimental-strip-types scripts/audio-samples.mjs ~/Desktop/amostras --yes` (sem `--yes` só mostra o custo; `--music` inclui música). `MOCK_VENICE_BLUR="intimate:1,avatar:1,scene:1,edit:1"` faz o mock devolver borrados a 1ª imagem íntima gerada do zero, o 1º avatar, a 1ª cena e a 1ª edição do Qwen (`/image/edit` e `/image/multi-edit`, corpo binário + `x-venice-is-blurred`); `edit422:N` simula recusa nas N primeiras edições (99 = sempre; `POST /__mock/blur` com `{"spec":"..."}` troca em tempo de execução). Para testar sem gastar créditos: `node scripts/mock-venice.mjs` e `VENICE_API_KEY=mock` + `VENICE_BASE_URL=http://127.0.0.1:4555/api/v1` (`MOCK_VENICE_TTS_RPM=10 node scripts/mock-venice.mjs` simula o limite de requisições do TTS com 429 e cabeçalhos `x-ratelimit-*`).

**Limite de requisições da Venice (TTS).** Na conta paga o `tts-xai-v1` aceita **60 pedidos por minuto** (os limites por modelo estão em `GET /api/v1/api_keys/rate_limits`; as respostas trazem `x-ratelimit-limit-requests`, `x-ratelimit-remaining-requests` e `x-ratelimit-reset-requests`). Como cada fala de personagem vira um pedido, uma história de 15 min tem ~160 pedidos: a narração se pauta pelos cabeçalhos (espera a janela recomeçar em vez de levar 429), respeita `Retry-After` quando leva 429 e, sem pista, tenta de novo com backoff exponencial (~4 s, 10 s, 20 s, 40 s, 60 s; até 6 tentativas, só para 429/5xx/rede). `VENICE_TTS_CONCURRENCY` (padrão 2, de 1 a 4) define quantos pedidos de voz correm em paralelo. Regras em `lib/ai/tts-batch.ts`.

## Testes

```bash
pnpm test        # Vitest: amostra, acesso, duração→palavras, vozes, plano de narração, MP3
pnpm db:test     # pgTAP: cadastro 18+, amostra, grátis do mês, Premium, RLS, Storage e personagens
pnpm test:integration   # Vitest contra o Postgres e o S3 locais (login, withViewer, arquivos por perfil)
node --env-file=.env.local scripts/check-storage.mjs   # smoke test do Storage, sempre grátis/grátis do mês e amostra (contas de seed:users; cria e apaga os próprios dados)
pnpm typecheck && pnpm lint && pnpm build
```

## Produção

Vercel (app) + Railway (Postgres e bucket). Scripts em `scripts/prod/` (`pnpm prod:setup-db`, `prod:seed-admin`, `prod:copy-content`, `prod:copy-files`; todos em dry-run por padrão e só com credenciais por variável de ambiente) e passo a passo completo, com a tabela de variáveis da Vercel, em [`docs/deploy.md`](docs/deploy.md).

## Antes de lançar

- **Verificação de idade:** hoje é autodeclarada (data de nascimento + aceite). O ECA Digital (Lei 15.211/2025) exige mecanismo confiável; o campo `profiles.age_verification_status` já está pronto para um provedor marcar `verified`.
- **Gateway de pagamento** que aceite conteúdo adulto, e termos de uso da hospedagem.
- **Termos e privacidade** definitivos (a página `/termos` é provisória).
- Catálogo real: o seed não traz histórias; elas entram pelo gerador com IA ou pelo admin.
