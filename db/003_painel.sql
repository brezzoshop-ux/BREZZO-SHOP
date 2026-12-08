-- =====================================================================
-- Brezzo Shop — Painel: radar de oportunidades, interesses de clientes
-- e catálogo de integrações. Rode depois de schema.sql e 002_seguranca.sql:
--   npm run db:painel
-- =====================================================================

-- Radar de oportunidades: produtos em alta encontrados pela IA, aguardando aprovação
CREATE TABLE IF NOT EXISTS oportunidades_produto (
  id                  BIGSERIAL PRIMARY KEY,
  fonte               TEXT NOT NULL,                 -- ex.: mercado_livre_tendencias
  termo               TEXT NOT NULL,                 -- termo de busca em alta
  titulo_sugerido     TEXT,
  categoria_sugerida  TEXT,
  url_referencia      TEXT,
  preco_mercado       NUMERIC(12,2),                 -- preço mediano praticado no canal
  custo_estimado      NUMERIC(12,2),                 -- ESTIMATIVA da IA: confirmar com o fornecedor
  margem_estimada     NUMERIC(5,4),                  -- (preço − custo − taxas) ÷ preço
  pontuacao           SMALLINT,                      -- 0 a 100
  risco_marca         BOOLEAN NOT NULL DEFAULT false,-- possível réplica/marca registrada
  justificativa       TEXT,
  dados               JSONB NOT NULL DEFAULT '{}',
  status              TEXT NOT NULL DEFAULT 'pendente'
                      CHECK (status IN ('pendente','aprovada','descartada')),
  decidido_por        UUID REFERENCES usuarios_admin(id),
  decidido_em         TIMESTAMPTZ,
  criado_em           TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (fonte, termo)
);
CREATE INDEX IF NOT EXISTS idx_oportunidades_fila ON oportunidades_produto(status, pontuacao DESC);

-- Clientes captados na loja (com consentimento LGPD) e o que eles procuram
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS origem TEXT;            -- ex.: vitrine_whatsapp, checkout
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS ultimo_contato_em TIMESTAMPTZ;
ALTER TABLE clientes ADD COLUMN IF NOT EXISTS texto_consentimento TEXT; -- texto exato aceito pelo cliente
CREATE UNIQUE INDEX IF NOT EXISTS idx_clientes_whatsapp ON clientes(whatsapp) WHERE whatsapp IS NOT NULL;

CREATE TABLE IF NOT EXISTS interesses_cliente (
  id           BIGSERIAL PRIMARY KEY,
  cliente_id   UUID NOT NULL REFERENCES clientes(id) ON DELETE CASCADE,
  tipo         TEXT NOT NULL CHECK (tipo IN ('categoria','busca','produto')),
  valor        TEXT NOT NULL,
  origem       TEXT,
  criado_em    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (cliente_id, tipo, valor)
);
CREATE INDEX IF NOT EXISTS idx_interesses_valor ON interesses_cliente(tipo, valor);
