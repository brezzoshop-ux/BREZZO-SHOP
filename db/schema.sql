-- =====================================================================
-- Brezzo Shop — Schema PostgreSQL (v1)
-- Compatível com PostgreSQL 14+ (Render, AWS RDS, Supabase)
-- Convenções: nomes em PT-BR, snake_case, valores monetários em NUMERIC(12,2),
-- percentuais em NUMERIC(6,4) como fração (0.1400 = 14%).
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS pgcrypto;   -- gen_random_uuid()
CREATE EXTENSION IF NOT EXISTS citext;     -- e-mail sem diferenciar maiúsculas

-- ---------------------------------------------------------------------
-- Tipos enumerados
-- ---------------------------------------------------------------------
CREATE TYPE status_produto      AS ENUM ('rascunho', 'ativo', 'pausado', 'arquivado');
CREATE TYPE codigo_canal        AS ENUM ('loja_propria', 'tiktok_shop', 'shopee', 'amazon', 'mercado_livre');
CREATE TYPE status_anuncio      AS ENUM ('nao_publicado', 'publicando', 'ativo', 'pausado_estoque', 'pausado_manual', 'erro');
CREATE TYPE status_carrinho     AS ENUM ('ativo', 'abandonado', 'recuperado', 'convertido', 'expirado');
CREATE TYPE status_pedido       AS ENUM ('aguardando_pagamento', 'pago', 'enviado_fornecedor', 'em_separacao',
                                         'enviado', 'entregue', 'cancelado', 'devolvido');
CREATE TYPE metodo_pagamento    AS ENUM ('pix', 'cartao_credito', 'boleto', 'marketplace');
CREATE TYPE status_pagamento    AS ENUM ('pendente', 'aprovado', 'recusado', 'estornado', 'expirado');
CREATE TYPE status_sync         AS ENUM ('sucesso', 'erro', 'parcial', 'ignorado');
CREATE TYPE tipo_conteudo_ia    AS ENUM ('seo_catalogo', 'roteiros_virais', 'resposta_chat', 'mensagem_recuperacao');

-- Atualiza "atualizado_em" automaticamente
CREATE OR REPLACE FUNCTION fn_atualizar_timestamp() RETURNS trigger AS $$
BEGIN NEW.atualizado_em = now(); RETURN NEW; END; $$ LANGUAGE plpgsql;

