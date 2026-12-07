// Peças comuns às ferramentas: execução auditada, resposta MCP e filtros de período/loja/marketplace.
import { z } from 'zod';
import { consultar } from '../db.js';
import { SqlRecusado } from '../sqlGuard.js';

export const TZ = 'America/Sao_Paulo';

// Executa uma ferramenta: mede tempo, registra auditoria e devolve no formato MCP.
// Erro de validação (SqlRecusado) ou do banco vira resposta isError (o cliente vê o motivo), nunca derruba o processo.
export function criarExecutor({ audit }) {
  return async function executar(ferramenta, meta, fn) {
    const t0 = Date.now();
    try {
      const r = await fn();
      const n = Array.isArray(r?.linhas) ? r.linhas.length : (typeof r?.total === 'number' ? r.total : null);   // só número (sales_summary tem total = objeto)
      audit({ ferramenta, ok: true, ms: Date.now() - t0, linhas: n, ...meta });
      return { content: [{ type: 'text', text: JSON.stringify(r, null, 1) }] };
    } catch (e) {
      const erro = e instanceof SqlRecusado ? e.message : `${e.code ? e.code + ' ' : ''}${e.message}`;
      audit({ ferramenta, ok: false, ms: Date.now() - t0, erro, ...meta });
      return { isError: true, content: [{ type: 'text', text: `Erro: ${erro}` }] };
    }
  };
}

// SQL interno (escrito aqui, parametrizado) → mesmas travas de execução do SQL livre (READ ONLY, timeout, limite).
export async function consultaInterna(ctx, sql, params, max) {
  const lim = Math.min(Number(max) || ctx.cfg.limites.maxLinhas, ctx.cfg.limites.maxLinhas);
  return consultar(ctx.pools.leitura, sql, params, { max: lim, timeoutMs: ctx.cfg.limites.timeoutMs });
}

const DATA = /^\d{4}-\d{2}-\d{2}$/;
export const zPeriodo = {
  de: z.string().regex(DATA).optional().describe('Data inicial AAAA-MM-DD (horário de Brasília). Padrão: 30 dias atrás'),
  ate: z.string().regex(DATA).optional().describe('Data final AAAA-MM-DD, inclusiva. Padrão: hoje'),
};
export const zFiltros = {
  store_id: z.string().regex(/^\d+$/).optional().describe('ID da loja/conta (stores.id). Vazio = todas'),
  marketplace: z.enum(['ML', 'SHOPEE', 'AMAZON', 'TIKTOK', 'MAGALU']).optional().describe('Marketplace. Vazio = todos'),
};

// Período em dias de Brasília → [início, fim) em timestamptz. Valida ordem e tamanho (máx. 400 dias).
export function periodo({ de, ate }) {
  const hoje = new Date().toLocaleDateString('sv-SE', { timeZone: TZ });
  const fim = ate || hoje;
  const ini = de || new Date(Date.parse(fim + 'T12:00:00Z') - 29 * 86400000).toISOString().slice(0, 10);
  if (ini > fim) throw new SqlRecusado('"de" depois de "ate"');
  if ((Date.parse(fim) - Date.parse(ini)) / 86400000 > 400) throw new SqlRecusado('período máximo de 400 dias');
  return { ini, fim };
}

// Monta o WHERE padrão de pedidos (alias o). Pedido sem marketplace_id = ML (mesma regra de routes/api.js).
// Retorna { where, params } com $1/$2 = período; filtros extras viram $3, $4…
export function filtroPedidos({ ini, fim }, { store_id, marketplace } = {}) {
  const params = [ini, fim];
  const w = [`o.date_created >= ($1::date)::timestamp AT TIME ZONE '${TZ}'`,
    `o.date_created < (($2::date + 1))::timestamp AT TIME ZONE '${TZ}'`];
  if (store_id) { params.push(store_id); w.push(`o.store_id = $${params.length}::bigint`); }
  if (marketplace) { params.push(marketplace); w.push(`mk.code = $${params.length}`); }
  return { where: w.join(' AND '), params };
}
export const JOIN_MK = `LEFT JOIN marketplaces mk ON mk.id = COALESCE(o.marketplace_id, (SELECT id FROM marketplaces WHERE code = 'ML'))`;
