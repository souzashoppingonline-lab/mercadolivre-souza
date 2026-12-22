// Análise Tributária (v186) — rotas da página pages/financeiro-analise-tributaria.html.
// Montadas em /api/financeiro/tributario ANTES de /api/financeiro (mesmo gate de
// admin do módulo — ver MODULES em routes/staffAuth.js). Regras puras em
// ../tributario.js. Detalhes: .claude/analise-tributaria.md.
//   GET  /resumo?empresa=           → Simples por empresa (RBT12, faixa, alíquota) + grupo + lojas × empresa
//   GET  /estados?dias=&empresa=    → vendas por estado (pedidos e faturamento, nº e %)
//   GET  /fornecedores?empresa=     → créditos por fornecedor (relê os XMLs de compra guardados)
//   PATCH /lojas { mapa }            → grava o vínculo loja → empresa (app_config)
const express = require('express');
const pool = require('../db/pool');
const supa = require('../db/supabaseFin');
const { cached } = require('../db/cached');
const redis = require('../db/redis');
const trib = require('../tributario');

const router = express.Router();
const CHAVE_MAPA = 'tributario_lojas_empresa';
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

// Empresas (CNPJ) = lojas do Supabase Financeiro, menos as de canal ("SHOPEE R SOUZA",
// "TIKTOK SHOP UNIFULL", "AMAZON RSOUZA" — canal + nome da empresa).
async function empresasFin() {
  if (!supa.isConfigured()) return [];
  const rows = await supa.selectRows('stores', 200).catch(() => []);
  return (rows || []).filter((s) => s.ativa !== false && !/^(SHOPEE|TIKTOK|AMAZON)\s+\S/i.test(String(s.name || '').trim()))
    .map((s) => ({ id: s.id, nome: String(s.name).trim(), cnpj: s.cnpj || null, razao_social: s.razao_social || null }));
}

// Lojas do marketplace (Postgres local) + empresa de cada uma: a gravada pelo
// usuário, senão a sugestão pelo apelido (`sugerirEmpresa`).
async function lojasComEmpresa(empresas) {
  const [{ rows: lojas }, { rows: cfg }] = await Promise.all([
    pool.query(`SELECT s.id, s.nickname, COALESCE(m.code, 'ML') AS mkt FROM stores s LEFT JOIN marketplaces m ON m.id = s.marketplace_id ORDER BY s.id`),
    pool.query(`SELECT value FROM app_config WHERE key = $1`, [CHAVE_MAPA]),
  ]);
  let mapa = {};
  try { mapa = JSON.parse(cfg[0]?.value || '{}') || {}; } catch (_) { mapa = {}; }
  const nomes = empresas.map((e) => e.nome);
  return lojas.map((l) => {
    const gravada = Object.prototype.hasOwnProperty.call(mapa, String(l.id)) ? mapa[String(l.id)] : undefined;
    return { store_id: l.id, nickname: l.nickname, mkt: l.mkt,
      empresa: gravada !== undefined ? (gravada || null) : trib.sugerirEmpresa(l.nickname, nomes),
      sugerida: gravada === undefined };
  });
}
const idsDaEmpresa = (lojas, empresa) => lojas.filter((l) => !empresa || l.empresa === empresa).map((l) => l.store_id);

