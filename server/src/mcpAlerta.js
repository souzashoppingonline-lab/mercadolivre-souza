// Texto do aviso no Telegram quando o MCP do banco bloqueia um IP (v197.55). Puro (sem Redis/DB) → testável.
// Quem chama: health.checkMcpBloqueios (worker, a cada 1 min). Ver .claude/mcp-postgres.md.
const escTg = (s) => String(s == null ? '' : s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
function mensagemBloqueioMcp(b, regra) {
  const hora = (iso) => new Date(iso).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
  const pais = b.pais ? `${b.pais.bandeira || ''} ${escTg(b.pais.nome)}`.trim() : 'país desconhecido';
  return `🚫 <b>MCP do banco — IP bloqueado</b>\n`
    + `IP <code>${escTg(b.ip)}</code> · ${pais}\n`
    + `${b.tentativas} tentativas com token errado em até ${regra ? regra.janela_min : 15} min\n`
    + `Programa: ${escTg(b.cliente || 'não informado')}${b.via === 'endereco' ? ' · pelo endereço do conector' : ''}\n`
    + `Bloqueado até ${hora(b.ate)} (${regra ? regra.horas : 24} h). Nenhum dado foi acessado.\n`
    + `Se foi você: confira o token. Desbloquear: <code>sudo rm /var/lib/mcp-postgres/bloqueios.json &amp;&amp; sudo systemctl restart mcp-postgres</code>`;
}

module.exports = { mensagemBloqueioMcp };
