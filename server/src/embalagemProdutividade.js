// Produtividade da embalagem — habilidade da Central do Assistente (ver .claude/assistente.md, seção "Embalagem").
// Fonte ÚNICA de verdade: packing_videos (cada bipagem gravada na página Embalagem):
//   created_at        = quando a gravação foi salva (FIM da embalagem daquele envio)
//   duration_seconds  = duração da gravação (da bipagem que abre até a que fecha) → INÍCIO = fim − duração
//   order_ids         = pedidos do envio (um pack pode ter vários) · staff_user_name = quem embalou
// Nunca usa a data de criação do pedido (orders.date_created) — isso é hora da venda, não da embalagem.
// Retenção de packing_videos = 30 dias (cleanupPackingVideos), então tendência só cobre 30 dias.
const pool = require('./db/pool');

const PAUSA_MIN = 15;          // intervalo sem embalar > 15 min entre dois envios do mesmo embalador = pausa
const JORNADA_MIN = 480;       // 8 horas
const TZ = 'America/Sao_Paulo';

const hojeSP = () => new Date().toLocaleDateString('en-CA', { timeZone: TZ });
const somaDia = (iso, n) => { const d = new Date(iso + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
const r1 = (v) => (v == null || !isFinite(v) ? null : Math.round(v * 10) / 10);
const r2 = (v) => (v == null || !isFinite(v) ? null : Math.round(v * 100) / 100);

// Regra de datas (pedido do usuário): segunda → sábado; domingo → sábado; terça a sábado → dia anterior.
function diaPadrao(hoje = hojeSP()) {
  const dow = new Date(hoje + 'T12:00:00Z').getUTCDay();   // 0 domingo … 6 sábado
  return somaDia(hoje, dow === 1 ? -2 : -1);
}

// Linhas cruas de um intervalo de dias (datas no fuso de São Paulo). Índice packing_videos(created_at).
async function linhas(de, ate) {
  const { rows } = await pool.query(`
    SELECT to_char(created_at AT TIME ZONE '${TZ}', 'YYYY-MM-DD') AS dia, created_at AS fim, duration_seconds AS dur,
           cardinality(order_ids) AS pedidos, COALESCE(NULLIF(trim(staff_user_name), ''), 'sem nome') AS quem
      FROM packing_videos
     WHERE created_at >= ($1::date)::timestamp AT TIME ZONE '${TZ}' AND created_at < (($2::date) + 1)::timestamp AT TIME ZONE '${TZ}'
     ORDER BY quem, created_at`, [de, ate]);
  return rows.map((r) => ({ dia: r.dia, fim: new Date(r.fim).getTime(), dur: r.dur == null ? null : Number(r.dur), pedidos: Number(r.pedidos) || 0, quem: r.quem }));
}

// Indicadores de um conjunto de envios (um embalador num dia, ou a equipe).
function indicadores(envios) {
  const pedidos = envios.reduce((s, e) => s + e.pedidos, 0);
  const comDur = envios.filter((e) => e.dur != null && e.dur > 0);
  const durTotal = comDur.reduce((s, e) => s + e.dur, 0), pedComDur = comDur.reduce((s, e) => s + e.pedidos, 0);
  const tempoMedioMin = pedComDur ? durTotal / pedComDur / 60 : null;            // SUM/SUM (nunca média das médias)
  return { pedidos, envios: envios.length, sem_duracao: envios.length - comDur.length, tempo_embalando_min: r1(durTotal / 60),
    tempo_medio_min: r2(tempoMedioMin), capacidade_teorica_8h: tempoMedioMin ? Math.floor(JORNADA_MIN / tempoMedioMin) : null };
}

// Jornada de UM embalador num dia: do início do 1º envio ao fim do último, tirando pausas (> 15 min sem embalar).
function jornada(envios) {
  const ord = envios.slice().sort((a, b) => a.fim - b.fim);
  const ini = (e) => e.fim - (e.dur || 0) * 1000;
  const inicio = Math.min(...ord.map(ini)), fim = Math.max(...ord.map((e) => e.fim));
  let pausasMs = 0, pausas = 0;
  for (let i = 1; i < ord.length; i++) {
    const gap = ini(ord[i]) - ord[i - 1].fim;
    if (gap > PAUSA_MIN * 60000) { pausasMs += gap; pausas++; }
  }
  const presencaMin = (fim - inicio) / 60000, ativoMin = Math.max(0, presencaMin - pausasMs / 60000);
  return { inicio: new Date(inicio).toISOString(), fim: new Date(fim).toISOString(), presenca_min: r1(presencaMin), pausas, pausas_min: r1(pausasMs / 60000), ativo_min: r1(ativoMin) };
}

function porEmbalador(envios) {
  const g = new Map();
  envios.forEach((e) => { if (!g.has(e.quem)) g.set(e.quem, []); g.get(e.quem).push(e); });
  return [...g.entries()].map(([quem, es]) => {
    const ind = indicadores(es), j = jornada(es);
    const horas = j.ativo_min / 60;
    // ritmo real observado (pedidos ÷ horas na estação sem as pausas) — só confiável com ≥ 30 min de trabalho
    const porHora = horas >= 0.5 ? ind.pedidos / horas : null;
    return { quem, ...ind, ...j, pedidos_por_hora: r1(porHora), capacidade_operacional_8h: porHora ? Math.floor(porHora * 8) : null,
      ocupacao_pct: j.ativo_min ? Math.round(Math.min(100, (ind.tempo_embalando_min / j.ativo_min) * 100)) : null };
  }).sort((a, b) => b.pedidos - a.pedidos);
}

// Análise completa de um dia + tendência dos últimos 30 dias (o que a retenção permite).
async function analisar(dia = diaPadrao()) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(dia))) throw Object.assign(new Error('data inválida'), { status: 400 });
  const de30 = somaDia(dia, -29);
  const todas = await linhas(de30, dia);
  const doDia = todas.filter((e) => e.dia === dia);
  const equipe = indicadores(doDia), pessoas = porEmbalador(doDia);
  const comRitmo = pessoas.filter((p) => p.pedidos_por_hora != null);
  const horasAtivas = comRitmo.reduce((s, p) => s + p.ativo_min / 60, 0);
  const porHoraPessoa = horasAtivas ? comRitmo.reduce((s, p) => s + p.pedidos, 0) / horasAtivas : null;   // ritmo médio de UMA pessoa
  const capOper = porHoraPessoa ? Math.floor(porHoraPessoa * 8) : null;

  // série diária (equipe): pedidos, tempo médio, pedidos/hora por pessoa
  const dias = [...new Set(todas.map((e) => e.dia))].sort();
  const serie = dias.map((d) => {
    const es = todas.filter((e) => e.dia === d), ind = indicadores(es), ps = porEmbalador(es).filter((p) => p.pedidos_por_hora != null);
    const h = ps.reduce((s, p) => s + p.ativo_min / 60, 0);
    return { dia: d, pedidos: ind.pedidos, embaladores: new Set(es.map((e) => e.quem)).size, tempo_medio_min: ind.tempo_medio_min,
      pedidos_por_hora_pessoa: h ? r1(ps.reduce((s, p) => s + p.pedidos, 0) / h) : null };
  });
  // tendência: média dos 7 dias com movimento mais recentes × os 7 anteriores (até o dia analisado)
  const comDado = serie.filter((s) => s.pedidos_por_hora_pessoa != null);
  const med = (a, k) => (a.length ? a.reduce((s, x) => s + x[k], 0) / a.length : null);
  const rec = comDado.slice(-7), ant = comDado.slice(-14, -7);
  const tendencia = rec.length && ant.length ? {
    dias_recentes: rec.length, dias_anteriores: ant.length,
    pedidos_por_hora_recente: r1(med(rec, 'pedidos_por_hora_pessoa')), pedidos_por_hora_anterior: r1(med(ant, 'pedidos_por_hora_pessoa')),
    tempo_medio_recente: r2(med(rec.filter((x) => x.tempo_medio_min != null), 'tempo_medio_min')), tempo_medio_anterior: r2(med(ant.filter((x) => x.tempo_medio_min != null), 'tempo_medio_min')),
  } : null;
  if (tendencia) {
    const v = ((tendencia.pedidos_por_hora_recente - tendencia.pedidos_por_hora_anterior) / tendencia.pedidos_por_hora_anterior) * 100;
    tendencia.variacao_pct = r1(v); tendencia.direcao = Math.abs(v) <= 5 ? 'estavel' : v > 0 ? 'melhorando' : 'piorando';
  }

  const avisos = [];
  if (!doDia.length) avisos.push(`Nenhuma embalagem registrada em ${dia.split('-').reverse().join('/')}.`);
  if (equipe.sem_duracao) avisos.push(`${equipe.sem_duracao} envio(s) sem duração gravada ficaram fora do tempo médio.`);
  if (pessoas.some((p) => p.quem === 'sem nome')) avisos.push('Há bipagens sem embalador identificado (login não informado na Embalagem).');
  if (doDia.length && !comRitmo.length) avisos.push('Trabalho do dia curto demais (menos de 30 min) para medir ritmo por hora com segurança.');

  return {
    dia, regra_data: 'segunda e domingo analisam o sábado; terça a sábado, o dia anterior', pausa_min: PAUSA_MIN,
    equipe: { ...equipe, embaladores: pessoas.length, pedidos_por_hora_pessoa: r1(porHoraPessoa), capacidade_operacional_8h_pessoa: capOper },
    embaladores: pessoas,
    projecao: [1, 2, 3, 4, 5].map((n) => ({ funcionarios: n, operacional_8h: capOper != null ? capOper * n : null, teorica_8h: equipe.capacidade_teorica_8h != null ? equipe.capacidade_teorica_8h * n : null })),
    serie, tendencia, avisos,
    metodo: 'Início e fim reais de cada embalagem vêm da gravação da página Embalagem (início = fim − duração). Tempo médio = soma das durações ÷ pedidos com duração. '
      + `Horas trabalhadas = do 1º início ao último fim de cada embalador, sem as pausas (intervalos de mais de ${PAUSA_MIN} min sem embalar). `
      + 'Capacidade teórica = 480 min ÷ tempo médio (só tempo de embalar, sem pegar produto, etiqueta, intervalos) — é um teto, não a produtividade real. '
      + 'Capacidade operacional = pedidos por hora observados × 8 — é a estimativa realista.',
  };
}

