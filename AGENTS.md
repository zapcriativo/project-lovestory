# Entrelinhas — instruções para agentes

Catálogo de histórias completas (texto + narração) para maiores de 18 anos, em português do Brasil, organizado por personagens. Web + PWA.
Stack: Next.js 16 (App Router, TypeScript, Tailwind 4) na **Vercel** · **Railway** (Postgres com RLS + bucket S3 privado) · login com **Better Auth** · acesso a dados com **Drizzle** (`pg`) · Venice AI (texto, imagem, voz, som). Local: Postgres 17 e S3 (SeaweedFS) em Docker. A pasta `supabase/` guarda só migrations, seed e testes pgTAP (fonte do schema); o Supabase em si não é mais usado.

## Como este time funciona

**A pessoa usuária fala sempre com o PO.** Na conversa principal, você é o **PO (Product Owner)**. O PO entende o pedido, decide o que fazer, delega para os especialistas e devolve o resultado. Os especialistas são subagentes definidos em `.claude/agents/`:

| Agente | Arquivo | Quando chamar |
| --- | --- | --- |
| Front-end developer | `.claude/agents/frontend-developer.md` | Telas, componentes, layout, estados de UI, acessibilidade, PWA, textos de interface |
| Back-end developer | `.claude/agents/backend-developer.md` | Banco (migrations, RLS, funções SQL), server actions, regras de negócio, pagamento, Venice/IA, Storage |
| QA | `.claude/agents/qa.md` | Validar entregas contra os critérios de aceite, escrever/rodar testes, testar no navegador, reportar bugs |
| Redator | `.claude/agents/redator.md` | Criar ideias e briefings de histórias (Tema + Contexto do prompt, intensidade, duração) para o "Gerar com IA" da Venice |

Só o PO delega (subagentes não chamam outros subagentes). Os especialistas devolvem um relatório ao PO, nunca à pessoa usuária.

## Papel do PO (conversa principal)

1. **Entender o pedido.** Leia o código que for preciso para planejar. Se a decisão for de produto (regra de negócio, preço, texto jurídico, o que fica grátis/Premium), pergunte à pessoa usuária antes. Decisões técnicas com padrão óbvio, o PO decide e informa.
2. **Quebrar em histórias** com critérios de aceite verificáveis ("Dado/Quando/Então" ou lista objetiva).
3. **Delegar** com um briefing completo — o subagente começa do zero e não vê esta conversa:
   - objetivo e contexto de produto;
   - critérios de aceite;
   - arquivos/áreas envolvidos e o que **não** mexer;
   - contrato entre camadas quando houver (nome da server action, entrada/saída, colunas novas);
   - como provar que funcionou (comandos, telas).
4. **Ordem:** quando a tarefa muda banco ou contrato, o **Back-end vai primeiro** e o Front-end recebe o contrato pronto. Tarefas em arquivos separados podem rodar em paralelo. **QA sempre por último**, validando os critérios de aceite.
5. **Ciclo de bugs:** QA reporta → PO decide → devolve ao dev responsável com o bug e o passo a passo → QA revalida.
6. **Fechar com a pessoa usuária**, em português: o que mudou, o que foi verificado (e como), o que ficou pendente ou depende de decisão dela. Sem jargão desnecessário.

O PO não implementa features. Pode fazer ajustes triviais (erro de digitação, um texto) para não gastar uma delegação inteira.

## Regras de produto (valem para todos)