// ── PGDAS-D oficial (v166) — só números; o PDF é lido no navegador (js/pgdas.js) ──
const mesAtualSP = () => new Date(Date.now() - 3 * 3600000).toISOString().slice(0, 7);
async function listarPgdas() {
  try {
    const { rows } = await pool.query(`SELECT cnpj_base, periodo, rbt12, receita, das, pis_cofins, receitas, origem, enviado_por, updated_at FROM tributario_pgdas ORDER BY periodo DESC, cnpj_base`);
    return rows.map((r) => ({ ...r, rbt12: +r.rbt12, receita: +r.receita, das: +r.das, pis_cofins: r.pis_cofins == null ? null : +r.pis_cofins }));
  } catch (e) {
    if (e.code !== '42P01') throw e;      // tabela ainda não criada (migrate v166 pendente): segue tudo estimado
    console.error('[tributario/pgdas] tabela ausente — rode node src/db/migrate.js'); return [];
  }
}
const pgdasDe = (regs, cnpj) => { const b = trib.cnpjBase(cnpj); return b ? regs.filter((r) => r.cnpj_base === b) : []; };
router.get('/pgdas', async (req, res) => {
  try {
    const [empresas, regs] = await Promise.all([empresasFin(), listarPgdas()]);
    const emps = empresas.map((e) => ({ nome: e.nome, cnpj: e.cnpj, cnpj_base: trib.cnpjBase(e.cnpj), razao_social: e.razao_social }));
    res.json({ empresas: emps, registros: regs.map(({ receitas, ...r }) => ({ ...r, empresa: emps.find((e) => e.cnpj_base === r.cnpj_base)?.nome || null,
      efetiva: r.receita > 0 ? Math.round((r.das / r.receita) * 10000) / 100 : null, meses_anteriores: receitas ? Object.keys(receitas).length : 0 })) });
  } catch (e) { console.error('[tributario/pgdas]', e.message); res.status(500).json({ error: 'Não foi possível listar os PGDAS. Tente de novo em instantes.' }); }
});
router.post('/pgdas', async (req, res) => {
  try {
    const d = trib.validarPgdas(req.body, mesAtualSP());
    const emp = (await empresasFin()).find((e) => trib.cnpjBase(e.cnpj) === d.cnpj_base);
    if (!emp) return res.status(400).json({ error: 'Este CNPJ não é de nenhuma empresa cadastrada no Financeiro. Cadastre o CNPJ na empresa e envie de novo.' });
    // Reenvio (retificação) substitui; digitar à mão não apaga os meses anteriores já lidos de um PDF.
    await pool.query(
      `INSERT INTO tributario_pgdas (cnpj_base, periodo, rbt12, receita, das, pis_cofins, receitas, origem, enviado_por)
       VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9)
       ON CONFLICT (cnpj_base, periodo) DO UPDATE SET rbt12 = EXCLUDED.rbt12, receita = EXCLUDED.receita, das = EXCLUDED.das,
         pis_cofins = EXCLUDED.pis_cofins, receitas = COALESCE(EXCLUDED.receitas, tributario_pgdas.receitas),
         origem = EXCLUDED.origem, enviado_por = EXCLUDED.enviado_por, updated_at = now()`,
      [d.cnpj_base, d.periodo, d.rbt12, d.receita, d.das, d.pis_cofins, d.receitas ? JSON.stringify(d.receitas) : null, d.origem, req.staffUser?.username || null]);
    res.json({ ok: true, empresa: emp.nome, periodo: d.periodo });
  } catch (e) {
    if (e.status === 400) return res.status(400).json({ error: e.message });
    console.error('[tributario/pgdas]', e.message);
    res.status(500).json({ error: e.code === '42P01' ? 'Falta criar a tabela: rode node src/db/migrate.js no servidor.' : 'Não foi possível salvar. Tente de novo em instantes.' });
  }
});
router.delete('/pgdas/:cnpj/:periodo', async (req, res) => {
  try {
    const { rowCount } = await pool.query(`DELETE FROM tributario_pgdas WHERE cnpj_base = $1 AND periodo = $2`, [req.params.cnpj, req.params.periodo]);
    if (!rowCount) return res.status(404).json({ error: 'Este PGDAS já não existe.' });
    res.json({ ok: true });
  } catch (e) { console.error('[tributario/pgdas]', e.message); res.status(500).json({ error: 'Não foi possível apagar. Tente de novo em instantes.' }); }
});

