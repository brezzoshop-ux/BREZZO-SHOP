# Arquitetura do Sistema — Brezzo Shop

## 1. Visão geral

A Brezzo Shop é um **monólito modular em Next.js (App Router)** com PostgreSQL. Um único deploy serve a vitrine, o painel administrativo, as APIs internas, os feeds e os webhooks. Tarefas demoradas (sincronizar estoque, enviar eventos server-side, disparar WhatsApp) rodam em um **worker** separado que lê filas no próprio PostgreSQL. Começar monólito reduz custo e complexidade; os módulos já ficam separados por pasta para virarem serviços próprios só se o volume exigir.

```mermaid
flowchart LR
  subgraph Fornecedores["Fornecedores nacionais"]
    F1[API / planilha / hub do fornecedor]
  end

  subgraph Brezzo["Brezzo Shop (Next.js + PostgreSQL)"]
    IMP[Importador de catálogo]
    IA[Motor de IA<br/>Groq → OpenAI reserva]
    PREC[Precificação multicanal]
    TRAVA[Trava de estoque]
    LOJA[Vitrine mobile-first<br/>+ checkout Mercado Pago]
    CHAT[Vendedor virtual 24h]
    FEED[Feeds XML<br/>Google / Meta / TikTok]
    TRACK[Rastreamento<br/>Pixel + CAPI + Events API + GA4]
    REC[Recuperação de carrinho<br/>e Pix pendente]
    HUBAPI[API de integração do hub]
    DB[(PostgreSQL)]
    WK[[Worker / filas]]
  end

  subgraph Externos["Canais e serviços"]
    GMC[Google Merchant Center]
    META[Meta Commerce Manager]
    TT[TikTok Business Center]
    MP[Mercado Pago]
    WA[WhatsApp Cloud API]
    HUB[Hub/ERP<br/>Bling · Tiny · Magis5]
    MKT[TikTok Shop · Shopee<br/>Amazon · Mercado Livre]
  end

  F1 -->|estoque + custo| IMP --> DB
  IMP --> IA -->|título, descrição, SEO, roteiros| DB
  DB --> PREC -->|preço por canal| DB
  DB --> TRAVA -->|estoque publicado / pausa| DB
  DB --> LOJA
  LOJA --> MP -->|webhook pagamento| DB
  LOJA --> CHAT --> IA
  LOJA --> TRACK
  DB --> FEED --> GMC & META & TT
  WK --> REC --> WA
  WK --> TRACK
  DB <--> HUBAPI <--> HUB <--> MKT
  HUB -->|pedidos, etiquetas, rastreio| HUBAPI
```

## 2. Fluxo de dados, passo a passo

### 2.1 Entrada de produto (fornecedor → loja)
1. O **Importador** recebe o produto do fornecedor (API, planilha CSV ou hub) com custo, variações e estoque real.
2. O produto entra como `rascunho`. As imagens são baixadas, convertidas para WebP/AVIF e enviadas ao S3/R2 com CDN.
3. O **Motor de IA** gera título SEO, descrição, meta-tags, palavras-chave, 3 roteiros virais, legenda e hashtags. Tudo fica em `conteudos_ia` como versão, aguardando aprovação (ou é aplicado direto com `?aplicar=true`).
4. A **Precificação** calcula o preço de cada canal a partir do custo e grava em `precos_canal`.
5. A **Trava de estoque** calcula o `estoque_publicado`. Com o produto aprovado, o status vira `ativo`.

### 2.2 Atualização contínua (a cada 15–30 min)
- O worker consulta o fornecedor → atualiza `estoque_fornecedor` e `custo_fornecedor`.
- Recalcula a trava. Se o estoque cair abaixo do mínimo, marca `anuncios_canal.status = pausado_estoque` e envia estoque 0 ao hub.
- Se o custo mudar, recalcula os preços e avisa no painel quando a margem cair abaixo do alvo.
- Os feeds são **dinâmicos**: Google, Meta e TikTok leem sempre o estado atual, sem arquivo para regerar.

### 2.3 Venda na loja própria
Tráfego (TikTok/Reels/Google) → página do produto (evento `ViewContent`) → carrinho (`AddToCart`) → checkout (`InitiateCheckout`) → **antifraude** (aprovar / revisar / recusar) → Mercado Pago → webhook **assinado** aprovado → pedido `pago` (`Purchase` com valor em BRL). Pedido em revisão só segue para o fornecedor depois de aprovado no painel.
- Cada evento recebe um `event_id` único, usado **no pixel do navegador e na API server-side**, para Meta e TikTok deduplicarem.
- O pedido pago é enviado ao fornecedor (dropshipping) e ao hub para emissão de nota e etiqueta.

### 2.4 Venda em marketplace
Marketplace → hub (Bling/Tiny/Magis5) → webhook para `/api/hub/webhooks` → pedido criado com `canal` e `id_externo` → baixa no estoque publicado de todos os canais → pedido ao fornecedor → rastreio volta pelo hub para o marketplace.

