# Entrelinhas

Biblioteca de novelinhas para maiores de 18 anos, em português, com um capítulo novo toda segunda às 19h (Brasília). Web + PWA instalável.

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
| Capítulo visível quando `publish_at <= now()` | `can_read_chapter` |
| Capítulo 1 é leitura livre para quem tem conta | `can_read_chapter` |
| Plano grátis: até 2 novelinhas grátis **em publicação**; a vaga volta quando sai o último capítulo | `follow_story`, `free_slots_used` |
| Novelinha grátis completa fica aberta | `can_read_chapter` |
| Premium libera tudo; cancelada vale até o fim do período; depois, cadeado com progresso salvo | `has_premium` |
| Texto, imagens e áudios só saem do banco para quem pode ler | RLS em `chapter_contents`, `chapter_assets` e no bucket `chapter-media` |

`lib/access.ts` espelha essas regras só para decidir o que mostrar na tela.

## Pagamento

`lib/billing/` define a interface `BillingProvider`. Hoje só existe o provedor **fake** (`BILLING_PROVIDER=fake`), que simula checkout, cancelamento e fim de período em `/assinatura`. Para um gateway real: implementar `BillingProvider` (checkout, cancelar, reativar e validar o webhook em `/api/billing/webhook/<provedor>`) e registrar em `lib/billing/index.ts`. Atenção: Stripe e vários gateways proíbem conteúdo erótico; confirme os termos antes.

## Admin

Contas com `profiles.role = 'admin'` veem `/admin`: criar/editar novelinhas e tags, editar capítulos (markdown simples com prévia), enviar narração e imagens/áudios de cena (`{{asset:<id>}}` no texto), agendar a temporada (estreia + segundas 19h) e gerar capas com a Venice AI (`VENICE_API_KEY`, opcional `VENICE_IMAGE_MODEL`).

Marcação do texto: parágrafos separados por linha em branco, `*itálico*`, `**negrito**`, `## subtítulo`, `---` para troca de cena.

### Gerar com IA (`/admin/gerar`)

O admin informa **tema** e **contexto do prompt** (mais nº de capítulos, palavras, plano e intensidade) e a Venice gera, em etapas:

1. **Bíblia** — título, subtítulo, sinopse, tags, personagens (todos 18+), roteiro por capítulo e descrição da capa.
2. **Capa** (3:4).
3. Para cada capítulo: **texto** (com resumo para manter a continuidade), **imagem** horizontal inserida no primeiro terço, **narração** em MP3 (em pedaços de até 4.000 caracteres) e **som ambiente** em loop (fila assíncrona da Venice).

Tudo nasce como **rascunho** e sem datas: revise, ajuste, defina a estreia, use "Agendar temporada" e publique. A página da geração dirige um passo por vez (funciona em serverless); se fechar, ao voltar ela continua. Em caso de erro: "Tentar de novo" ou "Pular esta etapa" (imagem, narração e som podem ser pulados).

Regras fixas de segurança ficam no prompt de sistema (`lib/ai/prompts.ts`): só adultos, consentimento claro, sem pessoas reais. Modelos e voz são configuráveis no `.env.local` (`VENICE_TEXT_MODEL`, `VENICE_TTS_MODEL`, `VENICE_TTS_VOICE`, `VENICE_SFX_MODEL`…). Padrões testados: texto `deepseek-v4-1-flash-1017-uncensored`, imagem `flux-2-pro`, voz `tts-kokoro` + `pf_dora` (pt-BR), som `elevenlabs-sound-effects-v2` (até 22 s, em loop). Uma novelinha de 2 capítulos com tudo ligado custou ~US$ 0,30. Para testar sem gastar créditos: `node scripts/mock-venice.mjs` e `VENICE_API_KEY=mock` + `VENICE_BASE_URL=http://127.0.0.1:4555/api/v1`.

## Testes

```bash
pnpm test        # Vitest: agenda, regras de acesso, parser do texto
pnpm db:test     # pgTAP: cadastro 18+, vagas, Premium, RLS (25 asserções)
node --env-file=.env.local scripts/check-storage.mjs   # smoke test do Storage
pnpm typecheck && pnpm lint && pnpm build
```

## Antes de lançar

- **Verificação de idade:** hoje é autodeclarada (data de nascimento + aceite). O ECA Digital (Lei 15.211/2025) exige mecanismo confiável; o campo `profiles.age_verification_status` já está pronto para um provedor marcar `verified`.
- **Gateway de pagamento** que aceite conteúdo adulto, e termos de uso da hospedagem.
- **Termos e privacidade** definitivos (a página `/termos` é provisória).
- Textos reais das novelinhas e capas (o seed traz textos de exemplo e capas provisórias em gradiente).