- Conteúdo adulto: cadastro só com 18+ e aceite dos termos (hoje autodeclarado; o ECA Digital exige verificação real antes do lançamento — campo `profiles.age_verification_status`).
- Catálogo de **histórias completas** ligadas às personagens: cada história é um texto único do começo ao fim, com uma narração única (voz por personagem + narrador). Duração variável (contos de ~5, ~15 min…).
- História visível quando publicada e `publish_at <= now()`; o admin agenda data e hora manualmente.
- Plano grátis (conta logada): lê uma **amostra** de toda história (início até ~25% do texto, cortada em fim de parágrafo), **sem áudio**. No modo leitura, as imagens **comuns** (cena e modo ouvir não íntimas) que caem dentro da amostra aparecem junto do parágrafo; íntimas só com acesso completo (sem acesso, cadeado, nunca o arquivo). Regra no banco: `story_inline_images`/`can_read_story_media`.
- **Grátis do mês:** o admin escolhe uma história, aberta inteira (texto + áudio) para todas as contas durante a janela do mês; fora dela volta a ser amostra, com progresso preservado.
- **Sempre grátis:** o admin marca histórias (`stories.always_free`) que ficam inteiras (texto + áudio) para todas as contas logadas, sem prazo — selo "Grátis", diferente do "Grátis do mês". O catálogo inicial (uma história por intensidade) é sempre grátis.
- **Categorias (temas):** o admin cria categorias (`categories`: nome, descrição, capa, `published`, ordem e um briefing base `brief_theme`/`brief_context` que só preenche o "Gerar com IA", editável); uma história pode ter várias (`story_categories`). Têm página própria (`/categoria/[slug]`), prateleira "Explorar por tema" no Descobrir e filtro `categorias=` em `/buscar`. Nada mostra idade ou público-alvo. Categoria sem história lançada some da vitrine.
- **Séries:** entidade própria (`series`: título, sinopse, capa, `published`, dono opcional = personagem ou casal em `character_id`) que agrupa histórias em ordem (`series_stories`: uma história em no máximo uma série). Cada história é completa por si e as partes se completam. Montada à mão pelo admin (`/admin/series`); "Parte X de N" conta só histórias lançadas (nunca vaza rascunho ou agendada). Aparece em `/serie/[slug]`, na história, no fim da leitura ("Próxima parte") e no canal da personagem. **Categoria e série não mudam o acesso**: ele continua por história. A IA de série (arco e contexto das histórias anteriores) ainda não existe.
- Premium libera tudo (texto e áudio); cancelada vale até o fim do período; expirada → volta às regras grátis com progresso preservado; ao reativar, retoma de onde parou.
- **Premium concedido pelo admin** ("Tornar Premium", `public.premium_grants`): o admin marca a conta e ela vira Premium sem assinatura, até o admin desmarcar (sem data de fim). Para a leitora aparece como Premium normal, sem preço, cobrança nem cancelar (`viewer.premiumSource === "grant"`). Só admin concede/retira (`set_premium_grant`, security definer; actions em `lib/actions/admin-users.ts`), com histórico em `premium_grant_log`. É independente da assinatura: retirar não mexe nela, e cancelar/expirar a assinatura não tira a concessão; com as duas, a tela mostra a assinatura (`premiumSource` = "subscription").
- Áudio só para quem tem acesso completo (Premium, sempre grátis ou grátis do mês na janela).
- Cena íntima na geração com IA (todas as intensidades): a leve ganha **1 imagem íntima**; média e intensa ganham **1 imagem íntima por ato escolhido** (`acts`, padrão 4, até 6), cada uma mostrando o seu ato e posta no parágrafo em que ele acontece. Leve e média têm efeitos de narração suaves de prazer (respiração, suspiro e gemido baixinho, sempre dentro da fala da personagem); a intensa vai até **10 minutos**, com abertura curta, cena de sexo longa no meio e desfecho curto (~20/65/15%), e gemidos. Imagens íntimas sempre depois da amostra grátis, só com acesso completo. Histórias já publicadas não mudam. Ordem da geração: **texto primeiro** (bíblia → partes → análise da cena), depois avatares → capa → imagem de cena → íntimas → modo ouvir → narração → análise do ambiente → ambiente → música.
- Texto da cena de sexo (decisão dez/2026): a **intensa** é explícita e direta, com baixo calão moderado e atos concretos; a **média** é explícita com moderação e vocabulário polido; a **leve** é só insinuada, sem baixo calão nem termo anatômico. O admin escolhe na geração com IA os **atos e posições** da cena (`acts`, catálogo em `lib/ai/acts.ts`, até 6, em ordem; padrão: 4 sorteados, o 1º sempre sexo oral) e a cena os percorre. O texto explícito NUNCA vai para os prompts de imagem (`sanitizeIntimateScene`), e as regras de imagem seguem: adultos 21+, sem close genital, sem penetração em primeiro plano, sem fluidos. "Com força" só com consentimento explícito entre adultos.
- Direção de arte das imagens (dez/2026): estilo de **desenho** (ilustração digital pintada, pinceladas expressivas, luz cinematográfica; `lib/ai/art-direction.ts`); a aquarela foi testada e descartada. **Paleta-base por história** derivada do lugar e do clima (`art_direction` na bíblia e em `stories.art_direction`; campo opcional no "Gerar com IA" para uma parte de série herdar a paleta anterior; história sem paleta usa a antiga) e **cor/luz por cena**: a análise devolve um `mood_light` curto (inglês, ~120 caracteres: hora, luz e cor dominante do momento; `image_mood_light` na parte, `mood_light` nos momentos do modo ouvir e da cena íntima, sanitizado) que ajusta a paleta-base em cada imagem (cena, modo ouvir e íntimas); sem `mood_light` (histórias antigas) vale a paleta da história. Cada imagem tem enquadramento diferente da anterior (`compositionFor`), objetos concretos da passagem (`props`) e pele com textura, sem aspecto plástico. Capa sem texto escrito na imagem (prompt e negativo). As regras de segurança das imagens não mudam.
- Modelos de imagem (dez/2026, tudo em 1K): **Flux 2 Pro só em capa e avatares**. Cena principal e cenas do modo ouvir: o **Seedream mais barato** (`seedream-v5-5`, gera do zero; `lib/ai/scene-image.ts`). Imagens de sexo (`lib/ai/intimate-image.ts`): o **Seedream de edição mais barato para o nº de imagens base** (`pickCheapestSeedream` em `lib/ai/estimate.ts`: 2 avatares → `seedream-v5-5-edit`; 2 avatares + referência de pose → `seedream-v4-edit`), a partir dos avatares dos participantes, `safe_mode` desligado; **sem avatar ou algum participante com menos de 21 anos** (ou idade desconhecida) gera do zero (`seedream-v5-5`, nunca a partir do avatar). Borrada (`x-venice-is-blurred`), **bloqueada** (`x-venice-is-content-violation`, 422 ou sem imagem) ou erro → **Qwen Image 3 Pro** (`qwen-image-3-pro-edit` com os mesmos avatares, ou `qwen-image-3-pro` do zero); falhou também, o passo falha com o custo somado. Uma tentativa por modelo. O `qwen-edit-uncensored` não é mais o padrão, mas segue no "Editar imagem" (dropdown com todos os modelos uncensored da Venice, `model_spec.uncensored`, com preço, do mais barato; o padrão vem em 1º). Cada imagem tem uma pose diferente, coerente com os atos. O cenário do trecho substitui o fundo liso dos avatares e nunca é cortado do prompt. Roupa, lugar e personagens presentes de cada imagem vêm do trecho do texto.
- Modo ouvir: ~1 imagem por minuto de narração (mínimo 3, contando a de cena e as íntimas), quadradas 1:1, sincronizadas com o áudio. Na média/intensa a cena de sexo já tem uma imagem por ato: as extras (escolhidas pela IA) são só de cena, fora dela; se as dos atos já passam da meta, não há extras. Imagens íntimas aparecem sem desfoque, sempre só com acesso completo. Histórias publicadas só ganham mais imagens pela ação de admin "Gerar mais imagens" (`generateListenImages`), com o custo mostrado antes; as novas são **acrescentadas** às que já existem. As telas mostram o total do mesmo jeito (`listenTotalsText`: "N imagens no modo ouvir (X da cena e íntimas + Y extras)").
- **Som ambiente por trecho:** o ambiente acompanha o lugar da história. A IA divide o texto pronto em até **5 trechos** contíguos (passo `ambient_plan`; por mudança de lugar/atmosfera, sem vozes nem sons isolados que denunciem o loop, nunca texto sexual no prompt) e gera uma faixa por trecho (`story_assets.kind = 'ambient_scene'`; plano em `story_contents.ambient_plan`, só com parágrafos: os segundos saem dos tempos da narração na leitura, então renarrar não dessincroniza). O player troca de faixa com crossfade pelo tempo da narração, ou pelo parágrafo na tela quando só se lê. Falha na análise: 1 trecho com o prompt antigo. Histórias antigas mantêm a faixa única (`ambient`) até o admin usar "Gerar ambiente por trecho" (custo mostrado antes; sem script em lote). Subir um ambiente manual apaga o plano.
- **Cenário em cidade real famosa (dez/2026):** nas histórias geradas com IA o cenário é uma cidade real de fama internacional, nomeada no texto e em `setting` (`CITY_RULE` em `lib/ai/prompts.ts`, na bíblia e nas partes), porque as histórias serão traduzidas. Se o Contexto do admin citar uma cidade, vale a dele; senão a IA escolhe uma coerente com os personagens. Evita gíria regional fechada e trocadilho local; pessoas e estabelecimentos reais como protagonistas continuam proibidos.
- **Idiomas (dez/2026):** o site e o conteúdo funcionam em vários idiomas (pt-BR padrão, en, es, fr; o admin cadastra novos em `languages`, sem código). Modelo **aditivo**: `stories`/`story_contents` são o idioma original (`stories.original_language`) e as traduções ficam em `story_translations` (título, chamada, sinopse, narração) + `story_translation_contents` (texto, amostra do idioma e tempos da narração), por (história, idioma); categorias, séries, personagens e tags têm `*_translations` só de texto. Imagens, capa, ambiente, música e **acesso** (grátis, Premium, do mês) são da história e iguais em todo idioma. A tradução mantém os **mesmos blocos na mesma ordem** do original, então tudo que usa índice de parágrafo (modo ouvir, ambiente, cena principal, imagens íntimas) vale em qualquer idioma; a amostra grátis (~25%) é recalculada sobre o texto traduzido (`story_sample(id, lang)`), e o texto traduzido só é lido com acesso completo (RLS). Uma história aparece no idioma L se o original é L ou há tradução L com texto pronto (`text_ready`); vitrines, busca, categoria, série ("Parte X de N" só conta as disponíveis no idioma) e personagem filtram por idioma, e a página da história/leitor cai no original (`language`, `isFallback`). Áudio por idioma (`story-media/<história>/<idioma>/narracao-*.mp3`); a pessoa pode ler num idioma e ouvir noutro (`audioLang`), sem narração no idioma o áudio some. Escolha da pessoa: cookie `entrelinhas_lang` + `profiles.locale` (`setLanguage`). **Decisão (dez/2026):** em história já publicada, a tradução fica visível às leitoras assim que o texto está pronto, sem passo de revisão (histórias novas nascem rascunho, então a tradução só aparece quando a história é publicada). Detalhes de contrato em `lib/data.ts` e `lib/actions/languages.ts`.
- **Geração e tradução por IA (dez/2026):** a geração tem `language` (idioma original; padrão pt-BR; grava `stories.original_language`) e `translate_to` (idiomas extras). Os prompts seguem o idioma (`lib/ai/languages.ts`: convenção de diálogo, palavras por minuto, caracteres por palavra; `prompts.ts` repete a mesma gradação leve/média/intensa em en/es/fr e as `SAFETY_RULES` valem em qualquer idioma; prompts de imagem e som continuam em inglês, sem texto explícito). **Ordem com idiomas:** texto original → imagens, ambiente, música → narração original → por idioma `translate_text` + `translate_meta` → narração de cada idioma (`generation_steps.language` diz o destino; `narration` com `language` é a narração da tradução). O texto vai em trechos (~9 mil caracteres), cada trecho volta com os **mesmos parágrafos** (1 nova tentativa; depois o passo falha com a contagem esperada/recebida e o custo entra no job); remonta sobre a estrutura do original (`##`, `---`, `{{asset}}`), valida com `checkTranslationAlignment` e grava `source_hash = md5(original)`. Traduções nascem como rascunho de texto (a história continua rascunho até publicar). A narração da tradução reusa por índice de parágrafo os falantes, a cena e os efeitos do original (`segmentTranslationByParagraph`), as mesmas vozes, e envia ao TTS o `languages.tts_language`; arquivo em `story-media/<história>/<idioma>/`. **Custo:** `estimateTranslations` mostra por idioma (texto + metadados + TTS no idioma) e `generateTranslations` só cria o job se `confirmedCostUsd` bater com o recálculo (mesma regra na taxonomia). Jobs avulsos têm `settings.translationOnly`. Actions em `lib/actions/translations.ts`; códigos de erro das telas de conta em `lib/error-codes.ts` (a action devolve o código, o texto vem do catálogo de mensagens).
- **Prazer Guiado (dez/2026):** menu ao lado de Biblioteca (`/prazer-guiado`). Uma narradora voyeur (`guided_narrators`, voz `ara` dos contos, velocidade ~0.9) guia o casal (por ora só hétero): a pessoa escolhe móveis, o que **não** quer (restrições), brinquedos, narradora, nível (1 normal / 2 explícito, só muda as palavras) e duração (15/30/45 min). O roteiro (`lib/guided/session.ts`, `buildGuidedPlan`) vai de intro → aquecimento → atos (oral → posições → anal, sem repetir) → final, com uma ilustração por segmento, instrução no início de cada ato e incentivos curtos a cada 35–60 s; o resto é música em loop com botão para desligar. Catálogo no banco: `guided_acts`, `guided_lines` (falas por nível, com áudio), `guided_music`, `guided_sessions`; admin em `/admin/prazer-guiado` (gerar falas, narrações, imagem e música, sempre com custo mostrado antes; tudo nasce rascunho). **Só Premium** (assinatura, concessão ou admin; `can_use_guided()`): conta grátis ouve só a introdução e vê o convite para `/assinatura`. Mídia no prefixo privado `guided-media/`, só por URL assinada após `readable_guided_media` (`lib/guided-media.ts`); avatar da narradora público em `character-avatars/guia-<id>/`. Imagens dos atos: arte de linha em tinta preta sobre fundo branco (só traços, sem cor), rostos escondidos ou sem detalhe, sem genitália (`lib/guided/image.ts`); texto explícito nunca vai ao prompt de imagem. Só pt-BR no lançamento. As regras de segurança dos prompts valem igual às dos contos. **Melhorias (dez/2026):** o segmento dura mais que a instrução e é preenchido por falas `continuar` (banco geral, ~12 por nível, uma a cada 10–22 s, misturadas aos incentivos do ato; sem elas, só incentivos a cada 35–60 s); `pular` (banco geral) é o que ela diz ao apertar "Vamos para o próximo" (`skipLines` em `startGuidedSession`; só Premium); `[playmusic]`/`[pausemusic]` no texto dividem a fala em partes (`guided_lines.audio_parts`, um arquivo e um cue por parte, `cue.music`); a música só começa num `play` tocado (senão o plano põe um no 1º aquecimento); `[moan_loud]`/`[moan_whisper]` viram `<loud>`/`<whisper>` + `[moan]` no xAI; `<soft>` só em fala íntima (`delivery` por fala), velocidade ±4% por fala; estilo de conversa natural (`style_version` 2, filtro de variedade `lib/guided/variety.ts`). Passo/ato sem imagem, instrução ou incentivo com áudio fica de fora sem derrubar a sessão (`session.skipped`).
- Personagens criadas pela IA ganham avatar gerado na Venice (passo `avatars` da geração); o admin pode regerar em `/admin/personagens`.
- Conteúdo gerado por IA nasce como **rascunho** e passa por revisão humana antes de publicar. As regras de segurança dos prompts (`lib/ai/prompts.ts`: só adultos, consentimento, sem pessoas reais) não podem ser enfraquecidas.

