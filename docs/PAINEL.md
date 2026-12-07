# Painel administrativo — como ligar

Endereço: `https://SEU-SITE/admin`

O painel tem: **Visão geral** (faturamento, lucro, pedidos), **Radar de oportunidades** (IA que acha produtos em alta),
**Produtos** (gerar texto com IA, aprovar, ativar/pausar), **Pedidos** (com antifraude), **Clientes** (quem pediu
ofertas no WhatsApp e o que procura) e **Canais e integrações** (status de cada marketplace e rede de afiliados).

## 1. Banco de dados (uma vez)

1. Na Vercel: **Storage → Create Database → Neon (Postgres)** e ligue ao projeto. Isso cria a variável `DATABASE_URL`.
2. Abra o **SQL Editor** do Neon e rode, nesta ordem, o conteúdo de:
   `db/schema.sql` → `db/seed.sql` → `db/002_seguranca.sql` → `db/003_painel.sql` → `db/004_plataformas.sql`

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

> **Chaves pelo painel:** só `DATABASE_URL`, `ADMIN_TOKEN`, Turnstile e `CRON_SECRET` precisam ficar na Vercel.
> As chaves de IA, Mercado Livre, CJ, AliExpress e dos outros canais podem ser coladas direto em
> **Canais e integrações → Configurar** (veja a seção 7). Elas ficam **criptografadas** no banco
> (AES-256-GCM, com a chave derivada de `CHAVE_CRIPTOGRAFIA` ou, se não existir, do `ADMIN_TOKEN`).
> Se trocar o `ADMIN_TOKEN` depois, cole as chaves de novo (ou defina `CHAVE_CRIPTOGRAFIA` antes e nunca a troque).

## 3. Primeiro acesso

1. Abra `https://SEU-SITE/admin/primeiro-acesso`.
2. Informe a chave de instalação (`ADMIN_TOKEN`), seu nome, e-mail e uma senha de 12+ caracteres.
3. A tela mostra uma **chave de 2 fatores**. No celular, abra o Google Authenticator → **+** →
   **Inserir chave de configuração** e cole a chave. Guarde a chave num lugar seguro.
4. Entre em `https://SEU-SITE/admin/login` com e-mail, senha e o código de 6 dígitos do app.

Essa tela só funciona uma vez: depois que o dono existe, ela recusa novos cadastros.

## 4. Radar automático

O `vercel.json` agenda o radar **uma vez por dia (6h, horário de Brasília)** e a atualização dos fornecedores às 5h, que é o máximo do plano gratuito da
Vercel. No plano Pro dá para rodar de hora em hora trocando o `schedule` para `0 * * * *`. O botão
**Buscar agora** no painel roda na hora.

O radar **só sugere**: nada é cadastrado nem publicado sem você aprovar. Custo e margem são estimativas da IA;
confirme o custo real com o fornecedor.

## 5. Fornecedores (dropshipping)

Todos os produtos da Brezzo são dropshipping: o fornecedor guarda o estoque e envia direto ao cliente.

1. **Fornecedores → Novo fornecedor**: nome, WhatsApp e, se ele tiver, o **link do catálogo em CSV**.
2. **Importar produtos**: envie a planilha do fornecedor (modelo em *Baixar planilha modelo*). Colunas mínimas:
   `nome` e `custo`; recomendadas: `sku`, `sku_pai`, `cor`, `tamanho`, `estoque`, `categoria`, `imagens`.
3. Para cada produto a loja:
   - cria como **rascunho** (nada vai para o ar sem você ativar em *Produtos*);
   - calcula o **preço de venda em todos os canais** para garantir a margem líquida alvo (`regras_precificacao`);
   - aplica a **trava de estoque**: publica só 60% do estoque real e tira da loja quando o fornecedor tem menos de 3.
4. **Todo dia às 5h** (Brasília) os fornecedores com link de catálogo são sincronizados: custo mudou → preço
   recalculado; estoque acabou → sai da loja. Sem link, reenvie a planilha quando o fornecedor mandar uma nova.
   Preço que você alterou à mão não é sobrescrito.
5. **Pedidos → Pedir ao fornecedor**: cada pedido pago e aprovado pelo antifraude aparece com a mensagem pronta
   (itens, SKU do fornecedor, destinatário, CPF e endereço). Envie pelo WhatsApp, pague o fornecedor e salve o
   número do pedido dele e o rastreio. O pedido muda sozinho para *Enviado ao fornecedor* / *Enviado*.

Para ganhar mais por venda, aumente a `margem_liquida_alvo` em `regras_precificacao` (padrão 15%) e reimporte.

## 6. Clientes e WhatsApp (LGPD)

- O formulário “Ofertas no WhatsApp” da página inicial só grava com a caixa de autorização marcada; o texto aceito
  e a data ficam salvos.
- Em **Clientes**, “Enviar oferta” abre o WhatsApp com a mensagem pronta e o produto da categoria de interesse.
- Se o cliente responder **SAIR**, clique em “Pediu SAIR”: ele some da lista e não recebe mais nada.
- Envio 100% automático exige a **WhatsApp Cloud API** (Meta) com modelos de mensagem aprovados. É o próximo passo.

## 7. Instalar as APIs pelo painel

Em **Canais e integrações**, cada card tem **Configurar**: cole as chaves e salve (só o dono pode).
O campo mostra apenas o final da chave salva (`••••ab12`); marque *remover* para apagar.

- **Mercado Livre e AliExpress** usam login da conta (OAuth): depois de salvar as chaves do aplicativo, clique em
  **Conectar conta**, entre na plataforma e autorize. No aplicativo da plataforma, cadastre como URL de retorno:
  `https://SEU-SITE/api/integracoes/mercado_livre/retorno` e `https://SEU-SITE/api/integracoes/aliexpress/retorno`.
- **CJ Dropshipping**: crie a conta grátis em cjdropshipping.com → *Authorization → API* → gere a **API Key** e cole.
- **Ajustes de custo**: dólar fixo, impostos de importação estimados (padrão 45%) e estoque padrão.

## 8. Buscar fornecedores de confiança

**Fornecedores → 🔎 Buscar fornecedores**: digite o produto (ou clique numa oportunidade aprovada). A busca roda na
CJ e no AliExpress ao mesmo tempo e ordena por **nota de confiança (0–100)**, que considera:
envio de armazém no Brasil, nota da loja, % de avaliações positivas, quantidade vendida, quantas lojas já vendem
e prazo de entrega. Clique em *Por que esta nota?* para ver os motivos.

Cada resultado mostra o custo em reais (dólar do dia + impostos estimados quando vem do exterior), o preço de venda
sugerido e o lucro. **Importar produto** cria o rascunho com variações, fotos, preço com a sua margem e trava de
estoque. Os produtos importados são atualizados todo dia junto com os outros fornecedores.

Antes de ativar: faça **um pedido de teste** com cada fornecedor novo para conferir qualidade, embalagem e prazo.