// Quantas pessoas para N pedidos/dia (pela capacidade operacional observada; teórica só como referência).
function pessoasPara(meta, a) {
  const op = a.equipe.capacidade_operacional_8h_pessoa, te = a.equipe.capacidade_teorica_8h;
  return { meta, pela_operacional: op ? Math.ceil(meta / op) : null, pela_teorica: te ? Math.ceil(meta / te) : null };
}

// ── Fila de hoje × capacidade ──
// Pendentes = lista da Auditoria (o que precisa sair e ainda não foi bipado — listarAuditoria, fonte única).
// Ritmo = pedidos/hora por pessoa de HOJE se já houver ≥ 30 min de trabalho; senão o do dia de referência (diaPadrao).
// Horário de corte = orders.sla_cutoff (prazo de despacho do ML; pode faltar — aí só mostra o horário de término).
const hhmm = (ms) => new Date(ms).toLocaleTimeString('pt-BR', { timeZone: TZ, hour: '2-digit', minute: '2-digit' });
async function fila({ pessoas } = {}) {
  const { listarAuditoria } = require('./routes/embalagem');
  const hoje = hojeSP(), agora = Date.now();
  const [aud, aHoje, aRef] = await Promise.all([listarAuditoria({ only_missing: true }), analisar(hoje), analisar(diaPadrao(hoje))]);
  const pend = aud.items.filter((r) => !r.bipado);
  const usaHoje = aHoje.equipe.pedidos_por_hora_pessoa != null;
  const ritmo = usaHoje ? aHoje.equipe.pedidos_por_hora_pessoa : aRef.equipe.pedidos_por_hora_pessoa;
  // quem está embalando agora: bipou nos últimos 60 min
  const ativos = aHoje.embaladores.filter((p) => agora - new Date(p.fim).getTime() < 60 * 60000).length;
  const n = Math.max(1, Math.min(20, parseInt(pessoas, 10) || ativos || 1));
  // cortes de hoje (ou já vencidos) — agrupados por horário
  const cortes = new Map();
  let vencidos = 0, semCorte = 0;
  for (const r of pend) {
    if (!r.sla_cutoff) { semCorte++; continue; }
    const t = new Date(r.sla_cutoff).getTime();
    if (t < agora) { vencidos++; continue; }
    if (new Date(t).toLocaleDateString('en-CA', { timeZone: TZ }) !== hoje) continue;   // corte de outro dia não entra na conta de hoje
    cortes.set(t, (cortes.get(t) || 0) + 1);
  }
  const ord = [...cortes.entries()].sort((a, b) => a[0] - b[0]);
  // para cada corte: pedidos que precisam sair até ele (acumulado, incluindo os vencidos) × horas até lá
  let acum = vencidos;
  const porCorte = ord.map(([t, q]) => {
    acum += q;
    const horas = (t - agora) / 36e5, cabe = ritmo ? Math.floor(ritmo * n * horas) : null;
    return { horario: hhmm(t), pedidos_ate: acum, horas_ate: r1(horas), cabe_com_n: cabe, da_tempo: cabe == null ? null : cabe >= acum,
      pessoas_necessarias: ritmo && horas > 0 ? Math.ceil(acum / (ritmo * horas)) : null };
  });
  const termino = (k) => (ritmo && pend.length ? hhmm(agora + (pend.length / (ritmo * k)) * 36e5) : null);
  const projecao = [1, 2, 3, 4, 5].map((k) => ({ pessoas: k, termina_as: termino(k), horas: ritmo ? r1(pend.length / (ritmo * k)) : null }));
  const falha = porCorte.find((c) => c.da_tempo === false);
  const avisos = [];
  if (!ritmo) avisos.push('Sem ritmo medido (nenhum dia recente com 30 min ou mais de embalagem) — não dá para estimar o término.');
  if (vencidos) avisos.push(`${vencidos} pedido(s) já passaram do horário de corte e ainda não foram bipados.`);
  if (semCorte) avisos.push(`${semCorte} pedido(s) sem horário de corte registrado — entram só no total.`);
  return {
    agora: hhmm(agora), hoje, pendentes: pend.length, pessoas: n, embalando_agora: ativos,
    ritmo_pessoa_hora: ritmo, ritmo_de: usaHoje ? `hoje (${hoje.split('-').reverse().join('/')})` : `${aRef.dia.split('-').reverse().join('/')} (dia de referência)`,
    termina_as: termino(n), projecao, por_corte: porCorte, vencidos, sem_corte: semCorte,
    alerta: falha ? `Com ${n} pessoa(s) não dá tempo para o corte das ${falha.horario}: precisam sair ${falha.pedidos_ate} pedidos e cabem ~${falha.cabe_com_n}. Precisa de ${falha.pessoas_necessarias} pessoa(s).` : null,
    por_logistica: aud.resumo.por_logistica, avisos,
    metodo: 'Pendentes = lista da Auditoria (precisa sair e não foi bipado). Término = agora + pendentes ÷ (pedidos/hora por pessoa × pessoas). O ritmo já desconta as pausas medidas; pausas novas (almoço) atrasam o término.',
  };
}

module.exports = { analisar, diaPadrao, pessoasPara, fila, PAUSA_MIN, JORNADA_MIN };
