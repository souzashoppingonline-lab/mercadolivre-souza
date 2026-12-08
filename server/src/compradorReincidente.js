// Comprador reincidente em devolução — regra ÚNICA usada pela Embalagem (badge + voz no bipe) e pelo aviso de
// venda no Telegram (pedido do usuário, 08/12/2026: "deve ser falado para o embalador, não deixar passar").
// Regra: 2+ devoluções do mesmo buyer_nickname (returns) nos últimos 90 dias. ML apenas (Shopee não traz comprador).
// Ver .claude/business-rules.md e .claude/embalagem.md.
const JANELA_DIAS = 90;
const MIN_DEVOLUCOES = 2;

async function contar(pool, nickname) {
  if (!nickname) return null;
  const { rows } = await pool.query(
    `SELECT COUNT(*)::int AS n FROM returns WHERE buyer_nickname = $1 AND date >= now() - make_interval(days => $2::int)`,
    [nickname, JANELA_DIAS]);
  const n = Number(rows[0] && rows[0].n) || 0;
  return n >= MIN_DEVOLUCOES ? { devolucoes: n, dias: JANELA_DIAS } : null;
}

// Linha da mensagem de venda (HTML do Telegram)
const linhaTelegram = (r) => (r ? `🚨 <b>Comprador reincidente: ${r.devolucoes} devoluções em ${r.dias} dias</b> — embalar e filmar com cuidado redobrado (produto, embalagem fechada e etiqueta)` : '');

module.exports = { JANELA_DIAS, MIN_DEVOLUCOES, contar, linhaTelegram };
