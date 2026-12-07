// Saúde do Sistema — heartbeat por processo, contagem de filas BullMQ, último
// webhook/sync, e alertas Telegram (tg_saude) para: fila acumulando, jobs em
// dead-letter, webhooks travados e restart-loop de processo.
//
// Sem migration: usa Redis (heartbeat/boots/dedup de alerta) + tabelas que já
// existem (webhook_logs, schedule_jobs). Compartilhado entre worker.js (grava
// heartbeat 'worker' + roda checkAndAlert) e server.js (heartbeat 'server').
// A rota GET /api/sistema/saude lê o snapshot. Ver .claude/workers.md.
const os = require('os');
const fs = require('fs');
const redis = require('./db/redis');
const pool = require('./db/pool');
const { Queue } = require('bullmq');
const IORedis = require('ioredis');
const env = require('./config/env');
const { getQueue } = require('./queues/webhookQueue');
const { tgNotify, tgNotifyForce } = require('./notify');

const HB_STALE_MS = 120 * 1000;            // heartbeat mais velho que isso = processo fora do ar
const BOOT_WINDOW_MS = 10 * 60 * 1000;     // janela para contar reinícios (restart-loop)
const BOOT_LOOP_THRESHOLD = Number(process.env.HEALTH_BOOT_LOOP || 5);
const QUEUE_BACKLOG_MAX  = Number(process.env.HEALTH_QUEUE_MAX || 300);
const FAILED_MAX         = Number(process.env.HEALTH_FAILED_MAX || 50);
const DISK_MAX_PCT       = Number(process.env.HEALTH_DISK_MAX || 90);
const MEM_MAX_PCT        = Number(process.env.HEALTH_MEM_MAX || 92);

// Métricas do servidor Linux — só `os` + fs.statfs (sem dependência/binário).
function serverMetrics() {
  const cores = os.cpus()?.length || 1;
  const [l1, l5, l15] = os.loadavg();       // média de carga 1/5/15 min
  const total = os.totalmem(), free = os.freemem();
  let disk = null;
  try {
    const st = fs.statfsSync(process.cwd());  // partição onde o app roda
    const dTotal = st.blocks * st.bsize;
    const dFree = st.bavail * st.bsize;        // espaço livre pra usuário (não-root)
    const dUsed = dTotal - (st.bfree * st.bsize);
    disk = { total: dTotal, free: dFree, used: dUsed, used_pct: dTotal ? Math.round(dUsed / dTotal * 100) : 0 };
  } catch (_) { /* statfs indisponível — disco fica null */ }
  return {
    hostname: os.hostname(), node: process.version, platform: `${os.type()} ${os.release()}`,
    cpu: { cores, load1: +l1.toFixed(2), load5: +l5.toFixed(2), load15: +l15.toFixed(2),
           load_pct: Math.round(l1 / cores * 100) },
    mem: { total, free, used: total - free, used_pct: total ? Math.round((total - free) / total * 100) : 0 },
    disk,
    uptime_server_s: Math.round(os.uptime()),
    uptime_process_s: Math.round(process.uptime()),
  };
}

// ── Heartbeat + reinícios ──────────────────────────────────
async function recordBoot(proc) {
  try {
    const k = `health:boots:${proc}`;
    await redis.lpush(k, Date.now());
    await redis.ltrim(k, 0, 49);
    await redis.expire(k, 3 * 3600);
  } catch (_) { /* ignore */ }
}

// Grava o timestamp atual a cada 30s (TTL 1 dia — a idade é o que importa,
// não a existência, para distinguir "nunca subiu" de "parou de bater").
function startHeartbeat(proc) {
  const beat = () => redis.set(`health:hb:${proc}`, Date.now(), 'EX', 86400).catch(() => {});
  recordBoot(proc);
  beat();
  const t = setInterval(beat, 30 * 1000);
  if (t.unref) t.unref();
  return t;
}

async function bootsInWindow(proc) {
  try {
    const items = await redis.lrange(`health:boots:${proc}`, 0, -1);
    const cutoff = Date.now() - BOOT_WINDOW_MS;
    return items.map(Number).filter((ts) => ts >= cutoff).length;
  } catch (_) { return 0; }
}

// ── Contagem das filas BullMQ ──────────────────────────────
let _legacyQ = null;
function legacyQueue() {
  if (!_legacyQ) {
    _legacyQ = new Queue('ml-webhooks', { connection: new IORedis(env.redisUrl, { maxRetriesPerRequest: null }) });
  }
  return _legacyQ;
}

