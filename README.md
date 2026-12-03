# Entrelinhas

Biblioteca de histórias completas para maiores de 18 anos, em português, com texto e narração, ligadas a personagens. Cada lançamento é agendado pelo admin. Web + PWA instalável.

**Stack:** Next.js 16 (App Router, TypeScript, Tailwind 4) · Supabase (Auth, Postgres com RLS, Storage) · Venice AI (capas no admin).

## Rodar localmente

Pré-requisitos: Node 22+, pnpm, Docker.

```bash
pnpm install
pnpm db:start        # sobe o Supabase local (portas 563xx) e aplica migrations + seed
cp .env.example .env.local   # preencha com as chaves impressas pelo db:start
pnpm seed:users      # cria as contas de teste (ver scripts/seed-users.mjs)
pnpm dev             # http://localhost:3100
```

- Studio do banco: http://127.0.0.1:56323
- E-mails de teste (Mailpit): http://127.0.0.1:56324

## Regras de negócio

As regras moram no banco (`supabase/migrations`), não só na interface:

| Regra | Onde |
| --- | --- |
| Cadastro só com 18+ e aceite dos termos | trigger `handle_new_user` |
| História visível quando publicada e `publish_at <= now()` (data e hora livres, horário de Brasília) | `story_is_released`, RLS em `stories` |
| Plano grátis (conta logada): **amostra** de toda história lançada, do início até ~25% do texto, cortada em fim de parágrafo, sem áudio | `story_sample_cut` (coluna gerada `story_contents.sample`), `story_sample()` |
| **Grátis do mês**: uma história por vez, numa janela início/fim (padrão: mês corrente em Brasília), completa (texto + áudio) para qualquer conta; fora da janela volta à amostra | `monthly_free_stories` (sem sobreposição), `is_free_now` |
| Premium libera tudo; cancelada vale até o fim do período; expirada volta à amostra, com progresso salvo | `has_premium`, `story_access` |
| Texto completo, imagens e áudios só saem do banco com acesso completo | RLS em `story_contents`, `story_assets` e no bucket `story-media` (`can_read_story_media`) |
| Progresso (posição no texto completo + segundos ouvidos) por pessoa e história | `reading_progress` |

`story_access(story)` devolve `full`, `sample` ou `none`. `lib/access.ts` (`storyAccess`) espelha a regra só para decidir o que mostrar; `lib/story-text.ts` (`sampleCut`) espelha o corte da amostra (testes garantem que batem).

## Pagamento

`lib/billing/` define a interface `BillingProvider`. Hoje só existe o provedor **fake** (`BILLING_PROVIDER=fake`), que simula checkout, cancelamento e fim de período em `/assinatura`. Para um gateway real: implementar `BillingProvider` (checkout, cancelar, reativar e validar o webhook em `/api/billing/webhook/<provedor>`) e registrar em `lib/billing/index.ts`. Atenção: Stripe e vários gateways proíbem conteúdo erótico; confirme os termos antes.

## Admin

Contas com `profiles.role = 'admin'` veem `/admin`: criar/editar histórias e tags, editar o texto único (`/admin/historias/<id>/texto`, markdown simples com prévia e prévia da amostra grátis), enviar a narração e imagens/áudios de cena (`{{asset:<id>}}` no texto), agendar o lançamento (`publish_at`), marcar a grátis do mês (`setFreeMonth`/`unsetFreeMonth` em `lib/actions/admin.ts`), trocar vozes e renarrar (`lib/actions/voices.ts`) e gerar capas com a Venice AI (`VENICE_API_KEY`, opcional `VENICE_IMAGE_MODEL`). Publicar exige texto e data de lançamento.

Marcação do texto: parágrafos separados por linha em branco, `*itálico*`, `**negrito**`, `## subtítulo`, `---` para troca de cena.

### Personagens

Personagens são a entidade central do catálogo: uma personagem tem várias histórias, uma **origem** (país ISO-2, ex. `BR`, com rótulo e bandeira em `lib/format.ts`), idade **18+** (check no banco) e foto de perfil (bucket público `character-avatars`, upload ou 2 retratos 1:1 gerados na Venice). **Casal** é uma personagem `kind = 'couple'` com 2 membros individuais em `character_members` (herda as origens dos membros); filtrar por uma individual inclui as histórias dos casais dela, filtrar pelo casal mostra só as vinculadas a ele. Uma história pode reunir personagens de sagas diferentes (crossover) via `story_characters`.

