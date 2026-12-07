# Segurança e Antifraude — Brezzo Shop

A segurança tem 4 camadas. As duas primeiras já estão no código. As duas últimas são configurações e rotinas que você ativa nos painéis (Cloudflare, Mercado Pago, Render, GitHub).

## 1. Antifraude nas compras (código pronto)

| Proteção | O que evita | Onde está |
|---|---|---|
| Preço e estoque recalculados no servidor | Golpe de alterar o preço no navegador | `api/checkout/pagar` |
| Motor de risco com pontuação 0–100 | Cartão clonado, revenda, contas falsas | `services/antifraude.ts` |
| Lista de bloqueio automática (CPF, e-mail, celular, IP, aparelho) | O mesmo fraudador voltar | `listas_bloqueio` + chargeback |
| Detecção de teste de cartão (3+ cartões ou 3+ recusas) | Robôs testando cartões roubados na sua loja | `tentativas_pagamento` |
| Vários CPFs no mesmo aparelho ou endereço | "Laranjas" e contas em série | `coletar-sinais.ts` |
| Cartão suspeito → oferece só Pix | Chargeback (Pix não tem estorno de cartão) | checkout |
| Pedido em "revisar" não vai ao fornecedor | Pagar o fornecedor por um pedido fraudado | webhook + `/api/admin/antifraude` |
| Valor pago ≠ total do pedido → pedido retido | Pagamento parcial / manipulado | webhook |
| Dados completos + `device_id` + 3DS enviados ao Mercado Pago | Melhora a aprovação e o antifraude do próprio MP | checkout |
| Mensagem de recusa neutra | Fraudador descobrir qual regra disparou | checkout |

**Regras e pontos atuais** (ajustáveis em `services/antifraude.ts`; limites em `configuracoes`):

| Regra | Pontos |
|---|---|
| Dado em lista de bloqueio | recusa direta |
| CPF inválido | +70 |
| 3+ cartões diferentes em 24 h | +40 |
| 3+ recusas na última hora | +35 |
| 3+ CPFs no mesmo aparelho (7 dias) | +30 |
| E-mail temporário | +25 |
| 3+ CPFs no mesmo endereço (7 dias) | +25 |
| 1ª compra no cartão acima de R$ 500 | +20 |
| IP fora do Brasil | +20 |
| Celular inválido / 4+ unidades do mesmo item | +15 |
| Nome do cartão diferente / acima de 3x o ticket médio / conta criada há menos de 10 min | +10 |
| Cartão entre 1 h e 5 h | +5 |
| Pix ou boleto / cliente com pedido já entregue | −20 |
| Cliente na lista de confiança | −30 |

**Até 39 pontos:** aprova. **40 a 69:** vai para revisão. **70 ou mais:** recusa.

**Como revisar um pedido:** mande mensagem ou ligue para o comprador confirmando nome, endereço e o que comprou. Quem compra de verdade responde; fraudador some. Aprove ou recuse em `/api/admin/antifraude/:pedido/revisar`.

## 2. Proteção do site e do painel (código pronto)

- **Webhook do Mercado Pago assinado (HMAC)**: sem a assinatura certa, ninguém consegue "aprovar" um pedido falso. Notificações velhas (replay) e repetidas são ignoradas, e o pagamento é sempre reconsultado na API do Mercado Pago.
- **Login do painel com senha + código de 6 dígitos (2FA)**: Google Authenticator ou similar. 5 erros bloqueiam a conta por 15 min. A sessão expira em 12 h, e o cookie é `httpOnly` / `secure` / `sameSite=strict`.
- **Perfis de acesso**: *dono*, *operador* e *atendimento*. O atendimento só consulta.
- **Auditoria**: todo login, aprovação e recusa fica registrado com usuário e IP (`auditoria_admin`).
- **Limite de tentativas por IP**: 8 checkouts e 10 logins a cada 15 min.
- **Turnstile (Cloudflare)**: verificação "não sou robô" invisível no checkout e no login.
- **Cabeçalhos de segurança**: HTTPS obrigatório (HSTS), bloqueio de iframe (clickjacking), CSP só com os domínios do Mercado Pago, Meta, TikTok e Google, `noindex` no painel.
- **Dados do cartão nunca passam pelo servidor**: o SDK do Mercado Pago gera um token no navegador. Isso dispensa certificação PCI completa.
- **LGPD**: CPF, e-mail e telefone nas listas de bloqueio ficam só como hash SHA-256. O WhatsApp de recuperação exige consentimento registrado.

## 3. Configurar nos painéis (antes de lançar)

**Cloudflare (plano gratuito resolve):**

- [ ] Apontar o DNS de `brezzoshop.com.br` para a Cloudflare (proxy laranja ligado) e SSL em modo *Full (strict)*
- [ ] *Bot Fight Mode* ligado
- [ ] Regra de WAF bloqueando `/admin` e `/api/admin` fora do Brasil
- [ ] Regra de rate limit em `/api/checkout/*`
- [ ] Criar um widget Turnstile e copiar as chaves para `TURNSTILE_SITE_KEY` e `TURNSTILE_SECRET`

**Mercado Pago:**

- [ ] Webhooks: eventos *Pagamentos* e *Contestações (chargebacks)*, URL `https://brezzoshop.com.br/api/webhooks/mercado-pago`, e copiar a assinatura secreta para `MERCADO_PAGO_WEBHOOK_SECRET`
- [ ] Incluir o script de segurança do Mercado Pago no checkout (gera o `device_id`)
- [ ] Usar credenciais de produção só no Render (nunca no GitHub)

**Render / banco:**

- [ ] Banco sem acesso público (só rede interna do Render ou *security group* do RDS)
- [ ] Backup diário automático + teste de restauração uma vez por mês
- [ ] Variáveis secretas só no painel do Render

**GitHub:**

- [ ] Repositório **privado**, com 2FA na sua conta
- [ ] *Dependabot alerts* e *Secret scanning* ligados
- [ ] Proteção da branch `main` (deploy só após revisão)

## 4. Rotinas de operação

- **Diário:** fila de pedidos em revisão e erros em `logs_sincronizacao`.
- **Chargeback:** responda dentro do prazo (`contestacoes.prazo_resposta`) com o código de rastreio, o comprovante de entrega com assinatura/foto e as conversas de WhatsApp. Envio com rastreio e entrega comprovada é a principal defesa no dropshipping.
- **Pix (MED):** golpes com Pix podem gerar pedido de devolução pelo Mecanismo Especial de Devolução. Guarde os comprovantes de entrega também.
- **Política de trocas e privacidade publicadas** no rodapé (Código de Defesa do Consumidor: 7 dias de arrependimento; LGPD).
- **Mensal:** revisar os pontos das regras. Se muitos clientes bons caem em revisão, afrouxe; se passam fraudes, aperte.
- **Fornecedores:** pedido em revisão nunca é comprado no fornecedor antes da aprovação.

## Próximos passos opcionais (quando o volume crescer)

- Antifraude terceirizado com garantia de chargeback (ex.: ClearSale, Konduto), plugado como mais uma regra no motor.
- Validação do CPF na Receita (nome × CPF) via serviço de consulta, para pedidos acima de um valor.
- Confirmação por código no WhatsApp para a primeira compra acima de R$ 500.
