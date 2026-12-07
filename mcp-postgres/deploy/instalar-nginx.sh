#!/usr/bin/env bash
# Publica o MCP em https://<dominio>/mcp-pg pelo nginx que já serve o site. Seguro:
#  - faz backup do arquivo do site, insere o bloco DENTRO do server{} que tem "listen 443",
#  - roda "nginx -t"; se falhar, DEVOLVE o backup e não recarrega. Rodar de novo não duplica.
#   sudo bash /opt/mcp-postgres/deploy/instalar-nginx.sh [dominio]
set -euo pipefail
DOMINIO="${1:-multimixvendas.duckdns.org}"
AQUI="$(cd "$(dirname "$0")" && pwd)"
[ "$(id -u)" = 0 ] || { echo "rode com sudo"; exit 1; }

SITE="$(grep -lE "server_name[^;]*\b${DOMINIO//./\\.}\b" /etc/nginx/sites-enabled/* 2>/dev/null | head -1 || true)"
[ -n "$SITE" ] || { echo "!! não achei o site de $DOMINIO em /etc/nginx/sites-enabled"; exit 1; }
SITE="$(readlink -f "$SITE")"
echo ">> site: $SITE"

BACKUP="$SITE.antes-mcp-pg.$(date +%Y%m%d%H%M%S)"
cp -a "$SITE" "$BACKUP"
LIM=/etc/nginx/conf.d/mcp-pg-limite.conf
[ -f "$LIM" ] && cp -a "$LIM" "$LIM.bak" || rm -f "$LIM.bak"
cp "$AQUI/nginx-mcp-pg-limite.conf" "$LIM"     # sempre atualiza (limite + formato de log sem o segredo)

# Insere cada bloco que ainda não estiver no site (rodar de novo não duplica).
inserir() {   # $1 = arquivo do bloco, $2 = marcador
  if grep -qF "$2" "$SITE"; then echo ">> já existe: $2"; return 0; fi
  python3 - "$SITE" "$1" <<'PY'
import re, sys
site, bloco = sys.argv[1], open(sys.argv[2]).read()
s = open(site).read()
m = re.search(r'listen\s+[^;]*443', s)
if not m: sys.exit('!! nenhum "listen 443" no arquivo do site')
inicios = [x for x in re.finditer(r'(?m)^[ \t]*server\s*\{', s) if x.start() < m.start()]   # "server {" de verdade (não server_name)
if not inicios: sys.exit('!! não achei o "server {" do listen 443')
ini = s.index('{', inicios[-1].start())
prof, i = 0, ini
while i < len(s):                       # acha a } que fecha ESTE server{}
    if s[i] == '{': prof += 1
    elif s[i] == '}':
        prof -= 1
        if prof == 0: break
    i += 1
else: sys.exit('!! não achei o fim do server{}')
recuado = '\n'.join(('    ' + l if l.strip() else l) for l in bloco.strip('\n').split('\n'))
open(site, 'w').write(s[:i] + '\n    # --- mcp-postgres (Claude Code) ---\n' + recuado + '\n' + s[i:])
PY
  echo ">> inserido: $2"
}
inserir "$AQUI/nginx-mcp-pg.conf" 'location = /mcp-pg'
inserir "$AQUI/nginx-mcp-pg-url.conf" 'location ^~ /mcp-pg/'

if nginx -t; then
  systemctl reload nginx
  sleep 2   # o reload é assíncrono: espera os workers novos antes de testar
  echo ">> OK: https://$DOMINIO/mcp-pg publicado (backup em $BACKUP)"
  echo ">> teste sem token (tem que dar 401):"
  curl -s -o /dev/null -w "   HTTP %{http_code}  (cabeçalho sem token)\n" -X POST "https://$DOMINIO/mcp-pg" -H 'content-type: application/json' -d '{}' || true
  curl -s -o /dev/null -w "   HTTP %{http_code}  (endereço com segredo errado)\n" -X POST "https://$DOMINIO/mcp-pg/segredo-errado-0123456789abcdef0123456789" -H 'content-type: application/json' -d '{}' || true
else
  cp -a "$BACKUP" "$SITE"
  if [ -f "$LIM.bak" ]; then mv "$LIM.bak" "$LIM"; else rm -f "$LIM"; fi
  echo "!! nginx -t falhou — arquivo original DEVOLVIDO, nada mudou. Me mande a mensagem de erro acima."
  exit 1
fi
