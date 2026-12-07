// Bloqueio de IP por token errado (v1.3, aprovado pelo usuário em 07/12/2026):
//   MCP_BLOCK_FAILS (10) tokens recusados dentro de MCP_BLOCK_WINDOW_MIN (15 min) → IP bloqueado por MCP_BLOCK_MIN (24 h).
// Fica gravado em disco (MCP_STATE_DIR/bloqueios.json, systemd StateDirectory) → reiniciar o serviço NÃO desbloqueia.
// O aviso no Telegram é do worker do dashboard (lê /acessos a cada minuto) — o MCP não guarda token do Telegram.
import fs from 'node:fs';
import path from 'node:path';

export function criarBloqueio({ limite = 10, janelaMin = 15, bloqueioMin = 1440, arquivo = null } = {}) {
  const ips = new Map();   // ip → { n, desde, ate|null, cliente, via }
  const agora = () => Date.now();

  function salvar() {
    if (!arquivo) return;
    try {
      const vivos = [...ips.entries()].filter(([, f]) => f.ate && f.ate > agora());
      fs.mkdirSync(path.dirname(arquivo), { recursive: true });
      fs.writeFileSync(arquivo + '.tmp', JSON.stringify(Object.fromEntries(vivos)), { mode: 0o640 });
      fs.renameSync(arquivo + '.tmp', arquivo);
    } catch (e) { console.error('[bloqueio] não consegui gravar', arquivo, '-', e.message); }
  }
  if (arquivo) {
    try {
      const salvo = JSON.parse(fs.readFileSync(arquivo, 'utf8'));
      for (const [ip, f] of Object.entries(salvo)) if (f.ate > agora()) ips.set(ip, f);
      if (ips.size) console.log(`[bloqueio] ${ips.size} IP(s) bloqueado(s) carregado(s) do disco`);
    } catch (_) { /* sem arquivo ainda */ }
  }

  function bloqueado(ip) {
    const f = ips.get(ip);
    if (!f) return false;
    if (f.ate) {
      if (f.ate > agora()) return true;
      ips.delete(ip); salvar(); return false;
    }
    if (agora() - f.desde > janelaMin * 60000) { ips.delete(ip); return false; }
    return false;
  }

  // Conta 1 token recusado; devolve true se ESTA falha bloqueou o IP.
  function falhou(ip, { cliente = null, via = null } = {}) {
    if (bloqueado(ip)) return false;
    let f = ips.get(ip);
    if (!f || agora() - f.desde > janelaMin * 60000) f = { n: 0, desde: agora(), ate: null };
    f.n++; f.cliente = cliente; f.via = via; f.ultima = agora();
    if (f.n >= limite) { f.ate = agora() + bloqueioMin * 60000; ips.set(ip, f); salvar(); return true; }
    ips.set(ip, f); return false;
  }

  const lista = () => [...ips.entries()].filter(([ip]) => bloqueado(ip))
    .map(([ip, f]) => ({ ip, tentativas: f.n, desde: new Date(f.desde).toISOString(), bloqueado_em: new Date(f.ate - bloqueioMin * 60000).toISOString(),
      ate: new Date(f.ate).toISOString(), cliente: f.cliente || null, via: f.via || null }));

  return { bloqueado, falhou, lista, bloqueioMin };
}
