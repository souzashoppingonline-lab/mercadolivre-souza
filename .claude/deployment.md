# Deployment

> Escopo: como o sistema roda em produção — servidor, processos, banco, proxy. Ambiente de desenvolvimento local está em `backend.md` (variáveis de ambiente) e no `server/README.md`. **Sempre que a topologia de produção mudar (novo domínio, novo serviço, nova migration aplicada manualmente), atualize este arquivo.**

## Branch principal do repositório

**O branch padrão (principal) no GitHub é `claude/archive-files-git-8vn8pv`** — este repositório não tem `main` nem `master`. Qualquer trabalho que precise "ir para o branch principal" deve ser mesclado/enviado para `claude/archive-files-git-8vn8pv`. Branches de sessão do Claude Code (`claude/<nome-da-sessão>`) são criados a partir dele e devem ser mesclados de volta nele quando o trabalho estiver pronto para ficar permanente — não presumir que existe um branch `main` a criar.

## Produção

- **URL pública**: `https://multimixvendas.duckdns.org`
- **Diretório**: `/opt/ml-dashboard-novo`
- **`.env`**: `/opt/ml-dashboard-novo/server/.env` (**não** na raiz do repositório)
- **Processos** (dois serviços systemd, ver `architecture.md` para a divisão de responsabilidade):
  - `ml-dashboard-novo` — servidor Express (`npm start`)
  - `ml-worker-novo` — worker BullMQ (`npm run worker`)

```bash
# Deploy
cd /opt/ml-dashboard-novo && git pull
systemctl restart ml-dashboard-novo ml-worker-novo

# Logs em tempo real
journalctl -u ml-dashboard-novo -f
journalctl -u ml-worker-novo -f

# Migration (sempre a partir de server/, nunca da raiz)
cd /opt/ml-dashboard-novo/server && node src/db/migrate.js
```

**Deploy com dependência nova** (ex.: `web-push`, v116): além do `git pull`, rodar `cd server && npm install` (e `npm run migrate` se veio migration) **antes** do restart. Mudança em job agendado (`worker.js`) só vale depois de reiniciar **`ml-worker-novo`** — reiniciar só o `ml-dashboard-novo` não basta. Push no celular exige HTTPS (já é) e, no iPhone, o app instalado na Tela de Início (iOS 16.4+).

## mcp-postgres (Claude Code ↔ banco) — instalação pendente

Serviço separado `mcp-postgres` (usuário `mcp`, `/opt/mcp-postgres`, porta local 8765, nginx `/mcp-pg`, segredos em `/etc/mcp-postgres/env`, auditoria em `/var/log/mcp-postgres/`). Roles do banco `claude_readonly`/`claude_writer`. Tudo em `.claude/mcp-postgres.md` e `mcp-postgres/README.md`.

## PostgreSQL

- Banco: `ml_dashboard`, dono `postgres`.
- Usuário da aplicação: `ml_user` (senha em `.env`). Outros roles existentes: `mladmin`, `monitor`.
- **Erro comum**: `migrate.js` falha com `must be owner` se alguma tabela foi criada por outro role. Correção:
```bash
sudo -u postgres psql -d ml_dashboard -c "SELECT 'ALTER TABLE '||tablename||' OWNER TO ml_user;' FROM pg_tables WHERE schemaname='public';" -t | sudo -u postgres psql -d ml_dashboard
```

## Redis

`redis://localhost:6379` (mesma instância para cache, pub/sub e filas BullMQ — ver `redis.md`/`workers.md`).

## Armazenamento local — vídeos de Embalagem

`server/storage/embalagem-videos/` (fora do git, criado automaticamente) guarda os vídeos de conferência de embalagem, retenção de 30 dias (job `cleanupPackingVideos`, ver `workers.md`/`embalagem.md`). É o único lugar do sistema hoje que grava arquivo binário em disco fora do Postgres/Redis — monitorar espaço em disco da VPS se o volume de embalagens crescer muito (`df -h` no diagnóstico rápido abaixo já cobre isso de forma geral).

