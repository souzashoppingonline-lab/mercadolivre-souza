// Anúncios com problema + erros anotados (v1.4.0, pedido do usuário 08/12/2026: "tabela de feedback de erros de anúncio
// — pedidos, vendas, devolução — para o Claude Code; relatórios completos de devolução, cancelamento e prejuízo").
// Fonte ÚNICA: função SQL relatorio_anuncios(de, ate, loja) do dashboard (migrate-v149) — a mesma conta da tela
// Devoluções → Provas / Recuperação → Anúncios. Erros anotados: tabela anuncio_feedbacks (gravar = db_write_preview/apply).
import { z } from 'zod';
import { consultaInterna, zPeriodo, zFiltros, periodo } from './comum.js';

const ro = { readOnlyHint: true, openWorldHint: false };

export function registrarAnuncios(server, ctx, executar) {
  server.registerTool('anuncios_com_problema', {
    title: 'Anúncios com problema (vendas × cancelamentos × devoluções × prejuízo)',
    description: 'Por anúncio no período: pedidos, vendas, faturamento, cancelados (comprador/mediação/envio/outros) e %, devoluções e %, '
      + 'motivo mais comum, valor devolvido, prejuízo, recuperado, provas abertas, erros anotados (pendentes) e um diagnóstico curto. '
      + 'Ordenado por gravidade (pontos). Use para apontar quais anúncios corrigir e por quê; registre o erro achado em anuncio_feedbacks '
      + '(db_write_preview com origem = \'claude\').',
    inputSchema: { ...zPeriodo, store_id: zFiltros.store_id,
      item_id: z.string().regex(/^[A-Za-z0-9]{5,30}$/).optional().describe('Só este anúncio (MLB…)'),
      todos: z.boolean().optional().describe('true = inclui anúncios sem nenhum sinal de problema'),
      limite: z.number().int().min(1).max(200).optional().describe('Máx. de anúncios (padrão 50)') },
    annotations: ro,
  }, (a) => executar('anuncios_com_problema', { args: a }, async () => {
    const p = periodo({ de: a.de || undefined, ate: a.ate });
    const de = a.de || new Date(Date.parse(p.fim + 'T12:00:00Z') - 89 * 86400000).toISOString().slice(0, 10);   // padrão 90 dias
    const params = [de, p.fim, a.store_id || null];
    const w = [];
    if (!a.todos) w.push('pontos > 0');
    if (a.item_id) { params.push(a.item_id.toUpperCase()); w.push(`item_id = $${params.length}`); }
    const r = await consultaInterna(ctx,
      `SELECT * FROM relatorio_anuncios($1::date, $2::date, $3::bigint) ${w.length ? 'WHERE ' + w.join(' AND ') : ''}
        ORDER BY pontos DESC, devolucoes DESC, cancelados DESC`, params, a.limite || 50);
    return { periodo: { ini: de, fim: p.fim }, regra: 'devolução por returns.date (sem cancel_purchase/cancel_sale); cancelamento por orders.date_created; '
      + 'prejuízo = returns.prejuizo; pontos = devoluções×3 + cancel. comprador + (mediação+envio)×2 + erros pendentes×5', ...r };
  }));

  server.registerTool('anuncio_feedbacks', {
    title: 'Erros anotados nos anúncios',
    description: 'Lista as anotações de erro de anúncio (equipe, devoluções ou Claude): categoria, descrição, status (pendente/em_correcao/'
      + 'corrigido/descartado), correção feita. Para registrar um erro novo use db_write_preview com INSERT em anuncio_feedbacks '
      + '(item_id, categoria, descricao, origem=\'claude\') e só aplique após aprovação do usuário.',
    inputSchema: {
      item_id: z.string().regex(/^[A-Za-z0-9]{5,30}$/).optional().describe('Só este anúncio'),
      abertos: z.boolean().optional().describe('true = só pendente/em_correcao'),
      limite: z.number().int().min(1).max(200).optional(),
    },
    annotations: ro,
  }, (a) => executar('anuncio_feedbacks', { args: a }, async () => {
    const w = [], params = [];
    if (a.item_id) { params.push(a.item_id.toUpperCase()); w.push(`item_id = $${params.length}`); }
    if (a.abertos) w.push(`status IN ('pendente', 'em_correcao')`);
    return consultaInterna(ctx,
      `SELECT id, item_id, sku, titulo, categoria, descricao, origem, order_id, prova_id, status, correcao, criado_por, resolvido_por,
              to_char(created_at AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD HH24:MI') AS criado_em,
              to_char(resolvido_em AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD HH24:MI') AS resolvido_em
         FROM anuncio_feedbacks ${w.length ? 'WHERE ' + w.join(' AND ') : ''}
        ORDER BY (status IN ('pendente','em_correcao')) DESC, created_at DESC`, params, a.limite || 100);
  }));
}
