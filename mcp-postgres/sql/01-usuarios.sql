-- mcp-postgres · 01 — cria os 2 usuários do banco (rodar 1 vez, como superusuário):
--   sudo -u postgres psql -d ml_dashboard -v ON_ERROR_STOP=1 -f 01-usuarios.sql
-- Senha NÃO fica aqui: depois rode  \password claude_readonly  e  \password claude_writer  no psql.
-- Idempotente (pode rodar de novo sem erro).
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'claude_readonly') THEN
    CREATE ROLE claude_readonly LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 5;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'claude_writer') THEN
    CREATE ROLE claude_writer LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 2;
  END IF;
END $$;

ALTER ROLE claude_readonly CONNECTION LIMIT 5;
ALTER ROLE claude_readonly SET default_transaction_read_only = on;     -- toda transação nasce somente leitura
ALTER ROLE claude_readonly SET statement_timeout = '15s';
ALTER ROLE claude_readonly SET lock_timeout = '3s';
ALTER ROLE claude_readonly SET idle_in_transaction_session_timeout = '30s';

ALTER ROLE claude_writer CONNECTION LIMIT 2;
ALTER ROLE claude_writer SET statement_timeout = '15s';
ALTER ROLE claude_writer SET lock_timeout = '3s';                      -- não fica esperando trava do worker
ALTER ROLE claude_writer SET idle_in_transaction_session_timeout = '30s';
