-- =====================================================================
-- Brezzo Shop — Produtos vindos de plataformas de dropshipping (CJ, AliExpress)
--   npm run db:plataformas
-- =====================================================================
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS plataforma_origem TEXT;      -- cj | aliexpress
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS id_na_plataforma TEXT;       -- pid da CJ / product_id do AliExpress
ALTER TABLE produtos ADD COLUMN IF NOT EXISTS envia_do_brasil BOOLEAN;     -- false = importação (prazo longo + impostos)
CREATE UNIQUE INDEX IF NOT EXISTS idx_produtos_plataforma ON produtos(plataforma_origem, id_na_plataforma)
  WHERE plataforma_origem IS NOT NULL;

-- Estados de autorização OAuth (Mercado Livre, AliExpress): evita que outra pessoa conecte a conta dela
CREATE TABLE IF NOT EXISTS oauth_estados (
  estado      TEXT PRIMARY KEY,
  plataforma  TEXT NOT NULL,
  usuario_id  UUID REFERENCES usuarios_admin(id),
  expira_em   TIMESTAMPTZ NOT NULL DEFAULT now() + interval '15 minutes'
);
