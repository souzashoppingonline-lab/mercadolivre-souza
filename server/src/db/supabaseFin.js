// Cliente REST do Supabase do módulo FINANCEIRO — banco SEPARADO do Postgres
// principal (dados reais de outra ferramenta; nada pode ser perdido). Fala só
// com o PostgREST (/rest/v1) e a Storage API dele. NUNCA migra (schema é
// gerenciado fora deste repositório, pelo app original — "Readdy" nos
// comentários deste arquivo). Escrita É permitida, mas só nas tabelas da
// allowlist `WRITE_ALLOW` abaixo (cresce conforme as telas ficam prontas) —
// esse comentário já foi "read-only por design" antes da 1ª tela migrar pra
// gravar aqui; deixado desatualizado teria induzido a próxima tarefa a achar
// que escrita não existe. Credenciais vêm do .env (env.financeiro), nunca do
// frontend. Ver .claude/modules.md.
const env = require('../config/env');

const BASE = () => (env.financeiro.supabaseUrl || '').replace(/\/+$/, '');
const KEY = () => env.financeiro.supabaseKey || '';

function isConfigured() {
  return !!(BASE() && KEY());
}

function headers() {
  // Mesmo comportamento do cliente oficial supabase-js (o que o Readdy usa neste
  // mesmo projeto e funciona): a chave vai NOS DOIS headers — `apikey` e
  // `Authorization: Bearer`. Vale para anon/publishable/secret. (A doc nova diz
  // pra não mandar no Bearer, mas na prática deste projeto os dois headers são o
  // que conecta — então seguimos o supabase-js.)
  const k = KEY();
  return { apikey: k, Authorization: `Bearer ${k}` };
}

// Prefixo mascarado da chave carregada — só pra diagnóstico na tela de status
// (confirma QUAL chave o servidor está usando, sem expor a chave inteira).
function keyHint() {
  const k = KEY();
  if (!k) return null;
  return `${k.slice(0, 14)}…(${k.length})`;
}

// Toda chamada ao Supabase tem prazo (16/12/2026): sem isso, uma conexão que travava no caminho deixava a
// tela do Financeiro carregando para sempre. Leitura que estoura o prazo ou cai a rede tenta 1× de novo
// (conexão nova); gravação NÃO repete (poderia gravar 2×) — devolve o erro para a tela mostrar.
const PRAZO_LEITURA_MS = 15000, PRAZO_GRAVACAO_MS = 30000;
async function fetchComPrazo(url, opts, leitura) {
  const tentar = () => fetch(url, { ...opts, signal: AbortSignal.timeout(leitura ? PRAZO_LEITURA_MS : PRAZO_GRAVACAO_MS) });
  try { return await tentar(); } catch (e) {
    if (!leitura) throw prazoErro(e);
    console.warn('[supabaseFin] leitura falhou, tentando de novo:', e.name || e.message);
    try { return await tentar(); } catch (e2) { throw prazoErro(e2); }
  }
}
function prazoErro(e) {
  const tempo = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
  const err = new Error(tempo ? 'O Supabase não respondeu a tempo — tente de novo em instantes.' : `Sem conexão com o Supabase (${e && e.message}).`);
  err.status = 504; return err;
}

// GET cru no PostgREST. `path` começa com '/'. Lança erro com status legível.
async function get(path) {
  if (!isConfigured()) {
    const e = new Error('Módulo Financeiro não configurado — defina SUPABASE_FIN_URL e SUPABASE_FIN_KEY no .env do servidor.');
    e.code = 'NOT_CONFIGURED';
    throw e;
  }
  const url = `${BASE()}/rest/v1${path}`;
  const r = await fetchComPrazo(url, { headers: headers() }, true);
  const text = await r.text();
  let body; try { body = text ? JSON.parse(text) : null; } catch (_) { body = text; }
  if (!r.ok) {
    const e = new Error(`Supabase respondeu ${r.status}: ${typeof body === 'string' ? body : (body?.message || JSON.stringify(body))}`);
    e.status = r.status;
    throw e;
  }
  return body;
}

