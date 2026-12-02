-- v140: Perfil do comprador com IA (modal do cliente em Clientes).
-- Cidade do comprador — mesma origem do estado (receiver_address.city.name em /shipments/:id,
-- já buscado pelo handleShipment/syncShippingStatus; nenhuma chamada nova ao ML). Pedidos antigos
-- ficam sem cidade até o próximo webhook do envio; a análise da IA busca a do último pedido (1 chamada).
ALTER TABLE orders ADD COLUMN IF NOT EXISTS buyer_city_name TEXT;

-- Última análise da IA por comprador (escopo = loja filtrada ou 'todas') — reabrir o modal não paga de novo.
CREATE TABLE IF NOT EXISTS cliente_perfil_ia (
  buyer_nickname TEXT NOT NULL,
  escopo         TEXT NOT NULL DEFAULT 'todas',
  analise        JSONB NOT NULL,      -- resposta da IA (perfil, estratégia, melhor dia/horário…)
  base           JSONB,               -- números que a IA recebeu (pra saber se ficou velha)
  pedidos        INT,                 -- nº de pedidos na hora da análise
  modelo         TEXT,
  gerado_por     TEXT,
  gerado_em      TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (buyer_nickname, escopo)
);

-- A view foi criada com `SELECT *` (v17): o Postgres congela a lista de colunas na criação, então
-- coluna nova em orders só aparece na view depois de recriá-la (mesma definição; coluna nova no fim).
CREATE OR REPLACE VIEW vw_ml_orders AS
  SELECT * FROM orders
  WHERE marketplace_id = (SELECT id FROM marketplaces WHERE code = 'ML') OR marketplace_id IS NULL;