async function queueCounts() {
  const { rows } = await pool.query(
    `SELECT id FROM stores WHERE marketplace_id = (SELECT id FROM marketplaces WHERE code='ML')`
  );
  const handles = [getQueue('default'), legacyQueue(), ...rows.map((r) => getQueue(String(r.id)))];
  let waiting = 0, active = 0, delayed = 0, failed = 0;
  for (const q of handles) {
    try {
      const c = await q.getJobCounts('waiting', 'active', 'delayed', 'failed');
      waiting += c.waiting || 0; active += c.active || 0; delayed += c.delayed || 0; failed += c.failed || 0;
    } catch (_) { /* fila inexistente/indisponível — ignora */ }
  }
  return { waiting, active, delayed, failed, backlog: waiting + delayed };
}

// ── Snapshot lido pela rota / página ───────────────────────
function procStatus(hb, boots) {
  const beat = hb ? Number(hb) : null;
  const age = beat ? Date.now() - beat : null;
  return {
    up: beat != null && age < HB_STALE_MS,
    down: beat != null && age >= HB_STALE_MS, // já bateu antes e parou (≠ nunca subiu)
    last_beat: beat,
    boots_10min: boots,
    restart_loop: boots >= BOOT_LOOP_THRESHOLD,
  };
}

// ── Tamanho do banco (v197.44, pedido do usuário) ── só leitura do catálogo do Postgres (pg_database_size /
// pg_total_relation_size = dados + índices + TOAST). Cache de 5 min em memória: a página atualiza a cada 15 s e
// somar o tamanho de toda tabela não precisa rodar tão seguido. Guarda 1 tamanho por dia no Redis
// (health:db:historico, data → bytes, 60 dias) pra mostrar quanto o banco cresceu em 7 dias.
const DB_CACHE_MS = 5 * 60 * 1000;
let dbCache = { valor: null, em: 0 };
const diaSP = (d = new Date()) => d.toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
async function dbSize() {
  if (dbCache.valor && Date.now() - dbCache.em < DB_CACHE_MS) return dbCache.valor;
  const [{ rows: [tot] }, { rows: tabelas }] = await Promise.all([
    pool.query(`SELECT pg_database_size(current_database())::bigint AS total, current_database() AS nome`),
    pool.query(`SELECT c.relname AS tabela, pg_total_relation_size(c.oid)::bigint AS total,
                       pg_relation_size(c.oid)::bigint AS dados, GREATEST(c.reltuples, 0)::bigint AS linhas
                  FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
                 WHERE c.relkind IN ('r', 'p', 'm') AND n.nspname = 'public'
                 ORDER BY pg_total_relation_size(c.oid) DESC LIMIT 10`),
  ]);
  const total = Number(tot.total);
  let cresc7d = null, base7d = null;
  try {
    const hoje = diaSP(), h = 'health:db:historico';
    await redis.hset(h, hoje, String(total));
    const todos = await redis.hgetall(h);
    const dias = Object.keys(todos).sort();
    const limite = diaSP(new Date(Date.now() - 7 * 86400000));
    const ref = dias.filter((d) => d <= limite).pop() || (dias[0] !== hoje ? dias[0] : null);
    if (ref) { base7d = ref; cresc7d = total - Number(todos[ref]); }
    const velhos = dias.filter((d) => d < diaSP(new Date(Date.now() - 60 * 86400000)));
    if (velhos.length) await redis.hdel(h, ...velhos);
  } catch (_) { /* sem Redis: só não mostra o crescimento */ }
  dbCache = {
    em: Date.now(),
    valor: { nome: tot.nome, total, crescimento: cresc7d, desde: base7d,
      tabelas: tabelas.map((t) => ({ tabela: t.tabela, total: Number(t.total), dados: Number(t.dados), indices: Number(t.total) - Number(t.dados), linhas: Number(t.linhas) })) },
  };
  return dbCache.valor;
}

