// Configurações das Provas guardadas em app_config (key/value). Hoje: data de início do controle (v158, 11/12/2026) —
// reclamações antes dela não entram em indicadores, cobrança (sem prova/pendências) nem na criação automática.
const pool = require('./db/pool');

const CHAVE = 'provas_inicio_controle';
const DATA = /^\d{4}-\d{2}-\d{2}$/;
let cache = null, cacheEm = 0;

async function inicioControle() {
  if (cache !== null && Date.now() - cacheEm < 60000) return cache || null;
  try {
    const { rows } = await pool.query(`SELECT value FROM app_config WHERE key = $1`, [CHAVE]);
    cache = rows[0] && DATA.test(rows[0].value) ? rows[0].value : '';
  } catch (e) { console.warn('[provasConfig]', e.message); cache = ''; }
  cacheEm = Date.now();
  return cache || null;
}

async function salvarInicio(data) {
  const v = data ? String(data).slice(0, 10) : '';
  if (v && !DATA.test(v)) throw Object.assign(new Error('data inválida (use dd/mm/aaaa)'), { status: 400 });
  await pool.query(`INSERT INTO app_config (key, value, updated_at) VALUES ($1, $2, now())
                    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`, [CHAVE, v]);
  cache = v; cacheEm = Date.now();
  return v || null;
}

// A maior das duas datas (o período pedido não pode começar antes do início do controle).
const maiorData = (a, b) => (!a ? b : !b ? a : a > b ? a : b);

module.exports = { inicioControle, salvarInicio, maiorData };