**Requisito de nginx — `client_max_body_size`**: o nginx tem limite padrão de **1MB** por corpo de requisição. Um vídeo gravado pelo `MediaRecorder` (mesmo poucos segundos) já ultrapassa isso, e o upload trava na tela sem erro claro (nginx rejeita a conexão antes de completar, o `fetch()` do navegador fica esperando uma resposta que não vem do jeito certo). É **obrigatório** adicionar, dentro do `server {}` (ou específico do `location /api/embalagem`), no mesmo arquivo de config nginx já usado pra WebSocket:
```nginx
client_max_body_size 300m;
```
(300MB casa com o limite configurado no `multer` de `routes/embalagem.js` — é só uma trava de segurança, uma gravação de conferência normal fica bem abaixo disso.) Depois de editar, `sudo nginx -t && sudo systemctl reload nginx`.

## Nginx — pasta navegável dos vídeos de Embalagem (download direto, fora do dashboard)

Pedido explícito do usuário: poder entrar direto na pasta de vídeos (por data) e baixar um `.webm` avulso, sem passar pela tela do sistema. Config de referência versionada em `server/nginx-embalagem-videos.conf` — cola dentro do mesmo `server{}` já usado pro resto (WebSocket/upload):

```nginx
location /embalagem-videos/ {
    alias /opt/ml-dashboard-novo/server/storage/embalagem-videos/;
    autoindex on;
    autoindex_exact_size off;
    autoindex_localtime on;

    auth_basic "Vídeos de Embalagem";
    auth_basic_user_file /etc/nginx/.htpasswd-embalagem;
}
```

**O Basic Auth não é opcional**: essa pasta fica fora do login do sistema (`requireStaffAuth` só protege o que passa pelo Node/Express) — sem senha aqui, qualquer um com a URL veria/baixaria vídeos com nome de comprador e produto. Criar o usuário/senha (1ª vez):
```bash
sudo apt-get install -y apache2-utils   # se 'htpasswd' não existir ainda
sudo htpasswd -c /etc/nginx/.htpasswd-embalagem <usuario>   # pede a senha
```
Pra adicionar um 2º usuário depois, **sem** o `-c` (que recria o arquivo do zero e apagaria o 1º usuário):
```bash
sudo htpasswd /etc/nginx/.htpasswd-embalagem <outro_usuario>
```
Esse usuário/senha é **separado** do login do dashboard (`staff_users`) — não reaproveita credencial nenhuma. Depois de editar o nginx: `sudo nginx -t && sudo systemctl reload nginx`. Acesso: `https://<domínio>/embalagem-videos/` → pasta por data (`YYYY-MM-DD/`) → clicar num `.webm` reproduz/baixa direto do navegador.

## Nginx — WebSocket

Sem os headers de upgrade e timeouts corretos, o nginx derruba conexões WS ociosas em 60s. Config de referência versionada em `server/nginx-websocket.conf` (aplicar dentro do `location /ws` do server block):

```nginx
location /ws {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;
    proxy_set_header Connection "upgrade";
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
    proxy_read_timeout 3600s;
    proxy_send_timeout 3600s;
    proxy_connect_timeout 10s;
}
```

O `server.js` também ajusta `keepAliveTimeout`/`headersTimeout` para 1h do lado Node (ver `backend.md`), como segunda camada de proteção contra timeout no SSE de logs (`/api/schedule/worker-logs`) e no WS.

## Nginx — estático via Node (login de acesso restrito)

Até a v22, o nginx servia `index.html`/`css/`/`js/`/`pages/`/`assets/` **direto do disco** (`root /opt/ml-dashboard-novo; try_files $uri $uri/ /index.html;`), sem passar pelo Node — um gate de autenticação em Express sozinho não protegeria carregamento de página, só `/api/*`. Ver `auth-staff.md` pra arquitetura completa.

**Passo obrigatório pra proteção de página funcionar de verdade**: trocar o `location /` do server block (`/etc/nginx/sites-available/ml-dashboard`) de servir arquivo estático pra proxy pro Node — mesmo padrão que `/api`/`/webhooks`/`/ws` já usam:

```nginx
# Antes:
location / {
    root /opt/ml-dashboard-novo;
    try_files $uri $uri/ /index.html;
}

# Depois:
location / {
    proxy_pass http://127.0.0.1:3000;
    proxy_http_version 1.1;
    proxy_set_header Host $host;
    proxy_set_header X-Real-IP $remote_addr;
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;
}
```

Validar com `sudo nginx -t` antes de `sudo systemctl reload nginx` — se `nginx -t` falhar, o reload é abortado automaticamente e o site continua no ar com a config anterior (não precisa reverter nada às pressas). Rollback manual, se necessário: restaurar o `location /` antigo (`root` + `try_files`) e recarregar de novo.