// ── Saúde do Postgres (v197.44, pedido do usuário: "saúde do banco de dados") ── tudo leitura das views
// pg_stat_* (nada é gravado). Cache de 60 s. Sinais: conexões em uso × máximo, % de leitura servida pela memória
// (cache hit — abaixo de ~95% o banco está lendo muito do disco), transação/consulta aberta há muito tempo
// (segura bloqueios e impede a limpeza), consultas esperando bloqueio, deadlocks, e tabelas com muita linha
// morta (precisam de VACUUM — o autovacuum normalmente resolve sozinho).
let pgCache = { valor: null, em: 0 };
async function pgHealth() {
  if (pgCache.valor && Date.now() - pgCache.em < 60000) return pgCache.valor;
  const q = (sql) => pool.query(sql).then((r) => r.rows);
  const [[geral], [conn], [longa], mortas] = await Promise.all([
    q(`SELECT current_setting('server_version') AS versao, current_setting('max_connections')::int AS max_conn,
              EXTRACT(EPOCH FROM now() - pg_postmaster_start_time())::bigint AS uptime_s,
              d.blks_hit::bigint AS hit, d.blks_read::bigint AS lido, d.deadlocks::bigint AS deadlocks,
              d.xact_commit::bigint AS commits, d.xact_rollback::bigint AS rollbacks, d.temp_bytes::bigint AS temp_bytes
         FROM pg_stat_database d WHERE d.datname = current_database()`),
    q(`SELECT count(*)::int AS total, count(*) FILTER (WHERE state = 'active')::int AS ativas,
              count(*) FILTER (WHERE state = 'idle in transaction')::int AS ociosas_em_transacao,
              count(*) FILTER (WHERE wait_event_type = 'Lock')::int AS esperando_lock
         FROM pg_stat_activity WHERE backend_type = 'client backend'`),
    q(`SELECT COALESCE(EXTRACT(EPOCH FROM max(now() - xact_start)), 0)::bigint AS mais_longa_s,
              count(*) FILTER (WHERE now() - xact_start > interval '5 minutes')::int AS acima_5min
         FROM pg_stat_activity WHERE backend_type = 'client backend' AND xact_start IS NOT NULL AND pid <> pg_backend_pid()`),
    q(`SELECT relname AS tabela, n_live_tup::bigint AS vivas, n_dead_tup::bigint AS mortas,
              GREATEST(last_autovacuum, last_vacuum) AS ultimo_vacuum
         FROM pg_stat_user_tables WHERE n_dead_tup > 1000 ORDER BY n_dead_tup DESC LIMIT 5`),
  ]);
  const hit = Number(geral.hit), lido = Number(geral.lido);
  pgCache = { em: Date.now(), valor: {
    versao: geral.versao, uptime_s: Number(geral.uptime_s),
    conexoes: { ...conn, max: geral.max_conn, uso_pct: geral.max_conn ? Math.round(conn.total / geral.max_conn * 100) : null },
    cache_hit_pct: hit + lido ? Math.round(hit / (hit + lido) * 1000) / 10 : null,
    transacao_mais_longa_s: Number(longa.mais_longa_s), transacoes_acima_5min: longa.acima_5min,
    deadlocks: Number(geral.deadlocks), rollbacks: Number(geral.rollbacks), commits: Number(geral.commits), temp_bytes: Number(geral.temp_bytes),
    linhas_mortas: mortas.map((m) => ({ tabela: m.tabela, vivas: Number(m.vivas), mortas: Number(m.mortas), ultimo_vacuum: m.ultimo_vacuum })),
  } };
  return pgCache.valor;
}

// ── Redis (v197.44, pedido do usuário) ── INFO + DBSIZE (só leitura). Memória usada × limite (maxmemory; 0 = sem
// limite → compara com a RAM do servidor), nº de chaves, clientes, acertos do cache, chaves expulsas por falta de
// memória e o último salvamento em disco (RDB) — se falhar, o Redis pode recusar gravações.
async function redisHealth() {
  const [info, chaves] = await Promise.all([redis.info(), redis.dbsize()]);
  const kv = {};
  for (const l of String(info).split(/\r?\n/)) { const i = l.indexOf(':'); if (i > 0 && l[0] !== '#') kv[l.slice(0, i)] = l.slice(i + 1); }
  const n = (k) => (kv[k] == null || kv[k] === '' ? null : Number(kv[k]));
  const usada = n('used_memory'), max = n('maxmemory') || 0, ram = n('total_system_memory') || os.totalmem();
  const hits = n('keyspace_hits') || 0, miss = n('keyspace_misses') || 0;
  return {
    versao: kv.redis_version || null, uptime_s: n('uptime_in_seconds'), chaves: Number(chaves),
    memoria: { usada, pico: n('used_memory_peak'), rss: n('used_memory_rss'), max, ram,
      uso_pct: usada != null ? Math.round(usada / (max || ram) * 1000) / 10 : null, politica: kv.maxmemory_policy || null },
    clientes: n('connected_clients'), ops_seg: n('instantaneous_ops_per_sec'),
    hit_pct: hits + miss ? Math.round(hits / (hits + miss) * 1000) / 10 : null, expulsas: n('evicted_keys'),
    persistencia: { rdb_status: kv.rdb_last_bgsave_status || null, rdb_ultimo: n('rdb_last_save_time') ? n('rdb_last_save_time') * 1000 : null,
      mudancas_pendentes: n('rdb_changes_since_last_save'), aof: kv.aof_enabled === '1' },
  };
}