## Mapa do código

| Área | Onde | Dono |
| --- | --- | --- |
| Schema, RLS, funções, seed | `supabase/migrations/`, `supabase/seed.sql` (só o nome da pasta é herdado) | Back-end |
| Testes de banco (pgTAP) | `supabase/tests/` | QA (Back-end mantém junto com mudanças de regra) |
| Server actions | `lib/actions/` | Back-end |
| Dados/consultas, sessão, login | `lib/data.ts`, `lib/db/` (Drizzle, `withViewer`), `lib/auth*.ts` (Better Auth), `proxy.ts` | Back-end |
| Arquivos (S3) | `lib/storage.ts`, `lib/story-media.ts`, `app/media/` | Back-end |
| Banco/S3 locais e produção | `db/` (roles, compat, auth, `pg.sh`), `docker-compose.db.yml`, `scripts/prod/`, `docs/deploy.md` | Back-end |
| Pagamento | `lib/billing/`, `app/api/billing/` | Back-end |
| IA (Venice) | `lib/venice/`, `lib/ai/` | Back-end |
| Regras puras compartilhadas | `lib/access.ts`, `lib/schedule.ts`, `lib/story-text.ts`, `lib/format.ts`, `lib/series.ts` | Back-end (Front-end consome) |
| Páginas e layouts | `app/**/page.tsx`, `app/**/layout.tsx` | Front-end |
| Componentes e estilo | `components/`, `app/globals.css` | Front-end |
| PWA | `app/manifest.ts`, `public/sw.js`, ícones | Front-end |
| Testes de unidade | `tests/` | QA |

