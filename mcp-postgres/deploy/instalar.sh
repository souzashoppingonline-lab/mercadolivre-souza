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
rsync -a --delete --exclude node_modules --exclude test "$ORIGEM"/ "$DESTINO"/
chown -R root:root "$DESTINO"
(cd "$DESTINO" && npm ci --omit=dev --no-audit --no-fund)

# 3) Arquivo de segredos (só cria se não existir; NUNCA sobrescreve)
mkdir -p /etc/mcp-postgres
if [ ! -f /etc/mcp-postgres/env ]; then
  sed -e "s/^MCP_TOKEN=.*/MCP_TOKEN=$(openssl rand -hex 32)/" \
      -e "s/^MCP_WRITE_SECRET=.*/MCP_WRITE_SECRET=$(openssl rand -hex 32)/" \
      "$DESTINO/deploy/env.example" > /etc/mcp-postgres/env
  echo ">> criado /etc/mcp-postgres/env com token novo — FALTA colocar as senhas do banco (PGPASSWORD_READ / PGPASSWORD_WRITE)"
fi
chown root:mcp /etc/mcp-postgres /etc/mcp-postgres/env
chmod 750 /etc/mcp-postgres; chmod 640 /etc/mcp-postgres/env

# 4) systemd + logrotate
NODE_BIN="$(command -v node)"
sed "s#/usr/bin/node#$NODE_BIN#" "$DESTINO/deploy/mcp-postgres.service" > /etc/systemd/system/mcp-postgres.service
cp "$DESTINO/deploy/logrotate-mcp-postgres" /etc/logrotate.d/mcp-postgres
systemctl daemon-reload
systemctl enable mcp-postgres >/dev/null
if grep -q '^PGPASSWORD_READ=troque' /etc/mcp-postgres/env; then
  echo ">> serviço habilitado mas NÃO iniciado: edite /etc/mcp-postgres/env (senhas) e rode: sudo systemctl restart mcp-postgres"
else
  systemctl restart mcp-postgres
  sleep 2
  systemctl --no-pager --lines=5 status mcp-postgres || true
  curl -s http://127.0.0.1:8765/health; echo
fi