// Receita 12m por empresa → RBT12 e faixa do Simples (usada em /resumo e /simulador-cbs).
async function montarResumo(pgdas) {
    const [empresas, regs] = await Promise.all([empresasFin(), pgdas || listarPgdas()]);
    const lojas = await lojasComEmpresa(empresas);
    // Receita dos últimos 12 meses por loja (pedidos não cancelados, sem Amazon). `dias` = há quantos
    // dias existe histórico dentro da janela — com menos de ~11 meses, a faixa usa a projeção anual.
    const { rows } = await pool.query(
      `SELECT o.store_id, COALESCE(SUM(o.total_amount), 0) AS receita, COUNT(*)::int AS pedidos, MIN(o.date_created) AS desde
         FROM orders o LEFT JOIN marketplaces m ON m.id = o.marketplace_id
        WHERE o.status != 'cancelled' AND COALESCE(m.code, 'ML') != 'AMAZON' AND o.date_created >= now() - interval '12 months'
        GROUP BY o.store_id`);
    const porLoja = new Map(rows.map((r) => [r.store_id, r]));
    const agora = Date.now();
    const nomes = [...new Set([...empresas.map((e) => e.nome), ...lojas.map((l) => l.empresa).filter(Boolean)])];
    const resumo = nomes.map((nome) => {
      const ls = lojas.filter((l) => l.empresa === nome);
      let receita = 0, pedidos = 0, desde = null;
      for (const l of ls) { const r = porLoja.get(l.store_id); if (!r) continue; receita += Number(r.receita); pedidos += r.pedidos; if (!desde || r.desde < desde) desde = r.desde; }
      const dias = desde ? Math.max(1, Math.round((agora - new Date(desde).getTime()) / 86400000)) : 0;
      const projetada = dias && dias < 335 ? receita * 365 / dias : receita;
      const info = empresas.find((e) => e.nome === nome) || {};
      // PGDAS-D da empresa manda; sem ele, a estimativa pelos pedidos.
      const oficial = trib.rbt12Atual(pgdasDe(regs, info.cnpj), mesAtualSP());
      const rbt12 = oficial ? oficial.rbt12 : projetada;
      return { empresa: nome, cnpj: info.cnpj || null, razao_social: info.razao_social || null, lojas: ls.map((l) => l.nickname),
        store_ids: ls.map((l) => l.store_id), empresa_id: info.id ?? null,
        receita_12m: r2(receita), pedidos_12m: pedidos, dias_historico: dias, projetada: !oficial && dias && dias < 335, rbt12: r2(rbt12),
        rbt12_estimado: r2(projetada), fonte_rbt12: oficial ? oficial.fonte : 'estimado', pgdas_periodo: oficial ? oficial.periodo : null,
        simples: trib.faixaSimples(rbt12) };
    }).filter((e) => e.lojas.length || e.receita_12m).sort((a, b) => b.rbt12 - a.rbt12);
    const somaGrupo = resumo.reduce((s, e) => s + e.rbt12, 0);
    const semEmpresa = lojas.filter((l) => !l.empresa).map((l) => ({ ...l, receita_12m: r2(porLoja.get(l.store_id)?.receita || 0) }));
    return {
      empresas: resumo,
      grupo: { rbt12: r2(somaGrupo), sublimite: trib.SUBLIMITE_SP, teto: trib.TETO_SIMPLES,
        acima_sublimite: somaGrupo > trib.SUBLIMITE_SP, acima_teto: somaGrupo > trib.TETO_SIMPLES,
        pct_sublimite: Math.round((somaGrupo / trib.SUBLIMITE_SP) * 1000) / 10 },
      lojas, empresas_disponiveis: nomes, sem_empresa: semEmpresa, tabela_simples: trib.SIMPLES_ANEXO_I,
    };
}
router.get('/resumo', async (req, res) => {
  try { res.json(await montarResumo()); }
  catch (e) { console.error('[tributario/resumo]', e.message); res.status(500).json({ error: e.message }); }
});

