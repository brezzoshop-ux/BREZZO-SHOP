# Plano de Implementação — Brezzo Shop

Prazos estimados para 1 desenvolvedor full-stack em tempo integral. Cada fase termina com algo vendendo, não só com código pronto.

## Fase 1 — MVP: Loja + IA + Feeds (5 a 6 semanas)

**Objetivo:** primeira venda na loja própria e catálogo aprovado no Google e na Meta.

| Semana | Entrega |
|---|---|
| 1 | Repositório no GitHub, banco no Render (`npm run db:criar && npm run db:popular`), deploy automático, domínio `brezzoshop.com.br` com SSL, CDN de imagens |
| 2 | Painel admin: fornecedores, produtos, variações, importação por planilha CSV, upload de imagens |
| 2 | Motor de IA (✅ endpoint pronto): tela de revisão/aprovação do conteúdo gerado; roteiros com botão "copiar" |
| 3 | Precificação (✅ serviço pronto): tela de simulação por canal e edição das tarifas; trava de estoque (✅) aplicada na importação |
| 3–4 | Vitrine mobile-first: home, categoria, produto (galeria, cores/tamanhos, guia de medidas, avaliações, cálculo de frete), barra de frete grátis, selos |
| 4–5 | Carrinho, checkout transparente Mercado Pago (✅ rota com antifraude pronta: Pix com desconto, cartão com 3DS, boleto), webhook assinado (✅), e-mails transacionais |
| 5 | Segurança (✅ código pronto): login do painel com 2FA, tela de revisão antifraude, Cloudflare + Turnstile, backups, checklist de `docs/SEGURANCA.md` |
| 5 | Feeds: Google (✅ pronto) + `/feed/meta-tiktok.xml`; cadastro no Merchant Center, Commerce Manager e TikTok Catalog |
| 6 | Vendedor virtual 24h (base de conhecimento + catálogo), "compre junto", kits com desconto progressivo; testes ponta a ponta e lançamento |

**Pronto quando:** o checklist de segurança está 100% marcado, um pedido de teste suspeito cai em revisão, e um pedido de teste pago com Pix chega ao painel, vira pedido no fornecedor e o feed é aprovado sem erros críticos no Merchant Center.

## Fase 2 — Pixels e Tráfego Pago (3 semanas)

**Objetivo:** medir cada real investido e recuperar vendas perdidas.

- Painel de rastreamento: IDs e tokens de Meta Pixel + CAPI, TikTok Pixel + Events API, GTM/GA4.
- Eventos `PageView`, `ViewContent`, `AddToCart`, `InitiateCheckout`, `Purchase` no navegador e no servidor, com o mesmo `event_id` (deduplicação), valor e moeda `BRL`.
- Captura de `fbclid`, `ttclid`, `gclid` e UTMs no carrinho e no pedido → relatório de vendas e margem por origem.
- Recuperação de carrinho e Pix pendente via WhatsApp Cloud API (modelos de mensagem aprovados pela Meta, consentimento LGPD no checkout).
- Recomendações "quem levou também comprou" (job noturno de co-compra).
- Painel de resultados: ROAS por canal, CAC, margem líquida real por pedido.

**Pronto quando:** o Gerenciador de Eventos da Meta mostra eventos deduplicados com qualidade de correspondência boa, e o TikTok Events Manager recebe `Purchase` com valor.

## Fase 3 — Hub e Marketplaces (4 a 5 semanas)

**Objetivo:** vender nos 4 marketplaces sem cancelar por falta de estoque.

- Escolher o hub (comparar Bling, Tiny e Magis5 em custo, marketplaces homologados e qualidade da API).
- Adaptador do hub com interface única: `enviarProduto`, `atualizarEstoque`, `atualizarPreco`, `receberPedido`, `atualizarRastreio`.
- Publicação por canal com o preço de `precos_canal` e o estoque da trava; título curto da IA (`titulo_marketplace`).
- Webhooks de pedidos dos marketplaces → pedido interno → pedido ao fornecedor → etiqueta e rastreio de volta.
- Pausa automática em todos os canais quando o fornecedor ficar abaixo do mínimo.
- Monitor de sincronização no painel (`logs_sincronizacao`): erros em vermelho, nova tentativa com um clique, alerta no WhatsApp do dono.
- Entrada gradual: TikTok Shop e Shopee primeiro (público mais próximo dos virais), depois Mercado Livre e Amazon.

**Pronto quando:** um pedido em cada marketplace percorre todo o fluxo sem intervenção manual além da aprovação no fornecedor.

## Riscos e cuidados

- **Tarifas dos marketplaces mudam com frequência.** Os valores do `seed.sql` são exemplos: confira no painel de cada canal antes de publicar preços.
- **Prazo do fornecedor** é o maior risco do dropshipping: medir atraso por fornecedor (`nota_confiabilidade`) e pausar quem atrasar.
- **Propriedade intelectual:** produtos "hype" que copiam marcas famosas derrubam contas nos marketplaces e no Merchant Center. A lista de termos proibidos ajuda, mas a curadoria do produto é o que protege a conta.
- **LGPD:** WhatsApp de recuperação só com consentimento registrado no checkout.