// ── MCP PostgreSQL (v197.54, pedido do usuário) ── status do servidor MCP do Claude Code (.claude/mcp-postgres.md).
// Lê o /health LOCAL dele (só contadores, nenhum dado do banco) com limite de 2 s. MCP_HEALTH_URL=off → não instalado.
async function mcpHealth() {
  const url = process.env.MCP_HEALTH_URL || 'http://127.0.0.1:8765/health';
  if (url === 'off') return null;
  try {
    // + monitoramento de acesso (/acessos, também só local): últimas chamadas, origens 24 h, IPs bloqueados.
    const [r, a] = await Promise.all([
      fetch(url, { signal: AbortSignal.timeout(2000) }),
      fetch(url.replace(/\/health$/, '/acessos'), { signal: AbortSignal.timeout(2000) }).catch(() => null),
    ]);
    if (!r.ok) return { erro: `respondeu HTTP ${r.status}` };
    const saude = await r.json();
    saude.acessos = a && a.ok ? await a.json().catch(() => null) : null;
    return saude;
  } catch (e) {
    return { erro: e.name === 'TimeoutError' ? 'sem resposta em 2 s' : 'fora do ar (serviço mcp-postgres parado?)' };
  }
}

async function getSnapshot() {
  const [filas, hbWorker, hbServer, bootsWorker, bootsServer, banco, postgres, redisInfo, mcp] = await Promise.all([
    queueCounts().catch(() => null),
    redis.get('health:hb:worker').catch(() => null),
    redis.get('health:hb:server').catch(() => null),
    bootsInWindow('worker'),
    bootsInWindow('server'),
    dbSize().catch((e) => { console.error('[health] tamanho do banco', e.message); return null; }),
    pgHealth().catch((e) => { console.error('[health] postgres', e.message); return null; }),
    Promise.race([redisHealth(), new Promise((_, rej) => setTimeout(() => rej(new Error('Redis sem resposta em 3 s')), 3000))])
      .catch((e) => { console.error('[health] redis', e.message); return { erro: e.message }; }),
    mcpHealth(),
  ]);

  const { rows: whRows } = await pool.query(
    `SELECT topic, received_at, status FROM webhook_logs ORDER BY id DESC LIMIT 1`
  );
  const { rows: syncs } = await pool.query(
    `SELECT name, cron, last_run, duration_ms, status FROM schedule_jobs ORDER BY last_run DESC NULLS LAST`
  );

  // Nota: NÃO usamos COUNT(webhook_logs WHERE status='pending') como sinal de
  // "travado" — o gateway grava 1 linha 'pending' por webhook recebido, mas o
  // jobId estável deduplica no BullMQ e os duplicados nunca viram job (nem
  // 'processed'), então acumulam 'pending' pra sempre (log, não fila parada). O
  // sinal real de webhook empilhando é o backlog do BullMQ (filas.backlog).
  return {
    filas,
    ultimo_webhook: whRows[0] || null,
    syncs,
    processos: {
      worker: procStatus(hbWorker, bootsWorker),
      server: procStatus(hbServer, bootsServer),
    },
    servidor: (() => { try { return serverMetrics(); } catch (_) { return null; } })(),
    banco: banco && postgres ? { ...banco, saude: postgres } : banco,
    redis: redisInfo,
    mcp,
    limites: {
      backlog: QUEUE_BACKLOG_MAX, failed: FAILED_MAX, boot_loop: BOOT_LOOP_THRESHOLD,
      disk: DISK_MAX_PCT, mem: MEM_MAX_PCT,
    },
    ts: Date.now(),
  };
}

