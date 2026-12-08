# Brezzo Shop

E-commerce de moda e produtos virais em **dropshipping nacional**, preparado para vender na loja própria (`brezzoshop.com.br`) e nos marketplaces **TikTok Shop, Shopee, Amazon e Mercado Livre** via hub (Bling, Tiny ou Magis5).

- **Arquitetura e fluxo de dados:** [docs/ARQUITETURA.md](docs/ARQUITETURA.md)
- **Plano em 3 fases:** [docs/PLANO-IMPLEMENTACAO.md](docs/PLANO-IMPLEMENTACAO.md)
- **Segurança e antifraude:** [docs/SEGURANCA.md](docs/SEGURANCA.md)
- **Painel administrativo (como ligar):** [docs/PAINEL.md](docs/PAINEL.md)
- **Banco de dados:** [db/schema.sql](db/schema.sql), [db/seed.sql](db/seed.sql) e [db/002_seguranca.sql](db/002_seguranca.sql) (42 tabelas no total)

## O que já funciona neste pacote

| Módulo | Arquivo | Rota |
|---|---|---|
| Feed Google Merchant Center | `src/services/feed-google.ts` | `GET /feed/google-shopping.xml` |
| Precificação multicanal | `src/services/precificacao.ts` | `POST /api/precificacao/simular` |
| Trava de estoque | `src/services/trava-estoque.ts` | usado pelo importador e pelo worker |
| IA: SEO + roteiros virais | `src/lib/ia/*` | `POST /api/ia/produtos/:id/gerar-conteudo` |
| Checkout seguro (antifraude + Mercado Pago) | `src/services/antifraude.ts`, `src/lib/seguranca/*` | `POST /api/checkout/pagar` |
| Webhook assinado do Mercado Pago | `src/lib/seguranca/assinaturas.ts` | `POST /api/webhooks/mercado-pago` |
| Login do painel (senha + 2FA) | `src/lib/seguranca/admin-auth.ts` | `POST /api/admin/login` |
| Revisão antifraude | — | `GET/POST /api/admin/antifraude/:pedidoId/revisar` |
| Cabeçalhos de segurança e proteção do /admin | `src/middleware.ts` | todas |

## Como rodar

```bash
cp .env.example .env          # preencha DATABASE_URL, ADMIN_TOKEN e GROQ_API_KEY
npm install
npm run db:criar              # cria as tabelas
npm run db:popular            # canais, tarifas de exemplo, regras e termos proibidos
npm run db:seguranca          # tabelas de antifraude, login do painel e auditoria
npm run db:painel             # radar de oportunidades e interesses de clientes
npm run db:plataformas        # busca de fornecedores (CJ/AliExpress) e conexão de contas
npm run db:mercadolivre       # anúncios e pedidos do Mercado Livre
npm run criar-admin -- "Seu Nome" voce@email.com "senha-com-12-ou-mais"   # mostra o código para o app autenticador
npm run testar                # testa precificação, trava, feed e segurança (sem banco)
npm run dev                   # http://localhost:3000
```

### Exemplos de uso

```bash
# Simular preço em todos os canais para um custo de R$ 42,90
curl -X POST http://localhost:3000/api/precificacao/simular \
  -H "Authorization: Bearer $ADMIN_TOKEN" -H "Content-Type: application/json" \
  -d '{"custo": 42.90}'

# Gerar SEO + 3 roteiros virais para um produto (salva como rascunho)
curl -X POST http://localhost:3000/api/ia/produtos/<ID_DO_PRODUTO>/gerar-conteudo \
  -H "Authorization: Bearer $ADMIN_TOKEN"

# Ver o feed do Google
curl http://localhost:3000/feed/google-shopping.xml
```

## Como o preço é calculado

```
Preço = (custo + frete + embalagem + tarifa fixa) ÷ (1 − comissão − taxa de pagamento − impostos − verba de anúncios − reserva de devolução − margem alvo)
```

O resultado é arredondado para cima até terminar em **,90**. Se o canal cobra tarifa fixa só abaixo de um valor (ex.: Mercado Livre), o cálculo testa cada faixa e escolhe a que se mantém coerente. A resposta traz o preço mínimo sem prejuízo, a margem líquida em R$ e % e a memória de cálculo completa.

> ⚠️ As comissões e tarifas do `seed.sql` são **exemplos**. Confira no painel de vendedor de cada marketplace e ajuste antes de publicar preços.

## Deploy (Render)

1. Suba o repositório no GitHub.
2. No Render: **New → PostgreSQL** (ou use o AWS RDS) e copie a URL interna para `DATABASE_URL`.
3. **New → Web Service** ligado ao repositório: build `npm install && npm run build`, start `npm start`, Node 22.
4. Configure as variáveis do `.env.example` no painel do Render e aponte o domínio `brezzoshop.com.br`.
5. Rode `npm run db:criar`, `npm run db:popular` e `npm run db:seguranca` uma vez (Shell do Render), depois `npm run criar-admin`.
6. Siga o checklist de [docs/SEGURANCA.md](docs/SEGURANCA.md) (Cloudflare, webhooks do Mercado Pago, backups) antes de abrir a loja.
