-- mcp-postgres · 03 (OPCIONAL, conferir antes) — impede CREATE no schema public por quem não é dono.
-- Bancos criados antes do PostgreSQL 15 dão CREATE em public a TODO mundo (PUBLIC). Os usuários do MCP não criam
-- tabela (o MCP bloqueia DDL e o claude_readonly é somente leitura), mas isto fecha a porta no próprio banco.
-- ATENÇÃO: o ml_user (backend) PRECISA continuar criando tabelas nas migrations → por isso o GRANT explícito antes.
--   sudo -u postgres psql -d ml_dashboard -v ON_ERROR_STOP=1 -f 03-endurecer-schema.sql
BEGIN;
GRANT CREATE ON SCHEMA public TO ml_user;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
COMMIT;
SELECT r AS usuario, has_schema_privilege(r, 'public', 'CREATE') AS pode_criar
  FROM unnest(ARRAY['ml_user', 'claude_readonly', 'claude_writer']) AS r;
