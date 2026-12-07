-- =====================================================================
-- Brezzo Shop — Migração 002: Segurança e Antifraude
-- Rodar depois de schema.sql:  psql "$DATABASE_URL" -f db/002_seguranca.sql
-- =====================================================================

CREATE TYPE decisao_risco AS ENUM ('aprovar', 'revisar', 'recusar');
CREATE TYPE tipo_bloqueio AS ENUM ('cpf', 'email', 'telefone', 'ip', 'dispositivo', 'cep', 'cartao_bin_final');

-- ---------------------------------------------------------------------
-- Antifraude
-- ---------------------------------------------------------------------

-- Lista de bloqueio (e de confiança) — preenchida manualmente ou por chargeback
CREATE TABLE listas_bloqueio (
  id            BIGSERIAL PRIMARY KEY,
  tipo          tipo_bloqueio NOT NULL,
  valor_hash    CHAR(64) NOT NULL,           -- SHA-256 do valor normalizado (LGPD: não guarda o dado puro)
  confiavel     BOOLEAN NOT NULL DEFAULT false, -- true = lista branca (cliente recorrente verificado)
  motivo        TEXT NOT NULL,               -- chargeback | fraude confirmada | revisão manual
  pedido_id     UUID REFERENCES pedidos(id),
  expira_em     TIMESTAMPTZ,                 -- NULL = permanente
  criado_por    TEXT NOT NULL DEFAULT 'sistema',
  criado_em     TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (tipo, valor_hash)
);