// Lista as tabelas do Supabase. O índice OpenAPI da raiz (/rest/v1/) costuma
// dar 401 com a chave pública (só a service_role introspecciona), então:
//  1) tenta a raiz com apikey-only e depois com os dois headers;
//  2) se falhar, usa a lista configurada em SUPABASE_FIN_TABLES (CSV) — jeito
//     garantido quando a chave anon não lista o índice.
async function listTables() {
  const base = BASE();
  const attempts = [{ apikey: KEY() }, headers()];
  for (const h of attempts) {
    try {
      const r = await fetch(`${base}/rest/v1/`, { headers: h });
      if (r.ok) {
        const spec = await r.json().catch(() => ({}));
        const defs = spec?.definitions || spec?.components?.schemas || {};
        const keys = Object.keys(defs);
        if (keys.length) return keys.sort();
      }
    } catch (_) { /* tenta a próxima estratégia */ }
  }
  const configured = String(process.env.SUPABASE_FIN_TABLES || '')
    .split(',').map((s) => s.trim()).filter(Boolean);
  if (configured.length) return configured.sort();
  const e = new Error('A chave não consegue listar o índice do banco (introspecção bloqueada). Use a chave service_role (sb_secret) OU liste as tabelas em SUPABASE_FIN_TABLES no .env.');
  e.status = 422;
  throw e;
}

// Prévia de linhas de uma tabela (READ-ONLY). Sanitiza o nome (PostgREST usa o
// nome como path) e limita a quantidade. `limit` teto de 200.
async function previewTable(nome, limit = 50) {
  if (!/^[a-zA-Z0-9_]+$/.test(String(nome || ''))) {
    const e = new Error('nome de tabela inválido'); e.status = 400; throw e;
  }
  const lim = Math.min(Math.max(Number(limit) || 50, 1), 200);
  return get(`/${nome}?limit=${lim}`);
}

// Busca linhas de uma tabela (READ-ONLY) com limite maior — pra telas reais
// (fluxo de caixa, etc.). `order` opcional no formato coluna(.asc|.desc).
// Lê até `limit` linhas PAGINANDO de 1000 em 1000: o PostgREST do Supabase
// devolve no máximo 1000 linhas por resposta (max-rows), sem erro — antes
// daqui uma tabela com 1001+ linhas chegava cortada nas telas (Fluxo de Caixa,
// Boletos, Vendas Detalhadas…), ver known-bugs.md. Desempate por `id` na
// ordenação pra a paginação não pular nem repetir linha quando várias têm a
// mesma data; tabela sem coluna `id` (400 na 1ª página) cai pra ordenação
// simples. Teto 20000 (o maior pedido hoje: cash_flow_entries).
const PAGINA = 1000;
const MAX_LINHAS = 20000;
async function selectRowsDireto(nome, limit = 1000, order = '', filtro = '') {
  if (!/^[a-zA-Z0-9_]+$/.test(String(nome || ''))) {
    const e = new Error('nome de tabela inválido'); e.status = 400; throw e;
  }
  const lim = Math.min(Math.max(Number(limit) || 1000, 1), MAX_LINHAS);
  let filtroQs = '';
  // Filtro simples de igualdade: "coluna=eq.valor" (coluna sanitizada, valor codificado).
  if (filtro) {
    const m = /^([a-zA-Z0-9_]+)=eq\.(.+)$/.exec(String(filtro));
    if (m) filtroQs = `&${m[1]}=eq.${encodeURIComponent(m[2])}`;
  }
  const ordemValida = order && /^[a-zA-Z0-9_]+(\.(asc|desc))?$/.test(order) ? order : '';
  const comDesempate = ordemValida ? (/^id(\.|$)/.test(ordemValida) ? ordemValida : `${ordemValida},id.asc`) : 'id.asc';
  const pagina = (ordem, offset, qtd) =>
    get(`/${nome}?limit=${qtd}&offset=${offset}${ordem ? `&order=${encodeURIComponent(ordem)}` : ''}${filtroQs}`);

  let ordem = comDesempate;
  const out = [];
  for (let offset = 0; offset < lim; offset += PAGINA) {
    const qtd = Math.min(PAGINA, lim - offset);
    let rows;
    try { rows = await pagina(ordem, offset, qtd); } catch (e) {
      if (offset === 0 && e.status === 400 && ordem !== ordemValida) { ordem = ordemValida; rows = await pagina(ordem, offset, qtd); }
      else throw e;
    }
    if (!Array.isArray(rows)) return rows;
    out.push(...rows);
    if (rows.length < qtd) break;
  }
  return out;
}

