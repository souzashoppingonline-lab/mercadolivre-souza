-- v160 — Central do Assistente (fase 1): o que você fez com cada aviso.
-- Um aviso (card) é montado na hora a partir do que o sistema já tem; aqui fica só a sua decisão.
--   feito      → some enquanto o conteúdo for o mesmo (assinatura); volta se mudar.
--   silenciado → some até "ate" (1, 3 ou 7 dias), mesmo que mude.
CREATE TABLE IF NOT EXISTS assistente_acoes (
  card_id     TEXT PRIMARY KEY,
  acao        TEXT NOT NULL CHECK (acao IN ('feito', 'silenciado')),
  assinatura  TEXT,
  ate         TIMESTAMPTZ,
  usuario     TEXT,
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- Histórico (nunca apaga): quem fez o quê e quando.
CREATE TABLE IF NOT EXISTS assistente_historico (
  id        BIGSERIAL PRIMARY KEY,
  card_id   TEXT NOT NULL,
  tipo      TEXT,
  titulo    TEXT,
  acao      TEXT NOT NULL,
  usuario   TEXT,
  criado_em TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assistente_historico_criado_idx ON assistente_historico (criado_em DESC);