-- Cada análise de risco feita antes de cobrar
CREATE TABLE avaliacoes_risco (
  id              BIGSERIAL PRIMARY KEY,
  pedido_id       UUID REFERENCES pedidos(id) ON DELETE CASCADE,
  carrinho_id     UUID REFERENCES carrinhos(id),
  pontuacao       SMALLINT NOT NULL CHECK (pontuacao BETWEEN 0 AND 100),
  decisao         decisao_risco NOT NULL,
  regras_acionadas JSONB NOT NULL DEFAULT '[]',  -- [{codigo, pontos, descricao}]
  ip              INET,
  dispositivo_id  TEXT,                          -- device_id do Mercado Pago / fingerprint
  revisado_por    TEXT,
  decisao_final   decisao_risco,                 -- após revisão manual
  revisado_em     TIMESTAMPTZ,
  criado_em       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_risco_revisar ON avaliacoes_risco(criado_em DESC) WHERE decisao = 'revisar' AND decisao_final IS NULL;

-- Tentativas de pagamento (detecta teste de cartão: muitos cartões / recusas seguidas)
CREATE TABLE tentativas_pagamento (
  id               BIGSERIAL PRIMARY KEY,
  pedido_id        UUID REFERENCES pedidos(id) ON DELETE CASCADE,
  cpf_hash         CHAR(64),
  email_hash       CHAR(64),
  ip               INET,
  dispositivo_id   TEXT,
  cartao_final     CHAR(4),
  cartao_bin       CHAR(6),
  metodo           metodo_pagamento NOT NULL,
  aprovado         BOOLEAN NOT NULL,
  motivo_recusa    TEXT,
  criado_em        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_tentativas_cpf ON tentativas_pagamento(cpf_hash, criado_em DESC);
CREATE INDEX idx_tentativas_ip  ON tentativas_pagamento(ip, criado_em DESC);
CREATE INDEX idx_tentativas_disp ON tentativas_pagamento(dispositivo_id, criado_em DESC);

-- Chargebacks / contestações
CREATE TABLE contestacoes (
  id               BIGSERIAL PRIMARY KEY,
  pedido_id        UUID NOT NULL REFERENCES pedidos(id),
  id_gateway       TEXT UNIQUE,
  motivo           TEXT,
  valor            NUMERIC(12,2) NOT NULL,
  status           TEXT NOT NULL DEFAULT 'aberta'
                   CHECK (status IN ('aberta','documentacao_enviada','ganha','perdida')),
  prazo_resposta   DATE,
  evidencias       JSONB NOT NULL DEFAULT '[]',   -- rastreio, comprovante de entrega, conversas
  criado_em        TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS status_risco decisao_risco;
ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS ip_compra INET;
ALTER TABLE pedidos ADD COLUMN IF NOT EXISTS dispositivo_id TEXT;

-- ---------------------------------------------------------------------
-- Painel administrativo: usuários, 2FA, sessões e auditoria
-- ---------------------------------------------------------------------
CREATE TABLE usuarios_admin (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  nome               TEXT NOT NULL,
  email              CITEXT NOT NULL UNIQUE,
  senha_hash         TEXT NOT NULL,               -- scrypt: sal$hash
  totp_segredo       TEXT,                        -- base32; obrigatório para entrar
  papel              TEXT NOT NULL DEFAULT 'operador'
                     CHECK (papel IN ('dono','operador','atendimento')),
  tentativas_falhas  SMALLINT NOT NULL DEFAULT 0,
  bloqueado_ate      TIMESTAMPTZ,
  ultimo_login_em    TIMESTAMPTZ,
  ativo              BOOLEAN NOT NULL DEFAULT true,
  criado_em          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE sessoes_admin (
  token_hash     CHAR(64) PRIMARY KEY,           -- SHA-256 do token do cookie
  usuario_id     UUID NOT NULL REFERENCES usuarios_admin(id) ON DELETE CASCADE,
  ip             INET,
  user_agent     TEXT,
  expira_em      TIMESTAMPTZ NOT NULL,
  criado_em      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_sessoes_usuario ON sessoes_admin(usuario_id);

-- Tudo o que muda preço, estoque, pedido, pagamento ou configuração fica registrado
CREATE TABLE auditoria_admin (
  id            BIGSERIAL PRIMARY KEY,
  usuario_id    UUID REFERENCES usuarios_admin(id),
  acao          TEXT NOT NULL,          -- ex.: preco.alterado, pedido.cancelado, pixel.token_alterado
  entidade      TEXT,
  entidade_id   TEXT,
  antes         JSONB,
  depois        JSONB,
  ip            INET,
  criado_em     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX idx_auditoria_data ON auditoria_admin(criado_em DESC);

-- ---------------------------------------------------------------------
-- Limite de requisições (anti-robô) compartilhado entre instâncias
-- ---------------------------------------------------------------------
CREATE UNLOGGED TABLE limites_requisicao (
  chave        TEXT PRIMARY KEY,         -- rota:ip
  contador     INT NOT NULL,
  janela_fim   TIMESTAMPTZ NOT NULL
);

-- Incrementa e devolve o contador da janela atual (atômico)
CREATE OR REPLACE FUNCTION fn_contar_requisicao(p_chave TEXT, p_janela_seg INT) RETURNS INT AS $$
  INSERT INTO limites_requisicao AS l (chave, contador, janela_fim)
  VALUES (p_chave, 1, now() + make_interval(secs => p_janela_seg))
  ON CONFLICT (chave) DO UPDATE SET
    contador   = CASE WHEN l.janela_fim < now() THEN 1 ELSE l.contador + 1 END,
    janela_fim = CASE WHEN l.janela_fim < now() THEN now() + make_interval(secs => p_janela_seg) ELSE l.janela_fim END
  RETURNING contador;
$$ LANGUAGE sql;

-- Configurações de segurança (valores iniciais)
INSERT INTO configuracoes (chave, valor, secreto) VALUES
  ('antifraude_limite_revisar', '40', false),
  ('antifraude_limite_recusar', '70', false),
  ('antifraude_valor_alto', '500.00', false),
  ('turnstile_site_key', NULL, false),
  ('turnstile_secret', NULL, true)
ON CONFLICT DO NOTHING;