- Leitoras só veem personagem **publicada** com ao menos uma história lançada (view `character_catalog`); rascunho é só do admin.
- Regras de acesso (amostra/grátis do mês/Premium) são por história.
- Na geração com IA o editor pode escolher até 4 personagens existentes (`generation_jobs.settings.castIds`): a IA recebe personalidade, aparência e as últimas histórias delas para manter a continuidade; as personagens novas que ela cria nascem como **rascunho** e ficam vinculadas à história.

### Gerar com IA (`/admin/gerar`)

O admin informa **tema**, **contexto do prompt**, **duração da narração** (5, 10, 15, 20 ou 30 min; convertida em palavras a **150 palavras/min**, `WORDS_PER_MINUTE` em `lib/story-text.ts`) e intensidade, e a Venice gera, em etapas:

1. **Bíblia** — título, subtítulo, sinopse, tags, personagens (todos 18+), roteiro em partes e descrição da capa.
2. **Capa** (3:4).
3. **Texto** em partes internas de até 1.500 palavras (`lib/ai/length.ts`), cada uma com o resumo e o final da anterior; as partes viram **um texto único**, com diálogos em travessão.
4. **Imagem de cena** inserida depois de ~40% do texto (fora da amostra grátis), **narração única** da história inteira em MP3 (em lotes de 12 pedidos por chamada, retomável; um arquivo só no fim) e **som ambiente** em loop (fila assíncrona da Venice).

Tudo nasce como **rascunho** e sem data: revise, ajuste, defina o lançamento e publique. A página da geração dirige um passo por vez (funciona em serverless); se fechar, ao voltar ela continua. Em caso de erro: "Tentar de novo" (a narração continua do lote em que parou) ou "Pular esta etapa" (imagem, narração e som podem ser pulados). Para renarrar uma história com outras vozes: `renarrateStory` cria uma geração só de narração; o áudio antigo só é trocado quando o novo fica pronto.

Regras fixas de segurança ficam no prompt de sistema (`lib/ai/prompts.ts`): só adultos, consentimento claro, sem pessoas reais. Modelos e voz são configuráveis no `.env.local` (`VENICE_TEXT_MODEL`, `VENICE_TTS_MODEL`, `VENICE_TTS_VOICE`, `VENICE_SFX_MODEL`…). Padrões: texto `deepseek-v4-1-flash-1017-uncensored`, imagem `flux-2-pro`, voz **`tts-xai-v1`** (US$ 18,75/1M caracteres, ~US$ 0,17 por 10 min de história; 26 vozes, uma por personagem + narrador `ara`), som `elevenlabs-sound-effects-v2` (até 22 s, em loop). Alternativas de voz pelo `.env.local`: `tts-minimax-speech-02-hd` (15 vozes, US$ 125/1M) ou `tts-kokoro` (voz única, barata). O catálogo de vozes é por modelo (`lib/ai/voices.ts`); o banco aceita a união das listas (`is_known_voice`) e trocar de modelo não apaga as vozes escolhidas. Pausas: MiniMax usa `<#0.5#>`, xAI usa `[pause]`/`[long-pause]` (`lib/ai/narration.ts`). Para testar sem gastar créditos: `node scripts/mock-venice.mjs` e `VENICE_API_KEY=mock` + `VENICE_BASE_URL=http://127.0.0.1:4555/api/v1`.

## Testes

```bash
pnpm test        # Vitest: amostra, acesso, duração→palavras, vozes, plano de narração, MP3
pnpm db:test     # pgTAP: cadastro 18+, amostra, grátis do mês, Premium, RLS, Storage e personagens
node --env-file=.env.local scripts/check-storage.mjs   # smoke test do Storage e da amostra (contas de seed:users)
pnpm typecheck && pnpm lint && pnpm build
```

## Antes de lançar

- **Verificação de idade:** hoje é autodeclarada (data de nascimento + aceite). O ECA Digital (Lei 15.211/2025) exige mecanismo confiável; o campo `profiles.age_verification_status` já está pronto para um provedor marcar `verified`.
- **Gateway de pagamento** que aceite conteúdo adulto, e termos de uso da hospedagem.
- **Termos e privacidade** definitivos (a página `/termos` é provisória).
- Textos reais das histórias e capas (o seed traz textos de exemplo e capas provisórias em gradiente).