-- =====================================================================
-- 1. FORNECEDORES E CATÁLOGO
-- =====================================================================
CREATE TABLE fornecedores (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nome                  TEXT NOT NULL,
  cnpj                  VARCHAR(18) UNIQUE,
  contato_nome          TEXT,
  contato_whatsapp      VARCHAR(20),
  contato_email         CITEXT,
  uf_origem             CHAR(2),                       -- usado no cálculo de prazo/frete
  prazo_postagem_dias   SMALLINT NOT NULL DEFAULT 2,   -- dias úteis até postar
  tipo_integracao       TEXT NOT NULL DEFAULT 'manual' -- manual | planilha | api | hub
                        CHECK (tipo_integracao IN ('manual','planilha','api','hub')),
  api_config            JSONB NOT NULL DEFAULT '{}',   -- URL, token criptografado etc.
  ativo                 BOOLEAN NOT NULL DEFAULT true,
  nota_confiabilidade   NUMERIC(3,2) DEFAULT 5.00,     -- 0–5, calculado por atrasos/cancelamentos
  criado_em             TIMESTAMPTZ NOT NULL DEFAULT now(),
  atualizado_em         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE categorias (
  id                         SERIAL PRIMARY KEY,
  pai_id                     INT REFERENCES categorias(id),
  nome                       TEXT NOT NULL,
  slug                       TEXT NOT NULL UNIQUE,
  google_product_category    TEXT,     -- ID/caminho da taxonomia do Google
  ml_categoria_id            TEXT,     -- MLBxxxx
  shopee_categoria_id        TEXT,
  tiktok_categoria_id        TEXT,
  amazon_browse_node         TEXT
);

CREATE TABLE produtos (
  id                     UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  fornecedor_id          UUID NOT NULL REFERENCES fornecedores(id),
  categoria_id           INT REFERENCES categorias(id),
  sku_pai                VARCHAR(60) NOT NULL UNIQUE,
  slug                   TEXT NOT NULL UNIQUE,
  -- Dados brutos do fornecedor (nunca exibidos sem revisão)
  titulo_fornecedor      TEXT NOT NULL,
  descricao_fornecedor   TEXT,
  -- Dados otimizados (IA ou manual)
  titulo                 TEXT NOT NULL,
  descricao_html         TEXT,
  marca                  TEXT NOT NULL DEFAULT 'Brezzo',
  genero                 TEXT CHECK (genero IN ('male','female','unisex')),
  faixa_etaria           TEXT DEFAULT 'adult',
  material               TEXT,
  guia_medidas           JSONB,              -- tabela de medidas por tamanho
  meta_title             VARCHAR(70),
  meta_description       VARCHAR(170),
  palavras_chave         TEXT[] NOT NULL DEFAULT '{}',
  status                 status_produto NOT NULL DEFAULT 'rascunho',
  conteudo_ia_aprovado   BOOLEAN NOT NULL DEFAULT false,
  peso_gramas            INT,
  altura_cm              NUMERIC(6,1),
  largura_cm             NUMERIC(6,1),
  comprimento_cm         NUMERIC(6,1),
  nota_media             NUMERIC(3,2) DEFAULT 0,
  total_avaliacoes       INT NOT NULL DEFAULT 0,
  criado_em              TIMESTAMPTZ NOT NULL DEFAULT now(),
  atualizado_em          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_produtos_status ON produtos(status);
CREATE INDEX idx_produtos_fornecedor ON produtos(fornecedor_id);
CREATE TRIGGER trg_produtos_upd BEFORE UPDATE ON produtos FOR EACH ROW EXECUTE FUNCTION fn_atualizar_timestamp();

CREATE TABLE produto_imagens (
  id            BIGSERIAL PRIMARY KEY,
  produto_id    UUID NOT NULL REFERENCES produtos(id) ON DELETE CASCADE,
  variacao_id   UUID,                       -- imagem específica de uma cor (FK abaixo)
  url           TEXT NOT NULL,              -- CDN (Cloudflare R2 / S3 + CloudFront)
  url_original  TEXT,                       -- URL do fornecedor (backup)
  texto_alt     TEXT,
  ordem         SMALLINT NOT NULL DEFAULT 0,
  largura       INT,
  altura        INT
);
CREATE INDEX idx_imagens_produto ON produto_imagens(produto_id, ordem);

CREATE TABLE produto_variacoes (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  produto_id               UUID NOT NULL REFERENCES produtos(id) ON DELETE CASCADE,
  sku                      VARCHAR(80) NOT NULL UNIQUE,
  sku_fornecedor           VARCHAR(80),
  gtin                     VARCHAR(14),       -- EAN, se existir
  cor                      TEXT,
  cor_hex                  CHAR(7),
  tamanho                  TEXT,
  custo_fornecedor         NUMERIC(12,2) NOT NULL CHECK (custo_fornecedor >= 0),
  estoque_fornecedor       INT NOT NULL DEFAULT 0,   -- estoque REAL informado pelo fornecedor
  estoque_publicado        INT NOT NULL DEFAULT 0,   -- calculado pela trava de segurança
  estoque_atualizado_em    TIMESTAMPTZ,
  ativo                    BOOLEAN NOT NULL DEFAULT true,
  criado_em                TIMESTAMPTZ NOT NULL DEFAULT now(),
  atualizado_em            TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (produto_id, cor, tamanho)
);
CREATE INDEX idx_variacoes_produto ON produto_variacoes(produto_id);
CREATE TRIGGER trg_variacoes_upd BEFORE UPDATE ON produto_variacoes FOR EACH ROW EXECUTE FUNCTION fn_atualizar_timestamp();
ALTER TABLE produto_imagens ADD CONSTRAINT fk_imagem_variacao
  FOREIGN KEY (variacao_id) REFERENCES produto_variacoes(id) ON DELETE SET NULL;

-- Kits / compre junto (desconto progressivo)
CREATE TABLE kits (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nome            TEXT NOT NULL,
  ativo           BOOLEAN NOT NULL DEFAULT true,
  -- ex.: [{"qtd":2,"desconto":0.05},{"qtd":3,"desconto":0.10}]
  faixas_desconto JSONB NOT NULL DEFAULT '[]'
);
CREATE TABLE kit_produtos (
  kit_id      UUID REFERENCES kits(id) ON DELETE CASCADE,
  produto_id  UUID REFERENCES produtos(id) ON DELETE CASCADE,
  PRIMARY KEY (kit_id, produto_id)
);

-- Recomendações "quem levou também comprou" (recalculado por job noturno)
CREATE TABLE produto_recomendacoes (
  produto_id              UUID REFERENCES produtos(id) ON DELETE CASCADE,
  produto_recomendado_id  UUID REFERENCES produtos(id) ON DELETE CASCADE,
  pontuacao               NUMERIC(8,4) NOT NULL,
  origem                  TEXT NOT NULL DEFAULT 'co_compra',  -- co_compra | ia | manual
  PRIMARY KEY (produto_id, produto_recomendado_id)
);

CREATE TABLE avaliacoes (
  id               BIGSERIAL PRIMARY KEY,
  produto_id       UUID NOT NULL REFERENCES produtos(id) ON DELETE CASCADE,
  pedido_item_id   BIGINT,                 -- só compradores verificados avaliam
  nome_exibicao    TEXT NOT NULL,
  nota             SMALLINT NOT NULL CHECK (nota BETWEEN 1 AND 5),
  comentario       TEXT,
  fotos            TEXT[] NOT NULL DEFAULT '{}',
  tamanho_comprado TEXT,
  caimento         TEXT CHECK (caimento IN ('pequeno','perfeito','grande')),
  aprovada         BOOLEAN NOT NULL DEFAULT false,
  criado_em        TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- =====================================================================
-- 2. CANAIS DE VENDA, REGRAS DE MARGEM E PREÇOS
-- =====================================================================
CREATE TABLE canais_venda (
  codigo                  codigo_canal PRIMARY KEY,
  nome                    TEXT NOT NULL,
  ativo                   BOOLEAN NOT NULL DEFAULT true,
  comissao_padrao         NUMERIC(6,4) NOT NULL,          -- fração (0.14 = 14%)
  taxa_pagamento          NUMERIC(6,4) NOT NULL DEFAULT 0,-- gateway/parcelamento (loja própria)
  teto_comissao           NUMERIC(12,2),                  -- limite em R$ por item (quando existir)
  observacoes             TEXT,
  atualizado_em           TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Tarifa fixa por faixa de preço (ex.: ML cobra fixo abaixo de certo valor)
CREATE TABLE canal_faixas_tarifa (
  id             SERIAL PRIMARY KEY,
  canal          codigo_canal NOT NULL REFERENCES canais_venda(codigo) ON DELETE CASCADE,
  preco_min      NUMERIC(12,2) NOT NULL DEFAULT 0,
  preco_max      NUMERIC(12,2),                 -- NULL = sem limite
  tarifa_fixa    NUMERIC(12,2) NOT NULL DEFAULT 0,
  comissao       NUMERIC(6,4),                  -- sobrescreve comissao_padrao nesta faixa
  CHECK (preco_max IS NULL OR preco_max > preco_min)
);

-- Comissão específica por categoria (sobrescreve o padrão do canal)
CREATE TABLE canal_comissao_categoria (
  canal         codigo_canal REFERENCES canais_venda(codigo) ON DELETE CASCADE,
  categoria_id  INT REFERENCES categorias(id) ON DELETE CASCADE,
  comissao      NUMERIC(6,4) NOT NULL,
  PRIMARY KEY (canal, categoria_id)
);

-- Parâmetros de negócio aplicados ao cálculo (globais ou por canal)
CREATE TABLE regras_precificacao (
  id                       SERIAL PRIMARY KEY,
  canal                    codigo_canal REFERENCES canais_venda(codigo),  -- NULL = global
  aliquota_impostos        NUMERIC(6,4) NOT NULL DEFAULT 0.0600,  -- ex.: Simples Nacional
  verba_ads                NUMERIC(6,4) NOT NULL DEFAULT 0.1000,  -- % do preço reservado p/ anúncios (CAC)
  reserva_devolucao        NUMERIC(6,4) NOT NULL DEFAULT 0.0300,  -- % p/ trocas/devoluções/chargeback
  custo_frete_medio        NUMERIC(12,2) NOT NULL DEFAULT 0,      -- frete pago pelo vendedor (frete grátis/subsídio)
  custo_embalagem          NUMERIC(12,2) NOT NULL DEFAULT 0,
  margem_liquida_alvo      NUMERIC(6,4) NOT NULL DEFAULT 0.1500,
  arredondamento_final     NUMERIC(4,2) NOT NULL DEFAULT 0.90,    -- preço termina em ,90
  vigente                  BOOLEAN NOT NULL DEFAULT true,
  atualizado_em            TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Só uma regra vigente por canal e uma global
CREATE UNIQUE INDEX uq_regra_vigente_canal  ON regras_precificacao (canal) WHERE vigente AND canal IS NOT NULL;
CREATE UNIQUE INDEX uq_regra_vigente_global ON regras_precificacao ((true)) WHERE vigente AND canal IS NULL;

-- Preço calculado/praticado por variação em cada canal (histórico via calculado_em)
CREATE TABLE precos_canal (
  id                    BIGSERIAL PRIMARY KEY,
  variacao_id           UUID NOT NULL REFERENCES produto_variacoes(id) ON DELETE CASCADE,
  canal                 codigo_canal NOT NULL REFERENCES canais_venda(codigo),
  preco_sugerido        NUMERIC(12,2) NOT NULL,
  preco_praticado       NUMERIC(12,2) NOT NULL,     -- pode ser ajustado manualmente
  preco_promocional     NUMERIC(12,2),
  margem_liquida_valor  NUMERIC(12,2) NOT NULL,
  margem_liquida_pct    NUMERIC(6,4) NOT NULL,
  detalhamento          JSONB NOT NULL,             -- memória de cálculo completa
  calculado_em          TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (variacao_id, canal)
);

-- =====================================================================
-- 3. TRAVA DE ESTOQUE E ANÚNCIOS POR CANAL
-- =====================================================================
CREATE TABLE regras_estoque (
  id                        SERIAL PRIMARY KEY,
  canal                     codigo_canal REFERENCES canais_venda(codigo), -- NULL = global
  fornecedor_id             UUID REFERENCES fornecedores(id),             -- NULL = todos
  percentual_publicado      NUMERIC(5,4) NOT NULL DEFAULT 0.6000,  -- publica 60% do estoque real
  estoque_minimo_pausa      INT NOT NULL DEFAULT 3,                -- abaixo disso: pausa o anúncio
  estoque_maximo_publicado  INT,                                   -- teto opcional (ex.: 50)
  ativo                     BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE anuncios_canal (
  id                 BIGSERIAL PRIMARY KEY,
  variacao_id        UUID NOT NULL REFERENCES produto_variacoes(id) ON DELETE CASCADE,
  canal              codigo_canal NOT NULL REFERENCES canais_venda(codigo),
  id_externo         TEXT,               -- ID do anúncio no marketplace / no hub
  id_externo_pai     TEXT,
  status             status_anuncio NOT NULL DEFAULT 'nao_publicado',
  estoque_enviado    INT,
  preco_enviado      NUMERIC(12,2),
  ultimo_sync_em     TIMESTAMPTZ,
  ultimo_erro        TEXT,
  UNIQUE (variacao_id, canal)
);
CREATE INDEX idx_anuncios_status ON anuncios_canal(canal, status);

-- =====================================================================
-- 4. CLIENTES, CARRINHOS E RECUPERAÇÃO
-- =====================================================================
CREATE TABLE clientes (
  id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nome                TEXT,
  email               CITEXT UNIQUE,
  whatsapp            VARCHAR(20),
  cpf                 VARCHAR(14),
  aceita_marketing    BOOLEAN NOT NULL DEFAULT false,   -- consentimento LGPD p/ WhatsApp/e-mail
  consentimento_em    TIMESTAMPTZ,
  criado_em           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE enderecos (
  id            BIGSERIAL PRIMARY KEY,
  cliente_id    UUID NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  cep           CHAR(8) NOT NULL,
  logradouro    TEXT NOT NULL,
  numero        TEXT NOT NULL,
  complemento   TEXT,
  bairro        TEXT NOT NULL,
  cidade        TEXT NOT NULL,
  uf            CHAR(2) NOT NULL,
  principal     BOOLEAN NOT NULL DEFAULT false
);

CREATE TABLE carrinhos (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  cliente_id            UUID REFERENCES clientes(id),
  sessao_id             TEXT NOT NULL,
  email                 CITEXT,
  whatsapp              VARCHAR(20),
  status                status_carrinho NOT NULL DEFAULT 'ativo',
  subtotal              NUMERIC(12,2) NOT NULL DEFAULT 0,
  cupom                 TEXT,
  utm                   JSONB NOT NULL DEFAULT '{}',   -- utm_source, fbclid, ttclid, gclid
  etapa_checkout        TEXT,                          -- carrinho | identificacao | entrega | pagamento
  ultima_atividade_em   TIMESTAMPTZ NOT NULL DEFAULT now(),
  abandonado_em         TIMESTAMPTZ,
  recuperado_em         TIMESTAMPTZ,
  criado_em             TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_carrinhos_abandono ON carrinhos(status, ultima_atividade_em);

CREATE TABLE carrinho_itens (
  id               BIGSERIAL PRIMARY KEY,
  carrinho_id      UUID NOT NULL REFERENCES carrinhos(id) ON DELETE CASCADE,
  variacao_id      UUID NOT NULL REFERENCES produto_variacoes(id),
  quantidade       INT NOT NULL CHECK (quantidade > 0),
  preco_unitario   NUMERIC(12,2) NOT NULL,
  UNIQUE (carrinho_id, variacao_id)
);

-- Cada tentativa de recuperação (carrinho abandonado OU Pix pendente)
CREATE TABLE recuperacoes (
  id               BIGSERIAL PRIMARY KEY,
  carrinho_id      UUID REFERENCES carrinhos(id) ON DELETE CASCADE,
  pedido_id        UUID,                        -- para Pix/boleto pendente (FK abaixo)
  tipo             TEXT NOT NULL CHECK (tipo IN ('carrinho_abandonado','pix_pendente','boleto_pendente')),
  canal_envio      TEXT NOT NULL DEFAULT 'whatsapp' CHECK (canal_envio IN ('whatsapp','email','sms')),
  tentativa        SMALLINT NOT NULL DEFAULT 1,  -- 1ª (30 min), 2ª (6 h), 3ª (24 h)
  mensagem         TEXT NOT NULL,
  cupom_oferecido  TEXT,
  status_envio     TEXT NOT NULL DEFAULT 'agendado'
                   CHECK (status_envio IN ('agendado','enviado','entregue','lido','erro','cancelado')),
  agendado_para    TIMESTAMPTZ NOT NULL,
  enviado_em       TIMESTAMPTZ,
  resposta_webhook JSONB
);
CREATE INDEX idx_recuperacoes_fila ON recuperacoes(status_envio, agendado_para);

-- =====================================================================
-- 5. PEDIDOS, PAGAMENTOS E ENVIOS (multicanal)
-- =====================================================================
CREATE TABLE pedidos (
  id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  numero                BIGSERIAL UNIQUE,            -- nº amigável (#100234)
  canal                 codigo_canal NOT NULL,
  id_externo            TEXT,                        -- nº do pedido no marketplace
  id_hub                TEXT,                        -- ID no Bling/Tiny/Magis5
  cliente_id            UUID REFERENCES clientes(id),
  carrinho_id           UUID REFERENCES carrinhos(id),
  status                status_pedido NOT NULL DEFAULT 'aguardando_pagamento',
  subtotal              NUMERIC(12,2) NOT NULL,
  desconto              NUMERIC(12,2) NOT NULL DEFAULT 0,
  frete_cobrado         NUMERIC(12,2) NOT NULL DEFAULT 0,
  total                 NUMERIC(12,2) NOT NULL,
  custo_total_produtos  NUMERIC(12,2),               -- soma dos custos no fornecedor
  tarifas_canal         NUMERIC(12,2),               -- comissão + tarifa fixa reais
  margem_liquida_real   NUMERIC(12,2),
  endereco_entrega      JSONB NOT NULL,
  utm                   JSONB NOT NULL DEFAULT '{}',
  criado_em             TIMESTAMPTZ NOT NULL DEFAULT now(),
  atualizado_em         TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (canal, id_externo)
);
CREATE INDEX idx_pedidos_status ON pedidos(status, criado_em DESC);
CREATE TRIGGER trg_pedidos_upd BEFORE UPDATE ON pedidos FOR EACH ROW EXECUTE FUNCTION fn_atualizar_timestamp();
ALTER TABLE recuperacoes ADD CONSTRAINT fk_recuperacao_pedido
  FOREIGN KEY (pedido_id) REFERENCES pedidos(id) ON DELETE CASCADE;

CREATE TABLE pedido_itens (
  id                  BIGSERIAL PRIMARY KEY,
  pedido_id           UUID NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
  variacao_id         UUID REFERENCES produto_variacoes(id),
  sku                 VARCHAR(80) NOT NULL,
  titulo              TEXT NOT NULL,
  quantidade          INT NOT NULL CHECK (quantidade > 0),
  preco_unitario      NUMERIC(12,2) NOT NULL,
  custo_unitario      NUMERIC(12,2),
  fornecedor_id       UUID REFERENCES fornecedores(id),
  pedido_fornecedor   TEXT,      -- nº do pedido feito no fornecedor (dropshipping)
  status_fornecedor   TEXT
);
ALTER TABLE avaliacoes ADD CONSTRAINT fk_avaliacao_item
  FOREIGN KEY (pedido_item_id) REFERENCES pedido_itens(id) ON DELETE SET NULL;

CREATE TABLE pagamentos (
  id                  BIGSERIAL PRIMARY KEY,
  pedido_id           UUID NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
  gateway             TEXT NOT NULL DEFAULT 'mercado_pago',
  id_gateway          TEXT UNIQUE,
  metodo              metodo_pagamento NOT NULL,
  status              status_pagamento NOT NULL DEFAULT 'pendente',
  valor               NUMERIC(12,2) NOT NULL,
  parcelas            SMALLINT DEFAULT 1,
  pix_copia_cola      TEXT,
  pix_expira_em       TIMESTAMPTZ,
  boleto_url          TEXT,
  aprovado_em         TIMESTAMPTZ,
  payload             JSONB,
  criado_em           TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE envios (
  id                  BIGSERIAL PRIMARY KEY,
  pedido_id           UUID NOT NULL REFERENCES pedidos(id) ON DELETE CASCADE,
  transportadora      TEXT,              -- Correios, Jadlog, Mercado Envios, Shopee Xpress…
  codigo_rastreio     TEXT,
  url_etiqueta        TEXT,              -- etiqueta gerada pelo marketplace/hub
  prazo_estimado      DATE,
  status              TEXT,
  eventos             JSONB NOT NULL DEFAULT '[]',
  postado_em          TIMESTAMPTZ,
  entregue_em         TIMESTAMPTZ
);

-- =====================================================================
-- 6. INTELIGÊNCIA ARTIFICIAL
-- =====================================================================
CREATE TABLE conteudos_ia (
  id               BIGSERIAL PRIMARY KEY,
  produto_id       UUID NOT NULL REFERENCES produtos(id) ON DELETE CASCADE,
  tipo             tipo_conteudo_ia NOT NULL,
  versao           INT NOT NULL DEFAULT 1,
  conteudo         JSONB NOT NULL,       -- saída estruturada da IA
  aprovado         BOOLEAN NOT NULL DEFAULT false,
  aprovado_por     TEXT,
  criado_em        TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (produto_id, tipo, versao)
);

CREATE TABLE ia_execucoes (
  id                BIGSERIAL PRIMARY KEY,
  tipo              tipo_conteudo_ia NOT NULL,
  provedor          TEXT NOT NULL,          -- groq | openai
  modelo            TEXT NOT NULL,
  referencia_id     TEXT,                   -- produto, carrinho ou conversa
  tokens_entrada    INT,
  tokens_saida      INT,
  custo_estimado    NUMERIC(10,6),          -- USD
  duracao_ms        INT,
  sucesso           BOOLEAN NOT NULL,
  erro              TEXT,
  criado_em         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_ia_execucoes_data ON ia_execucoes(criado_em DESC);

-- Base de conhecimento do vendedor virtual (políticas, trocas, prazos)
CREATE TABLE base_conhecimento (
  id            SERIAL PRIMARY KEY,
  topico        TEXT NOT NULL,              -- trocas | prazos | pagamento | medidas
  pergunta      TEXT NOT NULL,
  resposta      TEXT NOT NULL,
  ativo         BOOLEAN NOT NULL DEFAULT true
);

CREATE TABLE termos_proibidos (
  termo         TEXT PRIMARY KEY,
  motivo        TEXT NOT NULL,             -- marca de terceiros | promessa enganosa | política do canal
  canais        codigo_canal[]             -- NULL = todos
);

-- =====================================================================
-- 7. RASTREAMENTO / PIXELS / CONFIGURAÇÕES
-- =====================================================================
CREATE TABLE configuracoes (
  chave          TEXT PRIMARY KEY,           -- ex.: meta_pixel_id, tiktok_pixel_id, gtm_id
  valor          TEXT,
  secreto        BOOLEAN NOT NULL DEFAULT false,  -- tokens CAPI/Events API (criptografar)
  atualizado_em  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Fila de eventos server-side (CAPI / TikTok Events API / GA4 Measurement Protocol)
CREATE TABLE eventos_rastreamento (
  id              BIGSERIAL PRIMARY KEY,
  event_id        UUID NOT NULL DEFAULT gen_random_uuid(), -- mesmo ID no pixel do navegador (deduplicação)
  nome            TEXT NOT NULL CHECK (nome IN ('PageView','ViewContent','AddToCart','InitiateCheckout','Purchase')),
  valor           NUMERIC(12,2),
  moeda           CHAR(3) NOT NULL DEFAULT 'BRL',
  pedido_id       UUID REFERENCES pedidos(id),
  dados_usuario   JSONB,                -- hashes SHA-256 (e-mail, telefone), IP, user agent, fbp, fbc, ttclid
  dados_custom    JSONB,
  enviado_meta    BOOLEAN NOT NULL DEFAULT false,
  enviado_tiktok  BOOLEAN NOT NULL DEFAULT false,
  enviado_ga4     BOOLEAN NOT NULL DEFAULT false,
  tentativas      SMALLINT NOT NULL DEFAULT 0,
  criado_em       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_eventos_pendentes ON eventos_rastreamento(criado_em)
  WHERE NOT (enviado_meta AND enviado_tiktok AND enviado_ga4);

-- =====================================================================
-- 8. INTEGRAÇÃO HUB/ERP E LOGS DE SINCRONIZAÇÃO
-- =====================================================================
CREATE TABLE integracoes_hub (
  id              SERIAL PRIMARY KEY,
  provedor        TEXT NOT NULL CHECK (provedor IN ('bling','tiny','magis5','outro')),
  ativo           BOOLEAN NOT NULL DEFAULT false,
  credenciais     JSONB NOT NULL DEFAULT '{}',   -- tokens OAuth (criptografados na aplicação)
  token_expira_em TIMESTAMPTZ,
  config          JSONB NOT NULL DEFAULT '{}'    -- mapeamento de lojas/canais no hub
);

-- Webhooks recebidos (idempotência: o mesmo evento nunca é processado duas vezes)
CREATE TABLE webhooks_recebidos (
  id              BIGSERIAL PRIMARY KEY,
  origem          TEXT NOT NULL,           -- mercado_pago | bling | tiny | magis5 | fornecedor
  id_evento       TEXT NOT NULL,
  tipo_evento     TEXT,
  payload         JSONB NOT NULL,
  processado      BOOLEAN NOT NULL DEFAULT false,
  erro            TEXT,
  recebido_em     TIMESTAMPTZ NOT NULL DEFAULT now(),
  processado_em   TIMESTAMPTZ,
  UNIQUE (origem, id_evento)
);

CREATE TABLE logs_sincronizacao (
  id              BIGSERIAL PRIMARY KEY,
  direcao         TEXT NOT NULL CHECK (direcao IN ('entrada','saida')),
  origem          TEXT NOT NULL,           -- fornecedor | hub | marketplace | feed
  canal           codigo_canal,
  entidade        TEXT NOT NULL,           -- estoque | preco | pedido | rastreio | anuncio
  entidade_id     TEXT,
  status          status_sync NOT NULL,
  mensagem        TEXT,                    -- sempre em PT-BR
  detalhes        JSONB,
  duracao_ms      INT,
  criado_em       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_logs_sync ON logs_sincronizacao(entidade, criado_em DESC);
CREATE INDEX idx_logs_sync_erros ON logs_sincronizacao(criado_em DESC) WHERE status = 'erro';

-- =====================================================================
-- VIEW: variações prontas para os feeds (já com trava de estoque aplicada)
-- =====================================================================
CREATE OR REPLACE VIEW vw_variacoes_feed AS
SELECT
  v.id              AS variacao_id,
  v.sku,
  v.gtin,
  v.cor,
  v.tamanho,
  v.estoque_publicado,
  p.id              AS produto_id,
  p.sku_pai,
  p.slug,
  p.titulo,
  p.descricao_html,
  p.marca,
  p.genero,
  p.faixa_etaria,
  p.material,
  c.google_product_category,
  c.nome            AS categoria_nome,
  pc.preco_praticado,
  pc.preco_promocional,
  (SELECT array_agg(i.url ORDER BY (i.variacao_id = v.id) DESC, i.ordem)
     FROM produto_imagens i
    WHERE i.produto_id = p.id AND (i.variacao_id IS NULL OR i.variacao_id = v.id)) AS imagens
FROM produto_variacoes v
JOIN produtos p        ON p.id = v.produto_id
LEFT JOIN categorias c ON c.id = p.categoria_id
JOIN precos_canal pc   ON pc.variacao_id = v.id AND pc.canal = 'loja_propria'
WHERE p.status = 'ativo' AND v.ativo;