router.get('/estados', async (req, res) => {
  try {
    const dias = Math.min(Math.max(Number(req.query.dias) || 365, 1), 730);
    const empresa = String(req.query.empresa || '');
    const lojas = await lojasComEmpresa(await empresasFin());
    const ids = idsDaEmpresa(lojas, empresa);
    if (empresa && !ids.length) return res.json({ dias, empresa, total_pedidos: 0, total_fat: 0, estados: [], sem_estado: { pedidos: 0, fat: 0 } });
    const { rows } = await pool.query(
      `SELECT NULLIF(TRIM(o.buyer_state_name), '') AS estado, COUNT(*)::int AS pedidos, COALESCE(SUM(o.total_amount), 0) AS fat
         FROM orders o LEFT JOIN marketplaces m ON m.id = o.marketplace_id
        WHERE o.status != 'cancelled' AND COALESCE(m.code, 'ML') != 'AMAZON'
          AND o.date_created >= now() - ($1::int || ' days')::interval
          AND ($2::bigint[] IS NULL OR o.store_id = ANY($2::bigint[]))
        GROUP BY 1`, [dias, empresa ? ids : null]);
    const por = new Map(); let semP = 0, semF = 0;
    for (const r of rows) {
      const uf = trib.ufDe(r.estado);
      if (!uf) { semP += r.pedidos; semF += Number(r.fat); continue; }
      const o = por.get(uf) || { uf, nome: trib.UFS[uf], pedidos: 0, fat: 0 };
      o.pedidos += r.pedidos; o.fat += Number(r.fat); por.set(uf, o);
    }
    const lista = [...por.values()];
    const totP = lista.reduce((s, x) => s + x.pedidos, 0), totF = lista.reduce((s, x) => s + x.fat, 0);
    const pct = (a, b) => (b > 0 ? Math.round((a / b) * 1000) / 10 : 0);
    const estados = lista.map((x) => ({ ...x, fat: r2(x.fat), pct_pedidos: pct(x.pedidos, totP), pct_fat: pct(x.fat, totF),
      aliquota_interestadual: trib.aliquotaInterestadualSP(x.uf) })).sort((a, b) => b.fat - a.fat);
    const sp = estados.find((x) => x.uf === 'SP') || { pedidos: 0, fat: 0 };
    res.json({ dias, empresa, total_pedidos: totP, total_fat: r2(totF),
      dentro_sp: { pedidos: sp.pedidos, fat: r2(sp.fat), pct_fat: pct(sp.fat, totF) },
      fora_sp: { pedidos: totP - sp.pedidos, fat: r2(totF - sp.fat), pct_fat: pct(totF - sp.fat, totF), ufs: estados.length - (sp.pedidos ? 1 : 0) },
      estados, sem_estado: { pedidos: semP, fat: r2(semF), pct_pedidos: pct(semP, totP + semP) } });
  } catch (e) { console.error('[tributario/estados]', e.message); res.status(500).json({ error: e.message }); }
});

