// País do IP de origem (v1.3, pedido do usuário) — 100% LOCAL: base DB-IP Lite (CC BY 4.0, "IP Geolocation by DB-IP")
// que vem no npm (@ip-location-db/dbip-country-mmdb). Nenhum IP é enviado a serviço externo.
// Atualizar a base = subir a versão do pacote no package.json (npm ci no instalar.sh).
import { createRequire } from 'node:module';
import maxmind from 'maxmind';

const require = createRequire(import.meta.url);
const NOMES = new Intl.DisplayNames(['pt-BR'], { type: 'region' });
let leitor = null;

export async function carregarGeo() {
  try {
    const arq = require.resolve('@ip-location-db/dbip-country-mmdb/dbip-country.mmdb');
    leitor = await maxmind.open(arq);
    console.log('[geo] base de países carregada (DB-IP Lite)');
  } catch (e) {
    console.error('[geo] base de países indisponível — segue sem país:', e.message);
  }
}

// IP privado/loopback (a própria VPS, rede interna) não tem país.
const PRIVADO = /^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|::1$|fc|fd|fe80:)/i;
const bandeira = (cc) => String.fromCodePoint(...[...cc.toUpperCase()].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));

export function paisDoIp(ip) {
  const limpo = String(ip || '').replace(/^::ffff:/i, '');
  if (!limpo) return null;
  if (PRIVADO.test(limpo)) return { codigo: null, nome: 'rede local (a própria VPS)', bandeira: '🏠' };
  if (!leitor) return null;
  try {
    const cc = leitor.get(limpo)?.country_code;
    if (!cc || !/^[A-Z]{2}$/.test(cc)) return { codigo: null, nome: 'desconhecido', bandeira: '🏳️' };
    let nome = cc; try { nome = NOMES.of(cc) || cc; } catch (_) { /* código fora da lista */ }
    return { codigo: cc, nome, bandeira: bandeira(cc) };
  } catch (_) { return null; }
}