// ── Alertas (worker roda a cada 5 min + 90s após o boot) ───
// Dedup no Redis: só dispara na transição bom→ruim; limpa quando normaliza.
async function alertOnce(kind, isBad, message) {
  const key = `health:alerted:${kind}`;
  try {
    const already = await redis.get(key);
    if (isBad && !already) {
      await redis.set(key, '1', 'EX', 6 * 3600);
      await tgNotify('tg_saude', message);
    } else if (!isBad && already) {
      await redis.del(key);
    }
  } catch (_) { /* ignore */ }
}

async function checkAndAlert() {
  try {
    const snap = await getSnapshot();
    const f = snap.filas || {};
    await alertOnce('backlog', (f.backlog || 0) > QUEUE_BACKLOG_MAX,
      `⚠️ <b>Fila acumulando</b>\n${f.backlog} jobs na fila (aguardando+atrasados). Limite ${QUEUE_BACKLOG_MAX}.\nVer Saúde do Sistema.`);
    await alertOnce('failed', (f.failed || 0) > FAILED_MAX,
      `🚨 <b>Jobs em dead-letter</b>\n${f.failed} jobs na fila de falha. Limite ${FAILED_MAX}.\n<code>journalctl -u ml-worker-novo -n 80</code>`);
    await alertOnce('boot_worker', snap.processos.worker.restart_loop,
      `🚨 <b>Worker reiniciando em loop</b>\n${snap.processos.worker.boots_10min} reinícios em 10min — provável crash-loop.\n<code>systemctl status ml-worker-novo</code>`);
    await alertOnce('boot_server', snap.processos.server.restart_loop,
      `🚨 <b>Servidor reiniciando em loop</b>\n${snap.processos.server.boots_10min} reinícios em 10min.\n<code>systemctl status ml-dashboard-novo</code>`);
    await alertOnce('server_down', snap.processos.server.down,
      `🚨 <b>Servidor sem heartbeat</b>\nml-dashboard-novo parou de responder há +2min. Pode estar fora do ar.`);
    const sv = snap.servidor || {};
    await alertOnce('disk', sv.disk && sv.disk.used_pct > DISK_MAX_PCT,
      `🚨 <b>Disco quase cheio</b>\n${sv.disk?.used_pct}% usado (livre ${sv.disk ? (sv.disk.free / 1e9).toFixed(1) : '?'} GB). Limpe vídeos/backups/logs antes de encher — disco cheio derruba o serviço.`);
    await alertOnce('mem', sv.mem && sv.mem.used_pct > MEM_MAX_PCT,
      `⚠️ <b>Memória alta</b>\nRAM em ${sv.mem?.used_pct}% (livre ${sv.mem ? (sv.mem.free / 1e9).toFixed(1) : '?'} GB).`);
  } catch (e) {
    console.error('[health] checkAndAlert erro:', e.message);
  }
}

// ── MCP: IP bloqueado por token errado → aviso no Telegram (v197.55, aprovado pelo usuário 07/12/2026) ──
// O MCP bloqueia (10 tokens errados em 15 min → 24 h) e lista em /acessos; aqui só AVISA, 1 vez por bloqueio
// (Redis SET NX com o horário do bloqueio na chave). tgNotifyForce: segurança avisa mesmo no silêncio noturno.
const { mensagemBloqueioMcp } = require('./mcpAlerta');   // texto do aviso (puro, testado)
async function checkMcpBloqueios() {
  const url = (process.env.MCP_HEALTH_URL || 'http://127.0.0.1:8765/health');
  if (url === 'off') return;
  try {
    const r = await fetch(url.replace(/\/health$/, '/acessos'), { signal: AbortSignal.timeout(3000) });
    if (!r.ok) return;
    const ac = await r.json();
    for (const b of ac.bloqueados || []) {
      const chave = `mcp:bloqueio:avisado:${b.ip}:${b.bloqueado_em || b.ate}`;
      const novo = await redis.set(chave, '1', 'EX', 26 * 3600, 'NX');
      if (!novo) continue;
      await tgNotifyForce('tg_saude', mensagemBloqueioMcp(b, ac.bloqueio));
      console.warn(`[health] MCP: aviso de IP bloqueado enviado (${b.ip})`);
    }
  } catch (_) { /* MCP fora do ar: a Saúde do Sistema já mostra */ }
}

module.exports = { startHeartbeat, getSnapshot, checkAndAlert, checkMcpBloqueios, recordBoot, serverMetrics, DISK_MAX_PCT, MEM_MAX_PCT };