### 2.5 Recuperação
- Carrinho sem atividade há 30 min com WhatsApp e consentimento (LGPD) → vira `abandonado` → agenda 3 tentativas (30 min, 6 h, 24 h). A IA personaliza a mensagem e a última pode oferecer cupom.
- Pix gerado e não pago em 20 min → lembrete com o "copia e cola" antes de expirar.
- Qualquer compra cancela as mensagens pendentes.

## 3. Estrutura de pastas (alvo completo)

Os arquivos marcados com ✅ já estão neste pacote inicial.

```
brezzo-shop/
├── db/
│   ├── schema.sql                     ✅ 34 tabelas + view do feed
│   ├── seed.sql                       ✅ canais, tarifas de exemplo, regras, termos proibidos
│   ├── 002_seguranca.sql              ✅ antifraude, login 2FA, auditoria, limite de requisições
│   └── migracoes/                     (versões futuras do schema)
├── docs/
│   ├── ARQUITETURA.md                 ✅
│   ├── SEGURANCA.md                   ✅ antifraude + checklist de lançamento
│   └── PLANO-IMPLEMENTACAO.md         ✅
├── scripts/
│   ├── testar-servicos.ts             ✅ testes de precificação, trava e feed
│   ├── testar-seguranca.ts            ✅ testes de antifraude, webhook e 2FA
│   └── criar-admin.ts                 ✅ primeiro usuário do painel
├── src/
│   ├── app/
│   │   ├── (loja)/                    vitrine: home, categoria, produto, carrinho, checkout
│   │   ├── admin/                     painel: produtos, IA, precificação, pedidos, pixels, hub
│   │   ├── feed/
│   │   │   ├── google-shopping.xml/   ✅ route.ts
│   │   │   └── meta-tiktok.xml/       Fase 1
│   │   └── api/
│   │       ├── ia/produtos/[id]/gerar-conteudo/   ✅ route.ts
│   │       ├── precificacao/simular/              ✅ route.ts
│   │       ├── chat/                  vendedor virtual
│   │       ├── checkout/pagar/        ✅ checkout com antifraude + Mercado Pago
│   │       ├── frete/                 cálculo por CEP
│   │       ├── eventos/               coleta de eventos de rastreamento
│   │       ├── webhooks/mercado-pago/ ✅ assinado, idempotente, trata chargeback
│   │       ├── admin/login/           ✅ senha + 2FA
│   │       ├── admin/antifraude/      ✅ revisão manual de pedidos
│   │       └── hub/                   pedidos, estoque, rastreio (Bling/Tiny/Magis5)
│   ├── components/                    UI (seletor de tamanho, guia de medidas, barra de frete grátis…)
│   ├── lib/
│   │   ├── db.ts                      ✅ pool PostgreSQL + log de sincronização
│   │   ├── ia/cliente.ts              ✅ Groq/OpenAI com reserva automática
│   │   ├── ia/prompts.ts              ✅ prompts + validação da saída
│   │   ├── seguranca/                 ✅ validacoes, assinaturas, admin-auth, protecao, coletar-sinais
│   │   ├── rastreamento/              meta-capi.ts, tiktok-events.ts, ga4.ts
│   │   └── hub/                       adaptador por hub (mesma interface)
│   ├── services/
│   │   ├── precificacao.ts            ✅
│   │   ├── trava-estoque.ts           ✅
│   │   ├── antifraude.ts              ✅
│   │   ├── feed-google.ts             ✅
│   │   ├── feed-meta-tiktok.ts
│   │   ├── recomendacoes.ts
│   │   └── recuperacao.ts
│   ├── middleware.ts                  ✅ cabeçalhos de segurança, proteção do /admin
│   └── worker/                        sincronização, fila de eventos, WhatsApp
├── .env.example                       ✅
├── next.config.mjs                    ✅
├── package.json                       ✅
└── tsconfig.json                      ✅
```

## 4. Decisões técnicas

| Tema | Decisão | Motivo |
|---|---|---|
| Framework | Next.js App Router | SSR/ISR para SEO e carregamento rápido no celular; API e vitrine no mesmo deploy |
| Banco | PostgreSQL puro com `pg` | Roda igual no Render e no RDS; SQL explícito facilita auditoria de margem |
| Filas | Tabelas no PostgreSQL (`recuperacoes`, `eventos_rastreamento`) | Sem Redis no MVP; trocar por fila dedicada depois é simples |
| Imagens | S3/R2 + CDN, WebP/AVIF | Vitrine instantânea vinda do TikTok |
| IA | Groq principal, OpenAI reserva, saída JSON | Custo baixo, velocidade alta, nunca para se um provedor cair |
| Marketplaces | Via hub (Bling/Tiny/Magis5), não API direta | Hubs já são homologados nos 4 marketplaces e cuidam de etiqueta e NF |
| Idempotência | `webhooks_recebidos (origem, id_evento)` único | Webhook repetido nunca gera pedido duplicado |
| Segurança | Antifraude próprio + Mercado Pago, webhook assinado, painel com 2FA, Cloudflare na frente (ver SEGURANCA.md) | Dropshipping paga o fornecedor antes de receber: fraude vira prejuízo duplo |
