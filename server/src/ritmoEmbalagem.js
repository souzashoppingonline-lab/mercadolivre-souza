// Ritmo da embalagem (pedido do usuário, 08/12/2026) — slide "⏱️ Embalagem — ritmo por hora" da Tela Telegram.
// Pacote = 1 vídeo de conferência (packing_videos, criado no 2º bipe). Horas de trabalho = soma dos intervalos entre
// bipes seguidos, ignorando pausas > PAUSA_MIN (almoço/intervalo), + a duração do 1º pacote do dia.
// Antes das HORA_CORTE (11h) a tela mostra a média do último dia com bipagem (ontem, ou sábado na segunda);
// a partir das 11h, a média de hoje. Projeção = média/hora × 8 h. Puro (sem banco) — testado em test/ritmoEmbalagem.test.js.
const PAUSA_MIN = 30;
const HORA_CORTE = 11;
const JORNADA_H = 8;

// SQL por dia (São Paulo): pacotes, pedidos, tempo médio, segundos de trabalho, primeiro/último bipe.
// $1 = início (timestamptz), $2 = fim (timestamptz).
const SQL_DIA = `
  WITH b AS (
    SELECT created_at, duration_seconds, cardinality(order_ids) AS pedidos,
           lag(created_at) OVER (ORDER BY created_at) AS ant
      FROM packing_videos WHERE created_at >= $1 AND created_at < $2)
  SELECT count(*)::int AS pacotes, COALESCE(sum(pedidos), 0)::int AS pedidos,
         round(avg(duration_seconds))::int AS tempo_medio_seg,
         (COALESCE(sum(EXTRACT(EPOCH FROM created_at - ant)) FILTER (WHERE created_at - ant <= interval '${PAUSA_MIN} minutes'), 0)
          + COALESCE(max(duration_seconds) FILTER (WHERE ant IS NULL), 0))::int AS seg_trabalho,
         to_char(min(created_at) AT TIME ZONE 'America/Sao_Paulo', 'HH24:MI') AS primeiro,
         to_char(max(created_at) AT TIME ZONE 'America/Sao_Paulo', 'HH24:MI') AS ultimo
    FROM b`;

// Linha do SQL_DIA → números prontos para a tela. Menos de 15 min de trabalho → sem média (pouco dado).
function resumoDia(r, dia = null) {
  const pacotes = Number(r && r.pacotes) || 0;
  const seg = Number(r && r.seg_trabalho) || 0;
  const horas = seg / 3600;
  const mediaHora = pacotes && seg >= 15 * 60 ? Math.round((pacotes / horas) * 10) / 10 : null;
  return {
    dia, pacotes, pedidos: Number(r && r.pedidos) || 0,
    tempo_medio_seg: r && r.tempo_medio_seg != null ? Number(r.tempo_medio_seg) : null,
    horas_trabalho: Math.round(horas * 100) / 100,
    media_hora: mediaHora,
    projecao_8h: mediaHora != null ? Math.round(mediaHora * JORNADA_H) : null,
    primeiro: (r && r.primeiro) || null, ultimo: (r && r.ultimo) || null,
  };
}
const modoRitmo = (horaSP) => (Number(horaSP) < HORA_CORTE ? 'anterior' : 'hoje');
// "2 min 35 s" / "48 s"
const fmtTempo = (s) => (s == null ? '—' : s < 60 ? `${s} s` : `${Math.floor(s / 60)} min${s % 60 ? ` ${s % 60} s` : ''}`);
// 7.71 h → "7h43"
const fmtHoras = (h) => `${Math.floor(h)}h${String(Math.round((h % 1) * 60)).padStart(2, '0')}`;

module.exports = { PAUSA_MIN, HORA_CORTE, JORNADA_H, SQL_DIA, resumoDia, modoRitmo, fmtTempo, fmtHoras };