// ── Cache curto das leituras (16/12/2026) ────────────────────────────────────
// O banco responde em ms, mas cada ida à API do Supabase leva 0,2–3,5 s. Guarda o resultado no Redis
// por CACHE_SEG por (tabela, limite, ordem, filtro). Toda gravação feita por este módulo sobe a "versão"
// da tabela (fin:ver:<tabela>), então a leitura seguinte já busca de novo — o que se salva pela tela
// aparece na hora. Gravação feita FORA do sistema (direto no Supabase) aparece em até CACHE_SEG.
// Redis fora do ar ou lento (> 300 ms) → lê direto, nunca trava a tela.
const CACHE_SEG = 60;
const CACHE_MAX_BYTES = 5 * 1024 * 1024;
let _redis = null;
const redis = () => (_redis || (_redis = require('./redis')));
const comPrazo = (p, ms = 300) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('redis lento')), ms))]);
async function versaoTabela(nome) { return (await comPrazo(redis().get(`fin:ver:${nome}`))) || '0'; }
async function invalidarTabela(nome) {
  try { await comPrazo(redis().incr(`fin:ver:${nome}`)); }
  catch (e) { console.warn('[supabaseFin] não invalidou cache de', nome, '-', e.message); }
}
async function selectRows(nome, limit = 1000, order = '', filtro = '') {
  let chave = null;
  try {
    if (/^[a-zA-Z0-9_]+$/.test(String(nome || ''))) {
      chave = `fin:sel:${nome}:${await versaoTabela(nome)}:${limit}:${order || ''}:${filtro || ''}`;
      const hit = await comPrazo(redis().get(chave));
      if (hit) return JSON.parse(hit);
    }
  } catch (_) { chave = null; }   // sem Redis: segue direto
  const rows = await selectRowsDireto(nome, limit, order, filtro);
  if (chave && Array.isArray(rows)) {
    const json = JSON.stringify(rows);
    if (json.length <= CACHE_MAX_BYTES) comPrazo(redis().set(chave, json, 'EX', CACHE_SEG)).catch(() => {});
  }
  return rows;
}