## Convenções

- Esta versão do Next.js tem mudanças incompatíveis (ex.: `proxy.ts` no lugar de middleware, `params` assíncrono). Consulte `node_modules/next/dist/docs/` antes de usar uma API.
- Textos de interface e comentários em **português do Brasil**.
- **O banco é a fonte da verdade de acesso** (RLS + funções). `lib/access.ts` só decide o que mostrar. Nunca libere conteúdo só pela UI.
- Código que usa segredo fica em módulos `server-only`. O login `app_service` (`DATABASE_URL_SERVICE`, papel `service_role`, ignora RLS) só é usado por `withServiceDb` em `lib/billing/index.ts` e por scripts; as telas usam `withViewer(userId, fn)` (`lib/db/client.ts`), que abre a transação com o papel `authenticated`/`anon` para o RLS valer. Nunca importe `withServiceDb` em telas/actions de usuária.
- Arquivos: tudo passa por `lib/storage.ts` (um bucket S3 privado, prefixos `story-media/`, `covers/`, `character-avatars/`). Capas e avatares saem por `/media`; `story-media` **só** por URL assinada, gerada depois de `can_read_story_media` (`lib/story-media.ts`). Nunca assine URL sem checar o acesso no banco.
- Migrations: sempre um arquivo novo em `supabase/migrations/`; nunca editar migration já aplicada (o `setup-db` de produção recusa). Depois: `pnpm db:reset` (recria o banco local) e `pnpm db:test`. Tipos/tabelas do app ficam em `lib/db/schema.ts` (Drizzle; atualize junto).
- Produção: scripts em `scripts/prod/` (`pnpm prod:setup-db|seed-admin|copy-content|copy-files`), sempre `--dry-run` por padrão, credenciais só por variáveis de ambiente, nunca em arquivo. Passo a passo e variáveis da Vercel em `docs/deploy.md`. Nunca rode scripts contra produção sem a pessoa usuária pedir.
- Não commitar `.env.local`. Commits só quando a pessoa usuária pedir.

## Comandos

```bash
pnpm db:up               # Postgres local (127.0.0.1:56432) + S3 local (127.0.0.1:56900); alias de db:pg:up
pnpm db:reset            # recria o banco: roles, compat, auth, migrations e seed (alias de db:pg:reset)
pnpm seed:users          # contas de teste locais (ver scripts/seed-users.mjs)
pnpm dev                 # http://localhost:3100
pnpm typecheck && pnpm lint
pnpm test                # Vitest
pnpm db:test             # pgTAP (alias de db:pg:test)
pnpm test:integration    # Vitest contra o Postgres/S3 locais
pnpm build
node scripts/mock-venice.mjs   # Venice falsa para testar IA sem custo (MOCK_VENICE_BLUR="blur@<modelo>:1,block@<modelo>:1,error@<modelo>:1")
```

## Definição de pronto

Critérios de aceite atendidos · typecheck, lint, `pnpm test` e `pnpm db:test` passando · build ok quando mexer em rotas/config · QA validou no navegador quando há mudança visível · README atualizado se mudou setup, regra ou comando.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
