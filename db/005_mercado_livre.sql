-- =====================================================================
-- Brezzo Shop — Integração direta com o Mercado Livre
-- Rode depois de db/004_plataformas.sql. Pode rodar mais de uma vez.
-- =====================================================================

-- ID do envio no marketplace (Mercado Envios): usado para baixar a etiqueta
ALTER TABLE envios ADD COLUMN IF NOT EXISTS id_externo TEXT;
CREATE UNIQUE INDEX IF NOT EXISTS uq_envios_id_externo ON envios (id_externo) WHERE id_externo IS NOT NULL;

-- Categoria do Mercado Livre escolhida para o produto (sobrescreve a sugestão automática)
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS ml_categoria_id TEXT;
-- Atributos extras exigidos pela categoria do ML (ex.: {"MATERIAL":"Algodão"})
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS ml_atributos JSONB NOT NULL DEFAULT '{}';

CREATE INDEX IF NOT EXISTS idx_anuncios_externo ON anuncios_canal (canal, id_externo_pai);
