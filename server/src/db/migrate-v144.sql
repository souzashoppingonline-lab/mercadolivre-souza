-- v144 — Devoluções → aba "Provas / Recuperação" (pedido do usuário, 07/12/2026: "estamos perdendo muito dinheiro em devolução").
-- Uma ocorrência por pedido contestado: texto de contraprova, o que aconteceu, evidências (fotos/vídeos/documentos
-- com legenda), motivo padronizado, status do processo, prazo e o dinheiro (prejuízo / recuperado), com histórico
-- (auditoria de cada alteração + chamados abertos). Fases 1–3 do plano. Ver .claude/devolucao-provas.md.

CREATE TABLE IF NOT EXISTS devolucao_provas (
  id               BIGSERIAL PRIMARY KEY,
  return_id        BIGINT,                 -- returns.id (sem FK de propósito: a devolução pode ser regravada pelo sync)
  store_id         BIGINT,
  order_id         TEXT NOT NULL,          -- nº do pedido (ML) — também aceita o pack, a rota resolve para o pedido
  claim_id         TEXT,
  item_id          TEXT,
  sku              TEXT,                   -- SKU do vendedor (busca por SKU)
  comprador        TEXT,                   -- buyer_nickname (detecção de reincidência)
  titulo           TEXT,
  motivo           TEXT CHECK (motivo IN ('avaria_transporte', 'embalagem_violada', 'produto_diferente', 'defeito', 'faltando_peca',
                                          'arrependimento', 'nao_recebido', 'devolvido_errado', 'uso_indevido', 'outro')),
  contra_prova     TEXT,                   -- argumentação para contestação
  o_que_houve      TEXT,                   -- o que aconteceu e por que ocorreu a devolução
  video_link       TEXT,                   -- link externo de vídeo (opcional; vídeos enviados ficam em anexos)
  status           TEXT NOT NULL DEFAULT 'em_analise'
                   CHECK (status IN ('em_analise', 'prova_finalizada', 'contestacao_aberta', 'devolucao_concluida', 'recuperado', 'prejuizo_confirmado')),
  prejuizo         NUMERIC(12,2),          -- R$ perdido (obrigatório para finalizar e em prejuizo_confirmado)
  valor_recuperado NUMERIC(12,2),          -- R$ recuperado (status recuperado)
  data_ocorrencia  DATE NOT NULL DEFAULT CURRENT_DATE,
  data_conclusao   DATE,                   -- preenchida ao fechar (devolucao_concluida/recuperado/prejuizo_confirmado)
  prazo_contestacao TIMESTAMPTZ,           -- prazo informado à mão; sem ele vale o prazo da reclamação no ML (returns.raw_data)
  afetou_reputacao TEXT CHECK (afetou_reputacao IN ('sim', 'nao')),   -- a reclamação afetou a reputação? NULL = ainda não sabe
  contestacao_em   DATE,                   -- 1ª vez que foi para contestacao_aberta (conta "quantidade de contestações")
  criado_por       TEXT,
  analisado_por    TEXT,                   -- quem finalizou a prova (responsabilidade operacional)
  atualizado_por   TEXT,
  apagado_em       TIMESTAMPTZ,            -- exclusão lógica: nada some de verdade (auditoria / evita perda)
  apagado_por      TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_devprovas_data   ON devolucao_provas (data_ocorrencia DESC);
CREATE INDEX IF NOT EXISTS idx_devprovas_status ON devolucao_provas (status);
CREATE INDEX IF NOT EXISTS idx_devprovas_store  ON devolucao_provas (store_id);
CREATE INDEX IF NOT EXISTS idx_devprovas_sku    ON devolucao_provas (sku);
CREATE INDEX IF NOT EXISTS idx_devprovas_compr  ON devolucao_provas (comprador);
-- Um pedido = uma ocorrência ativa (evita duplicidade). A excluída não conta.
CREATE UNIQUE INDEX IF NOT EXISTS uidx_devprovas_order ON devolucao_provas (order_id) WHERE apagado_em IS NULL;

-- Evidências: foto (vai DENTRO do PDF), vídeo e documento (PDF/imagem). Cada uma com legenda própria.
-- token = identifica o arquivo no link do QR Code; o link só abre com assinatura válida e dentro do prazo (link temporário).
CREATE TABLE IF NOT EXISTS devolucao_prova_anexos (
  id            BIGSERIAL PRIMARY KEY,
  prova_id      BIGINT NOT NULL REFERENCES devolucao_provas(id) ON DELETE CASCADE,
  tipo          TEXT NOT NULL CHECK (tipo IN ('foto', 'video', 'documento')),
  file_path     TEXT NOT NULL,
  mime          TEXT NOT NULL,
  nome_original TEXT,
  file_size     BIGINT,
  sha256        TEXT,                      -- integridade do arquivo (prova que não foi alterado)
  legenda       TEXT,
  ordem         INT NOT NULL DEFAULT 0,
  token         TEXT NOT NULL UNIQUE,
  enviado_por   TEXT,
  apagado_em    TIMESTAMPTZ,               -- exclusão lógica: o arquivo fica no disco
  apagado_por   TEXT,                      -- 'retencao-3-meses' quando o vídeo foi apagado pela retenção
  expurgado_em  TIMESTAMPTZ,               -- arquivo APAGADO do disco (vídeos: 3 meses após o envio — o link do Drive fica no campo)
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_devprova_anexos_prova ON devolucao_prova_anexos (prova_id, ordem, id);

-- Histórico de cada ocorrência: auditoria (quem mudou o quê, antes → depois), mudanças de status, evidências
-- enviadas/removidas e chamados abertos no ML (nº do chamado + anotação). Só INSERT — nunca é editado.
CREATE TABLE IF NOT EXISTS devolucao_prova_historico (
  id             BIGSERIAL PRIMARY KEY,
  prova_id       BIGINT NOT NULL REFERENCES devolucao_provas(id) ON DELETE CASCADE,
  tipo           TEXT NOT NULL CHECK (tipo IN ('criada', 'alteracao', 'status', 'anexo', 'chamado', 'nota', 'excluida')),
  descricao      TEXT,
  chamado_numero TEXT,
  dados          JSONB,                    -- { campo: [antes, depois] } na auditoria
  usuario        TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_devprova_hist_prova ON devolucao_prova_historico (prova_id, created_at DESC);
