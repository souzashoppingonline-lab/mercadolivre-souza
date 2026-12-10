-- v156 — Índice para achar venda pelo nº do PACOTE (pedido do usuário 10/12/2026: "consulta deve ser feita com tabela com índice
-- para busca mais rápida"). Antes, `orders.raw_data->>'pack_id' = $1` varria a tabela inteira (medido em produção: ~4 s por busca),
-- usado na lupa do pedido e ao criar ocorrência. Com o índice de expressão o Postgres faz BitmapOr com o PK (ml_id) e
-- idx_orders_shipping_id. Parcial: só pedidos que têm pacote.
CREATE INDEX IF NOT EXISTS idx_orders_pack_id ON orders ((raw_data->>'pack_id')) WHERE raw_data->>'pack_id' IS NOT NULL;
