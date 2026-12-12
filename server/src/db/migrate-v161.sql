-- v161 — Central do Assistente, fase 2: rascunhos da IA (resposta de pergunta e título de anúncio).
-- O rascunho só vira ação com clique seu: resposta → "Aprovar e publicar" (publica no ML);
-- título → copiar/abrir no ML e "Marcar como usado" (o sistema não altera o anúncio sozinho).
CREATE TABLE IF NOT EXISTS assistente_rascunhos (
  id           BIGSERIAL PRIMARY KEY,
  tipo         TEXT NOT NULL CHECK (tipo IN ('resposta', 'titulo')),
  ref          TEXT NOT NULL,                 -- resposta: questions.ml_id · título: items.ml_id
  texto        TEXT NOT NULL,                 -- o que a IA escreveu (a versão publicada fica em texto_final)
  texto_final  TEXT,
  extra        JSONB,                          -- faltou[], porque[], titulo_atual, fontes usadas…
  status       TEXT NOT NULL DEFAULT 'rascunho' CHECK (status IN ('rascunho', 'publicado', 'usado', 'descartado')),
  modelo       TEXT,
  criado_por   TEXT,
  decidido_por TEXT,
  criado_em    TIMESTAMPTZ NOT NULL DEFAULT now(),
  decidido_em  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS assistente_rascunhos_ref_idx ON assistente_rascunhos (tipo, ref, criado_em DESC);
