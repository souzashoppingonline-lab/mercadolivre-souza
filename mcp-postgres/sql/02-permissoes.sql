-- mcp-postgres · 02 — permissões (idempotente: ZERA e refaz). Rodar como superusuário:
--   sudo -u postgres psql -d ml_dashboard -v ON_ERROR_STOP=1 -v tabelas_escrita='items,sku_costs,shopee_item_cost,orders,tasks,anuncio_feedbacks' -f 02-permissoes.sql
-- RODAR DE NOVO quando o backend criar tabela nova (tabela nova NÃO fica visível sozinha, de propósito).
--
-- claude_readonly: SELECT em tudo do schema public, MENOS credenciais.
-- claude_writer:   o mesmo SELECT + UPDATE/INSERT só nas tabelas de :tabelas_escrita. Nunca DELETE/TRUNCATE/DDL.
\set ON_ERROR_STOP 1
SELECT set_config('mcp.tabelas_escrita', :'tabelas_escrita', false);

BEGIN;
-- 1) Zera o que existir (REVOKE na tabela também tira os GRANTs por coluna).
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM claude_readonly, claude_writer;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM claude_readonly, claude_writer;
REVOKE ALL ON ALL FUNCTIONS IN SCHEMA public FROM claude_readonly, claude_writer;

-- 2) Conectar e enxergar o schema.
DO $$ BEGIN EXECUTE format('GRANT CONNECT ON DATABASE %I TO claude_readonly, claude_writer', current_database()); END $$;
GRANT USAGE ON SCHEMA public TO claude_readonly, claude_writer;

-- 3) Leitura de tudo...
GRANT SELECT ON ALL TABLES IN SCHEMA public TO claude_readonly, claude_writer;

-- 4) ...menos credenciais. Tabelas inteiras fora:
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['staff_users', 'app_config', 'push_subscriptions', 'vw_ml_stores', 'stores', 'print_stations', 'video_links'] LOOP
    IF to_regclass('public.' || t) IS NOT NULL THEN
      EXECUTE format('REVOKE ALL ON public.%I FROM claude_readonly, claude_writer', t);
    END IF;
  END LOOP;
END $$;
-- ...e QUALQUER tabela/view que tenha coluna com nome de segredo (token, secret, senha, chave…) — automático, pega
-- tabela nova também (ex.: ml_tokens, achada em produção em 07/12/2026): tira tudo e devolve o SELECT só nas colunas comuns.
DO $$
DECLARE r record; cols text;
  padrao CONSTANT text := '(access_token|refresh_token|client_secret|partner_key|shop_cipher|password|senha|secret|^token$|_token$|api_?key|p256dh|^auth$|private_key|credential)';
BEGIN
  FOR r IN SELECT DISTINCT c.table_name AS tabela
             FROM information_schema.columns c
            WHERE c.table_schema = 'public' AND c.column_name ~* padrao
              AND c.column_name !~* '^(input|output)_tokens$'                       -- ai_usage_log: contagem de tokens da IA, não segredo
              AND c.table_name <> ALL (ARRAY['staff_users', 'app_config', 'push_subscriptions', 'vw_ml_stores'])
  LOOP
    EXECUTE format('REVOKE ALL ON public.%I FROM claude_readonly, claude_writer', r.tabela);
    SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position) INTO cols
      FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = r.tabela
       AND (column_name !~* padrao OR column_name ~* '^(input|output)_tokens$')
       AND column_name <> 'last_refresh_error';
    IF cols IS NOT NULL THEN
      EXECUTE format('GRANT SELECT (%s) ON public.%I TO claude_readonly, claude_writer', cols, r.tabela);
    END IF;
    RAISE NOTICE 'credenciais escondidas em: %', r.tabela;
  END LOOP;
END $$;

-- 5) Escrita controlada: UPDATE/INSERT só nas tabelas liberadas (+ sequências delas, p/ INSERT com id serial).
DO $$
DECLARE t text; s text;
BEGIN
  FOREACH t IN ARRAY string_to_array(replace(current_setting('mcp.tabelas_escrita'), ' ', ''), ',') LOOP
    CONTINUE WHEN t = '';
    IF t = ANY (ARRAY['staff_users', 'app_config', 'push_subscriptions', 'stores', 'print_stations', 'video_links', 'ml_tokens'])
       OR EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = t
                   AND column_name ~* '(access_token|refresh_token|client_secret|partner_key|shop_cipher|password|secret|p256dh)') THEN
      RAISE EXCEPTION 'tabela % tem credenciais — não pode ser liberada para escrita', t;
    END IF;
    IF to_regclass('public.' || t) IS NULL THEN RAISE EXCEPTION 'tabela % não existe', t; END IF;
    EXECUTE format('GRANT UPDATE, INSERT ON public.%I TO claude_writer', t);
    FOR s IN SELECT pg_get_serial_sequence('public.' || quote_ident(t), a.attname)
               FROM pg_attribute a WHERE a.attrelid = ('public.' || quote_ident(t))::regclass AND a.attnum > 0 AND NOT a.attisdropped
                AND pg_get_serial_sequence('public.' || quote_ident(t), a.attname) IS NOT NULL LOOP
      EXECUTE format('GRANT USAGE ON SEQUENCE %s TO claude_writer', s);
    END LOOP;
    RAISE NOTICE 'escrita liberada: %', t;
  END LOOP;
END $$;
COMMIT;

-- 6) Conferência (tem que voltar 0 linhas): alguma coluna com cara de segredo ficou legível?
SELECT c.table_name, c.column_name, r.rolname
  FROM information_schema.columns c
  CROSS JOIN (VALUES ('claude_readonly'), ('claude_writer')) AS r(rolname)
 WHERE c.table_schema = 'public'
   AND c.column_name ~* '(access_token|refresh_token|client_secret|partner_key|shop_cipher|password|senha|secret|^token$|_token$|api_?key|p256dh|^auth$|private_key|credential)'
   AND has_column_privilege(r.rolname, format('public.%I', c.table_name), c.column_name, 'SELECT');
