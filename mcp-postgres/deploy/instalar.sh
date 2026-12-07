#!/usr/bin/env bash
# Instala/atualiza o mcp-postgres na VPS. Rodar com sudo a partir do repositório já atualizado (git pull):
#   cd /opt/ml-dashboard-novo && git pull && sudo bash mcp-postgres/deploy/instalar.sh
# NÃO mexe no banco (isso são os sql/*.sql) nem no nginx (passo manual, ver README). Idempotente.
set -euo pipefail
ORIGEM="$(cd "$(dirname "$0")/.." && pwd)"
DESTINO=/opt/mcp-postgres

[ "$(id -u)" = 0 ] || { echo "rode com sudo"; exit 1; }
command -v node >/dev/null || { echo "node não encontrado"; exit 1; }
node -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 20 ? 0 : 1)' || { echo "precisa de Node 20+ (tem $(node -v))"; exit 1; }

# 1) Usuário de sistema sem login e sem home
id mcp >/dev/null 2>&1 || useradd --system --no-create-home --shell /usr/sbin/nologin mcp

# 2) Código (dono root; o serviço só lê) + dependências exatas do package-lock
mkdir -p "$DESTINO"
# cópia limpa (sem rsync): apaga o código antigo (mantém node_modules) e copia o novo
find "$DESTINO" -mindepth 1 -maxdepth 1 ! -name node_modules -exec rm -rf {} +
tar -C "$ORIGEM" --exclude=./node_modules --exclude=./test -cf - . | tar -C "$DESTINO" -xf -
chown -R root:root "$DESTINO"
(cd "$DESTINO" && npm ci --omit=dev --no-audit --no-fund)

# 3) Arquivo de segredos (só cria se não existir; NUNCA sobrescreve)
mkdir -p /etc/mcp-postgres
if [ ! -f /etc/mcp-postgres/env ]; then
  sed -e "s/^MCP_TOKEN=.*/MCP_TOKEN=$(openssl rand -hex 32)/" \
      -e "s/^MCP_WRITE_SECRET=.*/MCP_WRITE_SECRET=$(openssl rand -hex 32)/" \
      -e "s/^MCP_URL_TOKEN=.*/MCP_URL_TOKEN=$(openssl rand -hex 32)/" \
      "$DESTINO/deploy/env.example" > /etc/mcp-postgres/env
  echo ">> criado /etc/mcp-postgres/env com token e segredo novos"
fi
# instalação antiga (antes da v1.2): acrescenta o endereço secreto do conector do chat
if ! grep -q '^MCP_URL_TOKEN=' /etc/mcp-postgres/env; then
  printf '\n# Endereço secreto p/ o conector do chat do Claude (v1.2)\nMCP_URL_TOKEN=%s\n' "$(openssl rand -hex 32)" >> /etc/mcp-postgres/env
  echo ">> criado o endereço secreto do conector do chat (MCP_URL_TOKEN)"
fi
chown root:mcp /etc/mcp-postgres /etc/mcp-postgres/env
chmod 750 /etc/mcp-postgres; chmod 640 /etc/mcp-postgres/env

# 3b) Senhas dos 2 usuários do banco: geradas aqui, aplicadas no Postgres (pela entrada padrão — não aparecem em
#     "ps" nem na tela) e gravadas SÓ no env. Só roda se o env ainda tiver "troque…" (não troca senha já definida).
DB="$(grep -E '^PGDATABASE=' /etc/mcp-postgres/env | cut -d= -f2)"
definir_senha() {   # $1 = role, $2 = variável no env
  grep -q "^$2=troque" /etc/mcp-postgres/env || return 0
  sudo -u postgres psql -d "$DB" -tAc "SELECT 1 FROM pg_roles WHERE rolname = '$1'" | grep -q 1 \
    || { echo "!! usuário $1 não existe no banco — rode antes sql/01-usuarios.sql"; exit 1; }
  local S; S="$(openssl rand -hex 24)"
  printf "ALTER ROLE %s PASSWORD '%s';\n" "$1" "$S" | sudo -u postgres psql -q -d "$DB" -v ON_ERROR_STOP=1 >/dev/null
  sed -i "s|^$2=.*|$2=$S|" /etc/mcp-postgres/env
  echo ">> senha de $1 criada e gravada em /etc/mcp-postgres/env (não é mostrada)"
}
definir_senha claude_readonly PGPASSWORD_READ
if grep -q '^MCP_WRITE_ENABLED=1' /etc/mcp-postgres/env; then definir_senha claude_writer PGPASSWORD_WRITE; fi

# 4) systemd + logrotate
NODE_BIN="$(command -v node)"
sed "s#/usr/bin/node#$NODE_BIN#" "$DESTINO/deploy/mcp-postgres.service" > /etc/systemd/system/mcp-postgres.service
cp "$DESTINO/deploy/logrotate-mcp-postgres" /etc/logrotate.d/mcp-postgres
systemctl daemon-reload
systemctl enable mcp-postgres >/dev/null
if grep -q '=troque' /etc/mcp-postgres/env; then
  echo ">> serviço habilitado mas NÃO iniciado: ainda há valor 'troque…' em /etc/mcp-postgres/env"
else
  systemctl restart mcp-postgres
  sleep 2
  systemctl --no-pager --lines=5 status mcp-postgres || true
  curl -s http://127.0.0.1:8765/health; echo
fi