**Ordem segura de deploy** (feature já é kill-switched, ver abaixo): dá pra fazer o deploy do código (`git pull` + `npm install` + `npm run migrate` + restart) e só trocar o `location /` do nginx depois, com calma — enquanto o nginx não mudar, ele responde primeiro e o `express.static` novo no `server.js` fica sem efeito nenhum (nem quebra, nem protege).

### Criar o 1º usuário admin e ligar o gate

```bash
cd /opt/ml-dashboard-novo/server
node scripts/createStaffUser.js meuusuario minhasenha admin
```

Depois, no `.env`: gerar `STAFF_JWT_SECRET` (`openssl rand -hex 32`), setar `STAFF_AUTH_ENABLED=true`, e `sudo systemctl restart ml-dashboard-novo`. **Testar login antes de considerar concluído** — abrir `/pages/login.html`, logar, confirmar que navega normalmente. Criar usuários `embalagem` do mesmo jeito (`node scripts/createStaffUser.js fulano senha123 embalagem`) e testar que esse usuário só consegue abrir a página de Embalagem.

### Segurança v197.41 — passos no servidor (uma vez)

1. `cd /opt/ml-dashboard-novo && git pull && cd server && npm ci` (bibliotecas atualizadas: `xlsx` 0.20.3 baixada de `cdn.sheetjs.com`, `overrides` de `qs`/`form-data`/`tough-cookie`).
2. No `server/.env`: `EXTENSION_KEY=` com `openssl rand -hex 24` (sem ela a extensão Chrome para de funcionar — 503). Opcional: `STAFF_LOGIN_MAX_FALHAS` (3) e `STAFF_LOGIN_BLOQUEIO_MIN` (15).
3. `sudo systemctl restart ml-dashboard-novo ml-worker-novo`.
4. Extensão: recarregar em `chrome://extensions` e colar a chave no popup.

### Botão de emergência

Se o login travar o acesso de alguém (inclusive o admin) de um jeito inesperado: `STAFF_AUTH_ENABLED=false` no `.env` + `sudo systemctl restart ml-dashboard-novo` desliga a autenticação inteira na hora, sem precisar reverter deploy nem mexer no nginx — o sistema volta a ficar aberto como sempre foi até o problema ser investigado.

## Lojas conectadas (referência operacional)

| Loja | ID ML | Imposto % |
|---|---|---|
| RICOPI_MULTIMERCADO | 1230372619 | 7,5% |
| TOP_MIX_ | 1832985010 | 8,71% |
| UNIFULL_MULTIMERCADO | 1662123376 | 4% |

## Webhook do Mercado Livre

Callback configurada no painel do app ML: `https://multimixvendas.duckdns.org/webhooks/ml`. Redirect URI OAuth: `https://multimixvendas.duckdns.org/auth/callback` (também aceita `/ml/callback`, ver `mercadolivre.md`).

## Transição do sistema antigo

Existe (ou existiu) um serviço legado `ml-dashboard.service` (`/src/server.js` do repositório `servidorlinux`), que era a fonte de dados real antes desta reescrita EDA. Ele só deve ser desativado depois de confirmado:
1. Webhook do ML apontando para `/webhooks/ml` deste backend (não mais para o serviço antigo).
2. `webhook_logs.status = 'processed'` consistentemente (worker estável, sem acúmulo de `failed`/`pending`).
3. Páginas do dashboard novo exibindo dados reais vindos do Postgres (não mais mockados/do sistema antigo).

Ver `roadmap.md` para o status atual dessa migração.

## Diagnóstico rápido

```bash
# Webhooks recebidos recentemente
sudo -u postgres psql -d ml_dashboard -c "SELECT topic, status, created_at FROM webhook_logs ORDER BY received_at DESC LIMIT 20;"

# Status de token por loja
sudo -u postgres psql -d ml_dashboard -c "SELECT nickname, token_expires_at, CASE WHEN token_expires_at > now() THEN 'OK' ELSE 'EXPIRADO' END FROM stores;"

# Forçar sync diário via Redis (ou usar server/sync-now.sh)
redis-cli PUBLISH worker:cmd '{"cmd":"dailySync"}'

# Diagnóstico OAuth
curl https://multimixvendas.duckdns.org/auth/config
```

- **ffmpeg** (10/12/2026): necessário para "Baixar sem texto" dos vídeos (`server/src/videoSemTexto.js`). Instalar uma vez: `sudo apt install -y ffmpeg`.