// ── ESCRITA (migração: este sistema passa a gravar no Supabase) ──────────────
// Allowlist de tabelas que a UI pode gravar — cresce conforme as telas ficam
// prontas. Nunca gravar em tabela fora desta lista. Escrita exige chave
// service_role (sb_secret); com a publishable o Supabase costuma recusar (RLS).
const WRITE_ALLOW = new Set(['sales_entries', 'sales_entries_detail', 'stores', 'expenses', 'expense_categories', 'boletos_mensais', 'receivables', 'boleto_categories', 'cartoes', 'parcelas_cartao', 'parcela_tags', 'fatura_pagamentos', 'boletos_recorrentes', 'cash_flow_entries', 'cash_flow_categories', 'cash_flow_recurring', 'contas_bancarias', 'conta_empresas', 'manual_cash_flow_values', 'forecast_starting_balance', 'pedido_empresas', 'pedidos', 'pedido_fornecedores', 'pedido_contatos', 'compras_cmv', 'compras_xml', 'auditoria_xml_importacao', 'monthly_closing', 'monthly_goals']);
function assertWritable(nome) {
  if (!/^[a-zA-Z0-9_]+$/.test(String(nome || '')) || !WRITE_ALLOW.has(nome)) {
    const e = new Error(`Escrita não permitida na tabela "${nome}".`); e.status = 403; throw e;
  }
}
async function writeReq(method, path, body, extraHeaders) {
  if (!isConfigured()) { const e = new Error('Módulo Financeiro não configurado.'); e.code = 'NOT_CONFIGURED'; throw e; }
  const r = await fetchComPrazo(`${BASE()}/rest/v1${path}`, {
    method,
    headers: { ...headers(), 'Content-Type': 'application/json', Prefer: 'return=representation', ...extraHeaders },
    body: body ? JSON.stringify(body) : undefined,
  }, false);
  const text = await r.text(); let b; try { b = text ? JSON.parse(text) : null; } catch (_) { b = text; }
  if (!r.ok) {
    const msg = typeof b === 'string' ? b : (b?.message || b?.hint || JSON.stringify(b));
    const e = new Error(`Supabase ${r.status}: ${msg}`); e.status = r.status; throw e;
  }
  return b;
}
// Toda gravação invalida o cache de leitura da tabela (mesmo se falhar no meio — melhor reler que mostrar velho).
async function gravar(nome, fn) { try { return await fn(); } finally { await invalidarTabela(nome); } }
async function insertRow(nome, obj) { assertWritable(nome); return gravar(nome, () => writeReq('POST', `/${nome}`, obj)); }
async function updateRow(nome, id, obj) { assertWritable(nome); return gravar(nome, () => writeReq('PATCH', `/${nome}?id=eq.${encodeURIComponent(id)}`, obj)); }
async function deleteRow(nome, id) { assertWritable(nome); return gravar(nome, () => writeReq('DELETE', `/${nome}?id=eq.${encodeURIComponent(id)}`)); }
// Upsert por coluna(s) alternativa(s) à PK (ex. month,year em monthly_closing,
// que não tem UNIQUE por id) — usa o `Prefer: resolution=merge-duplicates` do
// PostgREST + `?on_conflict=`. Exige que o Supabase tenha uma constraint
// UNIQUE nessas colunas (senão o Postgres rejeita o on_conflict, erro
// propagado igual a qualquer outra falha de escrita, nunca mascarado).
async function upsertRow(nome, obj, onConflict) {
  assertWritable(nome);
  if (!/^[a-zA-Z0-9_,]+$/.test(String(onConflict || ''))) { const e = new Error('onConflict inválido'); e.status = 400; throw e; }
  return gravar(nome, () => writeReq('POST', `/${nome}?on_conflict=${onConflict}`, obj, { Prefer: 'resolution=merge-duplicates,return=representation' }));
}

// ── STORAGE (comprovantes fiscais) ──────────────────────────────────────────
// Documento de aluguel/água/luz/serviço/frete nem sempre é XML — pode ser PDF
// ou foto. Texto cabe numa coluna (é o que compras_xml.xml_original faz com o
// XML), binário não: virar base64 numa linha inflaria a tabela e o payload de
// toda leitura. Então aqui o backend fala com a Storage API do Supabase, que é
// um endpoint diferente do PostgREST (/storage/v1, não /rest/v1).
const BUCKET = process.env.SUPABASE_FIN_BUCKET || 'documentos-fiscais';

async function ensureBucket() {
  // Idempotente: 409 = já existe, e é o caso normal depois da primeira vez.
  const r = await fetch(`${BASE()}/storage/v1/bucket`, {
    method: 'POST',
    headers: { ...headers(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ id: BUCKET, name: BUCKET, public: false }),
  });
  if (r.ok || r.status === 409) return true;
  const t = await r.text();
  if (/already exists/i.test(t)) return true;
  const e = new Error(`Não consegui criar o bucket "${BUCKET}": ${t}`); e.status = r.status; throw e;
}

