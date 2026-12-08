-- v149 — Provas / Recuperação → sub-aba "Anúncios" + feedback de erros de anúncio para o Claude Code
-- (pedido do usuário, 08/12/2026: "tabela para dar feedbacks de erros de anúncio — pedidos, vendas, devolução — para o
-- Claude Code; relatórios completos sobre devolução, cancelamentos e prejuízos"). Escolha do usuário: os DOIS juntos —
-- relatório automático por anúncio + anotações da equipe. Ver .claude/devolucao-provas.md e .claude/mcp-postgres.md.

-- 1) Anotações de erro por anúncio (equipe, ocorrência de devolução ou Claude via MCP). Nunca apagada: muda de status.
CREATE TABLE IF NOT EXISTS anuncio_feedbacks (
  id            BIGSERIAL PRIMARY KEY,
  item_id       TEXT NOT NULL,                -- MLB do anúncio
  store_id      BIGINT,
  sku           TEXT,
  titulo        TEXT,                         -- foto do título no momento da anotação
  categoria     TEXT NOT NULL DEFAULT 'outro'
                CHECK (categoria IN ('foto', 'descricao', 'medida', 'cor_variacao', 'titulo', 'preco', 'estoque', 'embalagem',
                                     'envio', 'qualidade_produto', 'outro')),
  descricao     TEXT NOT NULL,                -- o erro encontrado
  origem        TEXT NOT NULL DEFAULT 'equipe' CHECK (origem IN ('equipe', 'devolucao', 'claude', 'sistema')),
  order_id      TEXT,                         -- pedido que revelou o erro (opcional)
  prova_id      BIGINT,                       -- ocorrência de devolução ligada (opcional)
  status        TEXT NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'em_correcao', 'corrigido', 'descartado')),
  correcao      TEXT,                         -- o que foi feito para corrigir
  criado_por    TEXT,
  resolvido_por TEXT,
  resolvido_em  TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS idx_anuncio_feedbacks_item   ON anuncio_feedbacks (item_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_anuncio_feedbacks_status ON anuncio_feedbacks (status);

-- 2) Relatório por anúncio (fonte ÚNICA — a tela e o Claude/MCP usam a mesma conta). Período em datas de São Paulo.
--    Vendas/cancelamentos por orders.date_created; devoluções por returns.date (sem cancel_purchase/cancel_sale, que já
--    contam como cancelamento); prejuízo = returns.prejuizo (o confirmado nas Provas é copiado para lá);
--    recuperado = Provas concluídas no período. pontos = ordem de gravidade; diagnostico = texto curto para agir.
CREATE OR REPLACE FUNCTION relatorio_anuncios(p_de date, p_ate date, p_store bigint DEFAULT NULL)
RETURNS TABLE (
  item_id TEXT, store_id BIGINT, loja TEXT, titulo TEXT, sku TEXT,
  pedidos_total INT, vendas INT, unidades INT, faturamento NUMERIC,
  cancelados INT, cancel_comprador INT, cancel_mediacao INT, cancel_envio INT, cancel_outros INT, valor_cancelado NUMERIC, cancel_pct NUMERIC,
  devolucoes INT, devolucoes_abertas INT, devolucao_pct NUMERIC, motivo_devolucao TEXT, valor_devolvido NUMERIC,
  prejuizo NUMERIC, recuperado NUMERIC, provas_abertas INT, feedbacks INT, feedbacks_pendentes INT,
  pontos INT, diagnostico TEXT
) LANGUAGE sql STABLE AS $fn$
  WITH per AS (
    SELECT (p_de::timestamp AT TIME ZONE 'America/Sao_Paulo') AS ini, ((p_ate + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo') AS fim
  ), v AS (
    SELECT o.item_id, max(o.store_id) AS store_id,
           (array_agg(o.title ORDER BY o.date_created DESC))[1] AS titulo,
           (array_agg(o.raw_data->'order_items'->0->'item'->>'seller_sku' ORDER BY o.date_created DESC))[1] AS sku,
           count(*)::int AS pedidos_total,
           count(*) FILTER (WHERE o.status <> 'cancelled')::int AS vendas,
           COALESCE(sum(o.quantity) FILTER (WHERE o.status <> 'cancelled'), 0)::int AS unidades,
           COALESCE(sum(o.total_amount) FILTER (WHERE o.status <> 'cancelled'), 0) AS faturamento,
           count(*) FILTER (WHERE o.status = 'cancelled')::int AS cancelados,
           count(*) FILTER (WHERE o.status = 'cancelled' AND o.raw_data->'cancel_detail'->>'group' = 'buyer')::int AS cancel_comprador,
           count(*) FILTER (WHERE o.status = 'cancelled' AND o.raw_data->'cancel_detail'->>'group' = 'mediations')::int AS cancel_mediacao,
           count(*) FILTER (WHERE o.status = 'cancelled' AND o.raw_data->'cancel_detail'->>'group' = 'shipment')::int AS cancel_envio,
           COALESCE(sum(o.total_amount) FILTER (WHERE o.status = 'cancelled'), 0) AS valor_cancelado
      FROM orders o, per
     WHERE o.item_id IS NOT NULL AND o.date_created >= per.ini AND o.date_created < per.fim
       AND (p_store IS NULL OR o.store_id = p_store)
     GROUP BY o.item_id
  ), d AS (
    SELECT o.item_id, count(*)::int AS devolucoes, count(*) FILTER (WHERE r.status = 'opened')::int AS devolucoes_abertas,
           COALESCE(sum(r.prejuizo), 0) AS prejuizo, COALESCE(sum(r.amount), 0) AS valor_devolvido,
           mode() WITHIN GROUP (ORDER BY COALESCE(cr.detail, r.reason)) AS motivo
      FROM returns r JOIN orders o ON o.ml_id = r.order_id LEFT JOIN claim_reasons cr ON cr.id = r.reason, per
     WHERE o.item_id IS NOT NULL AND r.date >= per.ini AND r.date < per.fim
       AND COALESCE(r.raw_data->>'type', '') NOT IN ('cancel_purchase', 'cancel_sale')
       AND (p_store IS NULL OR o.store_id = p_store)
     GROUP BY o.item_id
  ), pv AS (
    SELECT item_id,
           COALESCE(sum(valor_recuperado) FILTER (WHERE COALESCE(data_conclusao, data_ocorrencia) BETWEEN p_de AND p_ate), 0) AS recuperado,
           count(*) FILTER (WHERE status NOT IN ('devolucao_concluida', 'recuperado', 'prejuizo_confirmado'))::int AS provas_abertas
      FROM devolucao_provas WHERE apagado_em IS NULL AND item_id IS NOT NULL GROUP BY item_id
  ), f AS (
    SELECT af.item_id, count(*)::int AS feedbacks, count(*) FILTER (WHERE af.status IN ('pendente', 'em_correcao'))::int AS pendentes
      FROM anuncio_feedbacks af GROUP BY af.item_id
  ), base AS (
    SELECT COALESCE(v.item_id, d.item_id) AS item_id, v.store_id, v.titulo, v.sku,
           COALESCE(v.pedidos_total, 0) AS pedidos_total, COALESCE(v.vendas, 0) AS vendas, COALESCE(v.unidades, 0) AS unidades,
           COALESCE(v.faturamento, 0) AS faturamento, COALESCE(v.cancelados, 0) AS cancelados,
           COALESCE(v.cancel_comprador, 0) AS cancel_comprador, COALESCE(v.cancel_mediacao, 0) AS cancel_mediacao,
           COALESCE(v.cancel_envio, 0) AS cancel_envio, COALESCE(v.valor_cancelado, 0) AS valor_cancelado,
           COALESCE(d.devolucoes, 0) AS devolucoes, COALESCE(d.devolucoes_abertas, 0) AS devolucoes_abertas, d.motivo,
           COALESCE(d.valor_devolvido, 0) AS valor_devolvido, COALESCE(d.prejuizo, 0) AS prejuizo
      FROM v FULL JOIN d ON d.item_id = v.item_id
  )
  SELECT b.item_id, COALESCE(b.store_id, it.store_id), s.nickname,
         COALESCE(b.titulo, it.title), COALESCE(b.sku, it.sku),
         b.pedidos_total, b.vendas, b.unidades, round(b.faturamento, 2),
         b.cancelados, b.cancel_comprador, b.cancel_mediacao, b.cancel_envio,
         (b.cancelados - b.cancel_comprador - b.cancel_mediacao - b.cancel_envio), round(b.valor_cancelado, 2),
         round(100.0 * b.cancelados / NULLIF(b.pedidos_total, 0), 1),
         b.devolucoes, b.devolucoes_abertas, round(100.0 * b.devolucoes / NULLIF(b.vendas, 0), 1), b.motivo, round(b.valor_devolvido, 2),
         round(b.prejuizo, 2), round(COALESCE(pv.recuperado, 0), 2), COALESCE(pv.provas_abertas, 0),
         COALESCE(f.feedbacks, 0), COALESCE(f.pendentes, 0),
         (b.devolucoes * 3 + b.cancel_comprador + b.cancel_mediacao * 2 + b.cancel_envio * 2 + COALESCE(f.pendentes, 0) * 5)::int,
         NULLIF(concat_ws(' · ',
           CASE WHEN b.devolucoes >= 2 AND 100.0 * b.devolucoes / NULLIF(b.vendas, 0) >= 10
                THEN 'Devolução alta (' || round(100.0 * b.devolucoes / NULLIF(b.vendas, 0), 0) || '%): ' || COALESCE(b.motivo, 'motivo não informado') END,
           CASE WHEN b.cancel_comprador >= 3 AND 100.0 * b.cancel_comprador / NULLIF(b.pedidos_total, 0) >= 15
                THEN 'Comprador cancela muito — conferir prazo de envio, preço e descrição' END,
           CASE WHEN b.cancel_mediacao >= 2 THEN 'Mediações cancelando pedidos — ver motivo das reclamações' END,
           CASE WHEN b.cancel_envio >= 2 THEN 'Envios não entregues/cancelados — conferir logística e endereço' END,
           CASE WHEN COALESCE(f.pendentes, 0) > 0 THEN f.pendentes || ' erro(s) anotado(s) pendente(s)' END), '')
    FROM base b
    LEFT JOIN LATERAL (SELECT o2.store_id, o2.title, o2.raw_data->'order_items'->0->'item'->>'seller_sku' AS sku
                         FROM orders o2 WHERE o2.item_id = b.item_id ORDER BY o2.date_created DESC LIMIT 1) it ON b.titulo IS NULL
    LEFT JOIN stores s ON s.id = COALESCE(b.store_id, it.store_id)
    LEFT JOIN pv ON pv.item_id = b.item_id
    LEFT JOIN f ON f.item_id = b.item_id
$fn$;

-- 3) Atalho para o Claude Code (MCP): últimos 90 dias, só anúncio com algum sinal de problema, mais grave primeiro.
CREATE OR REPLACE VIEW vw_anuncio_problemas AS
  SELECT * FROM relatorio_anuncios(CURRENT_DATE - 89, CURRENT_DATE, NULL) WHERE pontos > 0 ORDER BY pontos DESC;