// Créditos por fornecedor: relê compras_xml.xml_original (conteúdo, ou link do
// Storage do próprio Financeiro — baixado). Cache 10 min por empresa.
async function montarFornecedores(empresa) {
  if (!supa.isConfigured()) return { configurado: false, fornecedores: [], notas: 0, erros: [] };
  const empresas = await empresasFin();
  const alvo = empresa ? empresas.find((e) => e.nome === empresa) : null;
  const rows = (await supa.selectRows('compras_xml', 2000)) || [];
  const notas = [], erros = [];
  for (const r of rows.filter((x) => !alvo || String(x.empresa_id) === String(alvo.id))) {
    try {
      let xml = String(r.xml_original || '');
      if (/^https?:\/\//i.test(xml.trim())) xml = await supa.baixarDoProprioStorage(xml.trim());
      const n = trib.parseNfe(xml);
      notas.push({ ...n, creditos: trib.creditosNota(n) });
    } catch (e) { erros.push({ nota: r.numero_nf || r.chave_nfe, fornecedor: r.razao_emitente, erro: e.message }); }
  }
  const fornecedores = trib.resumoFornecedores(notas);
  const soma = (k) => r2(fornecedores.reduce((s, f) => s + f[k], 0));
  return { configurado: true, empresa: empresa || null, notas: notas.length, erros, fornecedores,
    totais: { total_compras: soma('total_compras'), icms_destacado: soma('icms_destacado'), credito_icms: soma('credito_icms'),
      v_st: soma('v_st'), credito_pis_cofins: soma('credito_pis_cofins') } };
}
router.get('/fornecedores', async (req, res) => {
  try {
    const empresa = String(req.query.empresa || '');
    res.json(await cached(`tributario:fornecedores:${empresa || 'todas'}`, 600, () => montarFornecedores(empresa)));
  } catch (e) { console.error('[tributario/fornecedores]', e.message); res.status(500).json({ error: e.message }); }
});

router.patch('/lojas', async (req, res) => {
  try {
    const mapa = req.body && req.body.mapa;
    if (!mapa || typeof mapa !== 'object' || Array.isArray(mapa)) return res.status(400).json({ error: 'mapa obrigatório: { store_id: empresa }' });
    const limpo = {};
    for (const [k, v] of Object.entries(mapa)) {
      if (!/^\d+$/.test(k)) continue;
      limpo[k] = v == null ? '' : String(v).trim().slice(0, 60);
    }
    await pool.query(
      `INSERT INTO app_config (key, value) VALUES ($1, $2) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [CHAVE_MAPA, JSON.stringify(limpo)]);
    await redis.del('tributario:fornecedores:todas').catch(() => {});
    res.json({ ok: true, mapa: limpo });
  } catch (e) { console.error('[tributario/lojas]', e.message); res.status(500).json({ error: e.message }); }
});

// ── Cadastro fiscal (NCM) — v165 ──
// Anúncios que venderam nos últimos N dias (mais faturamento primeiro) + o NCM
// digitado à mão em items.ncm. Totais (cobertura) sempre sobre TODOS os anúncios do
// período; busca/loja/"só sem NCM" filtram só a lista. `iguais` = outros anúncios com
// o MESMO título (o banco não tem SKU) — usado em "aplicar aos iguais".
router.get('/ncm', async (req, res) => {
  try {
    const dias = Math.min(Math.max(Number(req.query.dias) || 90, 7), 365);
    const busca = String(req.query.busca || '').trim().slice(0, 80);
    const loja = /^\d+$/.test(String(req.query.loja || '')) ? Number(req.query.loja) : null;
    const soSem = req.query.so_sem === '1';
    let { rows } = await pool.query(
      `WITH v AS (
         SELECT o.item_id, COUNT(*)::int AS pedidos, COALESCE(SUM(o.total_amount), 0) AS fat
           FROM orders o LEFT JOIN marketplaces m ON m.id = o.marketplace_id
          WHERE o.status != 'cancelled' AND COALESCE(m.code, 'ML') != 'AMAZON' AND o.item_id IS NOT NULL
            AND o.date_created >= now() - ($1::int || ' days')::interval
          GROUP BY o.item_id),
       t AS (SELECT lower(trim(title)) AS tit, COUNT(*)::int AS n FROM items GROUP BY 1)
       SELECT i.ml_id AS item_id, i.title AS titulo, i.thumbnail AS foto, i.store_id, s.nickname AS loja, COALESCE(m.code, 'ML') AS mkt,
              v.pedidos, v.fat, i.ncm, i.ncm_updated_at, GREATEST(COALESCE(t.n, 1) - 1, 0) AS iguais
         FROM v JOIN items i ON i.ml_id = v.item_id
         LEFT JOIN stores s ON s.id = i.store_id LEFT JOIN marketplaces m ON m.id = i.marketplace_id
         LEFT JOIN t ON t.tit = lower(trim(i.title))
        ORDER BY v.fat DESC`, [dias]);
    // Empresa (CNPJ) = todas as lojas ligadas a ela: separa a lista, o seletor de lojas e a barra de progresso.
    const empresa = String(req.query.empresa || '').trim();
    if (empresa) {
      const ids = new Set(idsDaEmpresa(await lojasComEmpresa(await empresasFin()), empresa).map(String));
      rows = rows.filter((r) => ids.has(String(r.store_id)));
    }
    const tot = { anuncios: rows.length, com_ncm: 0, fat: 0, fat_com_ncm: 0 };
    for (const r of rows) { tot.fat += Number(r.fat); if (r.ncm) { tot.com_ncm++; tot.fat_com_ncm += Number(r.fat); } }
    const b = busca.toLowerCase();
    const lista = rows.filter((r) => (!soSem || !r.ncm) && (!loja || Number(r.store_id) === loja)
      && (!b || String(r.titulo || '').toLowerCase().includes(b) || String(r.item_id).toLowerCase().includes(b) || (r.ncm || '').includes(b.replace(/\D/g, '') || '#')));
    const lojas = [...new Map(rows.map((r) => [r.store_id, { store_id: r.store_id, nickname: r.loja, mkt: r.mkt }])).values()];
    res.json({ dias, totais: { ...tot, fat: r2(tot.fat), fat_com_ncm: r2(tot.fat_com_ncm),
        pct_anuncios: tot.anuncios ? Math.round((tot.com_ncm / tot.anuncios) * 1000) / 10 : 0,
        pct_fat: tot.fat ? Math.round((tot.fat_com_ncm / tot.fat) * 1000) / 10 : 0 },
      filtrados: lista.length, lojas,
      itens: lista.slice(0, 300).map((r) => ({ ...r, fat: r2(r.fat), ncm_fmt: trib.formatarNcm(r.ncm) })) });
  } catch (e) { console.error('[tributario/ncm]', e.message); res.status(500).json({ error: 'Não foi possível listar os anúncios. Tente de novo em instantes.' }); }
});

// PATCH /ncm/:itemId { ncm, aplicar_iguais } — grava o NCM digitado (vazio limpa).
// aplicar_iguais: preenche também os anúncios com o MESMO título que ainda estão SEM NCM
// (nunca sobrescreve um NCM já cadastrado).
router.patch('/ncm/:itemId', async (req, res) => {
  try {
    const ncm = trib.normalizarNcm(req.body && req.body.ncm);
    if (ncm === false) return res.status(400).json({ error: 'NCM precisa ter 8 números — ex.: 3924.10.00.' });
    const { rows: [it] } = await pool.query(
      `UPDATE items SET ncm = $2, ncm_updated_at = now() WHERE ml_id = $1 RETURNING ml_id, title`, [req.params.itemId, ncm]);
    if (!it) return res.status(404).json({ error: 'Anúncio não encontrado no sistema.' });
    let aplicados = 0;
    if (ncm && req.body.aplicar_iguais === true) {
      const r = await pool.query(
        `UPDATE items SET ncm = $2, ncm_updated_at = now()
          WHERE lower(trim(title)) = lower(trim($3)) AND ml_id != $1 AND ncm IS NULL`, [it.ml_id, ncm, it.title]);
      aplicados = r.rowCount;
    }
    res.json({ ok: true, item_id: it.ml_id, ncm, ncm_fmt: trib.formatarNcm(ncm), aplicados });
  } catch (e) { console.error('[tributario/ncm patch]', e.message); res.status(500).json({ error: 'Não foi possível salvar o NCM. Tente de novo.' }); }
});

// ── Simulador CBS 2027 (Simples: tudo no DAS × CBS por fora) — só leitura, estimativa ──
// Por loja (12 meses, sem Amazon/cancelados): receita, custo dos itens com custo cadastrado,
// tarifa do marketplace e frete pago pelo vendedor (1× por envio). Fornecedores do regime normal
// vêm dos XMLs de compra da empresa (ou do grupo, se a empresa não tiver nota).
const numParam = (v, def, min, max) => { const x = parseFloat(String(v ?? '').replace(',', '.')); return Number.isFinite(x) ? Math.min(max, Math.max(min, x)) : def; };
// Janela: sem período → últimos 12 meses; com período → [de, ate] no fuso de SP.
async function custosPorLoja(periodo) {
  const params = periodo ? [periodo.de, periodo.ate] : [];
  const janela = periodo
    ? `o.date_created >= ($1::date)::timestamp AT TIME ZONE 'America/Sao_Paulo' AND o.date_created < ($2::date + 1)::timestamp AT TIME ZONE 'America/Sao_Paulo'`
    : `o.date_created >= now() - interval '12 months'`;
  const base = `FROM orders o LEFT JOIN marketplaces m ON m.id = o.marketplace_id
     WHERE o.status != 'cancelled' AND COALESCE(m.code, 'ML') != 'AMAZON' AND ${janela}`;
  const [a, f] = await Promise.all([
    pool.query(`SELECT o.store_id, SUM(o.total_amount) AS receita,
        SUM(CASE WHEN i.cost > 0 THEN o.total_amount END) AS receita_com_custo,
        SUM(CASE WHEN i.cost > 0 THEN i.cost * COALESCE(o.quantity, 1) END) AS custo,
        SUM(COALESCE(o.tarifa_manual, o.ml_fee, 0)) AS tarifa
      ${base.replace('FROM orders o', 'FROM orders o LEFT JOIN items i ON i.ml_id = o.item_id')} GROUP BY o.store_id`, params),
    pool.query(`SELECT store_id, SUM(frete) AS frete FROM (
        SELECT o.store_id, MAX(COALESCE(o.frete_vendedor_manual, o.shipping_seller_cost, 0)) AS frete
        ${base} AND o.shipping_id IS NOT NULL GROUP BY o.store_id, o.shipping_id) x GROUP BY store_id`, params),
  ]);
  const por = new Map();
  for (const r of a.rows) por.set(r.store_id, { receita: +r.receita || 0, receita_com_custo: +r.receita_com_custo || 0, custo: +r.custo || 0, tarifa: +r.tarifa || 0, frete: 0 });
  for (const r of f.rows) { const x = por.get(r.store_id); if (x) x.frete = +r.frete || 0; }
  return por;
}
// RBT12 de um período: receita dos 12 meses ANTES do início (como o DAS de cada mês é calculado).
async function receita12AntesDe(de) {
  const { rows } = await pool.query(
    `SELECT o.store_id, SUM(o.total_amount) AS receita, MIN(o.date_created) AS desde
       FROM orders o LEFT JOIN marketplaces m ON m.id = o.marketplace_id
      WHERE o.status != 'cancelled' AND COALESCE(m.code, 'ML') != 'AMAZON'
        AND o.date_created >= (($1::date) - interval '12 months')::timestamp AT TIME ZONE 'America/Sao_Paulo'
        AND o.date_created < ($1::date)::timestamp AT TIME ZONE 'America/Sao_Paulo'
      GROUP BY o.store_id`, [de]);
  return new Map(rows.map((r) => [r.store_id, { receita: +r.receita || 0, desde: r.desde }]));
}
router.get('/simulador-cbs', async (req, res) => {
  try {
    const aliquota = numParam(req.query.aliquota, trib.CBS_REFERENCIA, 0, 30);
    const comDespesas = req.query.despesas !== '0';
    let periodo;
    try { periodo = trib.lerPeriodo(req.query); } catch (e) { return res.status(e.status || 400).json({ error: e.message }); }
    const regs = await listarPgdas();
    const mesPedido = trib.mesInteiro(periodo);
    const [resumo, custos, rbtAntes, fornGrupo] = await Promise.all([montarResumo(regs), custosPorLoja(periodo),
      periodo ? receita12AntesDe(periodo.de) : null,
      cached('tributario:fornecedores:todas', 600, () => montarFornecedores('')).catch(() => null)]);
    const grupoNormal = fornGrupo && fornGrupo.fornecedores ? trib.pctFornecedorNormal(fornGrupo.fornecedores) : null;
    // custo médio (custo ÷ receita) do grupo, para a parte das vendas sem custo cadastrado
    let rc = 0, cc = 0; for (const x of custos.values()) { rc += x.receita_com_custo; cc += x.custo; }
    const razaoGrupo = rc > 0 ? cc / rc : null;
    const empresas = [];
    for (const e of resumo.empresas) {
      const t = { receita: 0, receita_com_custo: 0, custo: 0, tarifa: 0, frete: 0 };
      for (const id of e.store_ids) { const x = custos.get(id); if (x) for (const k in t) t[k] += x[k]; }
      if (!t.receita) continue;
      // Faixa: sem período = RBT12 atual (resumo); com período = 12 meses antes do início (projeção se o histórico for curto).
      let rbt12 = e.rbt12, simples = e.simples, projetada = e.projetada, fonte = e.fonte_rbt12, pgdasMes = e.pgdas_periodo;
      const meus = pgdasDe(regs, e.cnpj);
      const oficial = periodo ? trib.rbt12Oficial(meus, periodo.de.slice(0, 7)) : null;
      // Mês inteiro com PGDAS: receita, DAS e PIS/COFINS são os declarados (custos dos pedidos na mesma proporção).
      const extrato = mesPedido ? meus.find((r) => r.periodo === mesPedido && r.receita > 0) : null;
      if (oficial) { rbt12 = oficial.rbt12; projetada = false; fonte = oficial.fonte; pgdasMes = oficial.periodo; simples = trib.faixaSimples(rbt12); }
      else if (periodo) {
        fonte = 'estimado'; pgdasMes = null;
        let rec = 0, desde = null;
        for (const id of e.store_ids) { const x = rbtAntes.get(id); if (!x) continue; rec += x.receita; if (!desde || x.desde < desde) desde = x.desde; }
        const dias = desde ? Math.max(1, Math.round((Date.parse(periodo.de + 'T03:00:00Z') - new Date(desde).getTime()) / 86400000)) : 0;
        // sem histórico antes do período (empresa começando): usa a receita do próprio período anualizada
        rbt12 = dias ? (dias < 335 ? rec * 365 / dias : rec) : t.receita * 365 / periodo.dias;
        projetada = !dias || dias < 335; simples = trib.faixaSimples(rbt12);
      }
      if (simples.acima_teto || !rbt12) continue;
      const razao = t.receita_com_custo > 0 ? t.custo / t.receita_com_custo : razaoGrupo;
      const custo12 = t.custo + (t.receita - t.receita_com_custo) * (razao || 0);
      const receita = extrato ? extrato.receita : periodo ? t.receita : rbt12;
      const fator = receita / t.receita;   // leva os custos dos pedidos à mesma base da receita (anualizada ou declarada)
      let forn = null;
      if (e.empresa_id != null) {
        const fe = await cached(`tributario:fornecedores:${e.empresa}`, 600, () => montarFornecedores(e.empresa)).catch(() => null);
        forn = fe && fe.fornecedores ? trib.pctFornecedorNormal(fe.fornecedores) : null;
      }
      const fonteForn = forn ? 'empresa' : grupoNormal ? 'grupo' : 'nenhuma';
      const pctNormal = (forn || grupoNormal || { pct: 0 }).pct;
      const das = extrato ? extrato.das : receita * simples.efetiva / 100;
      const partilha = extrato && extrato.pis_cofins != null && extrato.das > 0 ? (extrato.pis_cofins / extrato.das) * 100 : null;
      const credSimples = Math.round(simples.efetiva * trib.partilhaPisCofinsDas(simples.faixa)) / 100;
      const sim = trib.simularCbs({ receita, das, faixa: simples.faixa, partilha_pct: partilha, custo: custo12 * fator,
        despesas_credito: comDespesas ? (t.tarifa + t.frete) * fator : 0, aliquota_cbs: aliquota,
        pct_fornecedor_normal: pctNormal, credito_simples_pct: credSimples });
      empresas.push({ empresa: e.empresa, cnpj: e.cnpj, faixa: simples.faixa, efetiva: extrato ? Math.round((das / receita) * 10000) / 100 : simples.efetiva,
        receita: r2(receita), rbt12: r2(rbt12), projetada, fonte_rbt12: fonte, pgdas_periodo: pgdasMes, das_oficial: !!extrato, receita_pedidos: r2(t.receita),
        custo: r2(custo12 * fator), cobertura_custo_pct: Math.round(t.receita_com_custo / t.receita * 1000) / 10,
        custo_estimado: t.receita_com_custo < t.receita, despesas_credito: r2(comDespesas ? (t.tarifa + t.frete) * fator : 0),
        tarifa: r2(t.tarifa * fator), frete: r2(t.frete * fator),
        pct_fornecedor_normal: pctNormal, fonte_fornecedor: fonteForn, credito_simples_pct: credSimples, ...sim });
    }
    res.json({ aliquota_cbs: aliquota, aliquota_referencia: trib.CBS_REFERENCIA, despesas: comDespesas, periodo,
      razao_custo_grupo_pct: razaoGrupo == null ? null : Math.round(razaoGrupo * 1000) / 10, empresas });
  } catch (e) { console.error('[tributario/simulador-cbs]', e.message); res.status(500).json({ error: e.message }); }
});

module.exports = router;
module.exports.empresasFin = empresasFin;
module.exports.lojasComEmpresa = lojasComEmpresa;