// `caminho` já vem sanitizado pela rota. Devolve o caminho gravado.
async function uploadObject(caminho, buffer, contentType) {
  if (!isConfigured()) { const e = new Error('Módulo Financeiro não configurado.'); e.code = 'NOT_CONFIGURED'; throw e; }
  await ensureBucket();
  const r = await fetch(`${BASE()}/storage/v1/object/${BUCKET}/${caminho}`, {
    method: 'POST',
    headers: { ...headers(), 'Content-Type': contentType || 'application/octet-stream', 'x-upsert': 'true' },
    body: buffer,
  });
  if (!r.ok) {
    const t = await r.text();
    const e = new Error(`Supabase Storage ${r.status}: ${t}`); e.status = r.status; throw e;
  }
  return `${BUCKET}/${caminho}`;
}

// Baixa o objeto. O bucket é privado, então o download passa por aqui (com a
// chave do servidor) em vez de uma URL pública.
async function downloadObject(caminho) {
  if (!isConfigured()) { const e = new Error('Módulo Financeiro não configurado.'); e.code = 'NOT_CONFIGURED'; throw e; }
  const semBucket = String(caminho).replace(new RegExp(`^${BUCKET}/`), '');
  const r = await fetch(`${BASE()}/storage/v1/object/${BUCKET}/${semBucket}`, { headers: headers() });
  if (!r.ok) {
    const e = new Error(`Supabase Storage ${r.status} ao baixar "${semBucket}"`); e.status = r.status; throw e;
  }
  return { buffer: Buffer.from(await r.arrayBuffer()), contentType: r.headers.get('content-type') || 'application/octet-stream' };
}

// v186 (Análise Tributária): alguns registros de compras_xml.xml_original guardam
// o LINK do arquivo no Storage (bucket xml-notas) em vez do conteúdo. Baixa SÓ
// links do próprio projeto Supabase do Financeiro (nunca URL arbitrária — evita
// o servidor buscar endereço de fora), com a chave do servidor.
async function baixarDoProprioStorage(url) {
  if (!isConfigured()) { const e = new Error('Módulo Financeiro não configurado.'); e.code = 'NOT_CONFIGURED'; throw e; }
  const base = `${BASE()}/storage/v1/object/`;
  const u = String(url || '').trim();
  if (!u.startsWith(base) || /\.\.|[\s<>"']/.test(u.slice(base.length))) { const e = new Error('link de arquivo fora do Storage do Financeiro'); e.status = 400; throw e; }
  // .../object/public/<bucket>/<caminho> → .../object/<bucket>/<caminho> (autenticado; funciona com bucket público ou privado)
  const autenticado = base + u.slice(base.length).replace(/^public\//, '');
  const r = await fetch(autenticado, { headers: headers() });
  if (!r.ok) { const e = new Error(`Supabase Storage ${r.status} ao baixar o XML`); e.status = r.status; throw e; }
  return await r.text();
}

// Teste de conexão leve (usado pela tela de status do módulo).
async function ping() {
  if (!isConfigured()) return { configured: false, key_hint: keyHint(), url: BASE() || null };
  try {
    const tabelas = await listTables();
    return { configured: true, ok: true, total_tabelas: tabelas.length, key_hint: keyHint(), url: BASE() };
  } catch (e) {
    return { configured: true, ok: false, error: e.message, status: e.status || null, key_hint: keyHint(), url: BASE() };
  }
}

module.exports = { isConfigured, get, listTables, previewTable, selectRows, selectRowsDireto, invalidarTabela, insertRow, updateRow, deleteRow, upsertRow, ping, keyHint, uploadObject, downloadObject, baixarDoProprioStorage, BUCKET };
