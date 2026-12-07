# Painel administrativo — como ligar

Endereço: `https://SEU-SITE/admin`

O painel tem: **Visão geral** (faturamento, lucro, pedidos), **Radar de oportunidades** (IA que acha produtos em alta),
**Produtos** (gerar texto com IA, aprovar, ativar/pausar), **Pedidos** (com antifraude), **Clientes** (quem pediu
ofertas no WhatsApp e o que procura) e **Canais e integrações** (status de cada marketplace e rede de afiliados).

## 1. Banco de dados (uma vez)

1. Na Vercel: **Storage → Create Database → Neon (Postgres)** e ligue ao projeto. Isso cria a variável `DATABASE_URL`.
2. Abra o **SQL Editor** do Neon e rode, nesta ordem, o conteúdo de:
   `db/schema.sql` → `db/seed.sql` → `db/002_seguranca.sql` → `db/003_painel.sql`

## 2. Variáveis na Vercel (Settings → Environment Variables)

| Variável | Para quê | Onde conseguir |
|---|---|---|
| `DATABASE_URL` | banco | criada pelo Neon no passo 1 |
| `ADMIN_TOKEN` | chave de instalação do primeiro acesso e das integrações | invente uma senha longa (40+ caracteres) |
| `TURNSTILE_SECRET` e `NEXT_PUBLIC_TURNSTILE_SITE_KEY` | anti-robô do login (**obrigatório**: sem isso o login fica bloqueado) | grátis em dash.cloudflare.com → Turnstile → Add widget com o seu domínio |
| `GROQ_API_KEY` (ou `OPENAI_API_KEY`) | IA dos textos e do radar | console.groq.com → API Keys |
| `CRON_SECRET` | protege o radar automático | invente uma senha longa |
| `ML_CLIENT_ID`, `ML_CLIENT_SECRET`, `ML_REFRESH_TOKEN` | o radar lê as tendências do Mercado Livre | developers.mercadolivre.com.br → criar aplicativo |
| `NEXT_PUBLIC_SITE_URL` | link da loja nas mensagens de WhatsApp | ex.: `https://brezzoshop.com.br` |

Opcionais do radar: `RADAR_CATEGORIAS_ML` (padrão `MLB1430`, Calçados, Roupas e Bolsas), `RADAR_MAX_TERMOS` (20),
`RADAR_TAXAS_MEDIAS` (0.3 = 30%), `RADAR_FRETE_MEDIO` (12).

Depois de salvar as variáveis, faça **Redeploy**.

## 3. Primeiro acesso

1. Abra `https://SEU-SITE/admin/primeiro-acesso`.
2. Informe a chave de instalação (`ADMIN_TOKEN`), seu nome, e-mail e uma senha de 12+ caracteres.
3. A tela mostra uma **chave de 2 fatores**. No celular, abra o Google Authenticator → **+** →
   **Inserir chave de configuração** e cole a chave. Guarde a chave num lugar seguro.
4. Entre em `https://SEU-SITE/admin/login` com e-mail, senha e o código de 6 dígitos do app.

Essa tela só funciona uma vez: depois que o dono existe, ela recusa novos cadastros.

## 4. Radar automático

O `vercel.json` agenda o radar **uma vez por dia (6h, horário de Brasília)**, que é o máximo do plano gratuito da
Vercel. No plano Pro dá para rodar de hora em hora trocando o `schedule` para `0 * * * *`. O botão
**Buscar agora** no painel roda na hora.

O radar **só sugere**: nada é cadastrado nem publicado sem você aprovar. Custo e margem são estimativas da IA;
confirme o custo real com o fornecedor.

## 5. Clientes e WhatsApp (LGPD)

- O formulário “Ofertas no WhatsApp” da página inicial só grava com a caixa de autorização marcada; o texto aceito
  e a data ficam salvos.
- Em **Clientes**, “Enviar oferta” abre o WhatsApp com a mensagem pronta e o produto da categoria de interesse.
- Se o cliente responder **SAIR**, clique em “Pediu SAIR”: ele some da lista e não recebe mais nada.
- Envio 100% automático exige a **WhatsApp Cloud API** (Meta) com modelos de mensagem aprovados. É o próximo passo.
