-- mcp-postgres · 00 — SÓ LEITURA. Confere no banco de produção as tabelas/colunas que as ferramentas usam e
-- lista colunas com cara de credencial (pra ver se apareceu alguma nova). Não altera nada.
--   sudo -u postgres psql -d ml_dashboard -f 00-conferir-estrutura.sql
SELECT version();
SELECT t AS tabela_usada, to_regclass('public.' || t) IS NOT NULL AS existe
  FROM unnest(ARRAY['orders', 'items', 'stores', 'marketplaces', 'store_metrics', 'ads_item_dia', 'ads_campanhas']) AS t;
SELECT table_name, column_name FROM information_schema.columns
 WHERE table_schema = 'public' AND (table_name, column_name) IN (
   ('orders','total_amount'), ('orders','status'), ('orders','date_created'), ('orders','quantity'), ('orders','marketplace_id'),
   ('orders','store_id'), ('orders','item_id'), ('orders','shipping_type'), ('orders','cancel_reason'), ('orders','buyer_state_name'),
   ('items','available_quantity'), ('items','logistic_type'), ('items','cost'), ('items','price'), ('items','status'),
   ('ads_item_dia','cost'), ('ads_item_dia','total_amount'), ('ads_campanhas','daily_budget'), ('store_metrics','claims_pct'))
 ORDER BY 1, 2;
SELECT table_name, column_name FROM information_schema.columns
 WHERE table_schema = 'public'
   AND column_name ~* '(token|secret|password|senha|partner_key|cipher|api_key|p256dh|auth)'
 ORDER BY 1, 2;
SELECT has_schema_privilege('public', 'public', 'CREATE') AS public_pode_criar_no_schema;
SELECT rolname FROM pg_roles WHERE rolname IN ('claude_readonly', 'claude_writer');
