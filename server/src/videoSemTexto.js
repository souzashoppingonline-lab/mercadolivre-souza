// "Baixar sem texto" (10/12/2026, pedido do usuário): cópia do vídeo gravado SEM a faixa de texto queimada no topo
// (data/hora, pedido, comprador, produto — js/videoOverlay.js). O original fica intacto (é a prova para o ML); esta
// cópia é gerada pelo ffmpeg do servidor, com a faixa BORRADA (não cortada: o vídeo mantém o tamanho e o que a câmera
// mostrava embaixo da faixa continua visível, só sem leitura). Saída MP4 (H.264), abre em qualquer celular.
//
// Em SEGUNDO PLANO (v2, mesmo dia — "já tem um vídeo sendo preparado"): um vídeo de minutos leva mais que os 60 s do
// nginx, então a rota só dispara/consulta (`?status=1` → { pronto, preparando, posicao, erro }) e a tela baixa quando
// fica pronto. Fila (1 ffmpeg por vez), sem recusar; o mesmo vídeo pedido 2× espera o mesmo trabalho; a cópia fica
// guardada 24 h (baixar de novo é instantâneo).
//
// A altura da faixa é a mesma conta do videoOverlay.js: fonte = max(14, round(largura/46)), espaço = round(fonte*0,5),
// altura = linhas × (fonte + espaço) + espaço. Embalagem = 4 linhas; devolução = 5. Feita como expressão do ffmpeg
// (usa a largura real do vídeo, sem precisar do ffprobe).
const { spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const os = require('os');
const path = require('path');

const F = 'max(14,round(iw/46))';
const alturaFaixa = (linhas) => `${linhas}*(${F}+round(${F}*0.5))+round(${F}*0.5)+6`;

const DIR = path.join(os.tmpdir(), 'video-sem-texto');
const VALIDADE_MS = 24 * 3600 * 1000;
const TIMEOUT_MS = 15 * 60 * 1000;
const estado = new Map();   // chave → { status: 'fila'|'gerando'|'erro', erro, em }
let fila = Promise.resolve(), naFila = 0;

const chaveDe = (entrada, linhas) => crypto.createHash('sha1').update(`${path.resolve(entrada)}|${linhas}`).digest('hex').slice(0, 20);
const saidaDe = (chave) => path.join(DIR, `${chave}.mp4`);

function limparVelhos() {
  fs.readdir(DIR, (err, arqs) => {
    if (err) return;
    for (const a of arqs) {
      const p = path.join(DIR, a);
      fs.stat(p, (e, st) => { if (!e && Date.now() - st.mtimeMs > VALIDADE_MS) fs.rm(p, { force: true }, () => {}); });
    }
  });
}

function rodarFfmpeg(entrada, linhas, saida) {
  return new Promise((resolve, reject) => {
    const tmp = `${saida}.parcial.mp4`;
    const filtro = `[0:v]split[base][topo];[topo]crop=w=iw:h='${alturaFaixa(linhas)}':x=0:y=0,boxblur=luma_radius=28:luma_power=3:chroma_radius=14:chroma_power=2[borrado];`
      + `[base][borrado]overlay=0:0,format=yuv420p,scale=trunc(iw/2)*2:trunc(ih/2)*2[v]`;
    const args = ['-hide_banner', '-loglevel', 'error', '-y', '-i', entrada, '-filter_complex', filtro, '-map', '[v]', '-map', '0:a?',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '27', '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', tmp];
    let erro = '', p, acabou = false;
    const fim = (e) => { if (acabou) return; acabou = true; clearTimeout(tempo); e ? (fs.rm(tmp, { force: true }, () => {}), reject(e)) : fs.rename(tmp, saida, (er) => (er ? reject(er) : resolve())); };
    try { p = spawn('ffmpeg', args); } catch (e) { return reject(e); }
    const tempo = setTimeout(() => { p.kill('SIGKILL'); fim(new Error('demorou demais (mais de 15 min)')); }, TIMEOUT_MS);
    p.stderr.on('data', (d) => { erro = (erro + d).slice(-2000); });
    p.on('error', (e) => fim(e.code === 'ENOENT' ? Object.assign(new Error('ffmpeg não está instalado no servidor (sudo apt install -y ffmpeg)'), { status: 501 }) : e));
    p.on('close', (code) => fim(code === 0 && fs.existsSync(tmp) ? null : new Error(`ffmpeg falhou (${code}): ${erro.trim().split('\n').pop() || 'sem detalhe'}`)));
  });
}

// Garante que a cópia existe ou está a caminho. → { pronto, preparando, posicao, erro, saida }
function preparar(entrada, linhas) {
  fs.mkdirSync(DIR, { recursive: true });
  const chave = chaveDe(entrada, linhas), saida = saidaDe(chave);
  if (fs.existsSync(saida)) return { pronto: true, saida };
  const st = estado.get(chave);
  if (st && st.status === 'erro') { estado.delete(chave); return { erro: st.erro, status: st.httpStatus }; }   // mostra 1×; o próximo clique tenta de novo
  if (st) return { preparando: true, posicao: st.status === 'gerando' ? 0 : st.posicao };
  if (!fs.existsSync(entrada)) return { erro: 'arquivo de vídeo não encontrado no disco', status: 404 };
  naFila++;
  const reg = { status: 'fila', posicao: naFila, em: Date.now() };
  estado.set(chave, reg);
  limparVelhos();
  fila = fila.then(async () => {
    reg.status = 'gerando';
    const t0 = Date.now();
    try {
      await rodarFfmpeg(entrada, linhas, saida);
      estado.delete(chave);
      console.log(`[video-sem-texto] ${path.basename(entrada)} pronto em ${Math.round((Date.now() - t0) / 1000)}s`);
    } catch (e) {
      console.warn('[video-sem-texto]', path.basename(entrada), e.message);
      Object.assign(reg, { status: 'erro', erro: e.message, httpStatus: e.status || 500 });
    } finally { naFila--; }
  });
  return { preparando: true, posicao: reg.posicao };
}

// Rota: `?status=1` só consulta/dispara (JSON); sem ele, baixa se pronto (senão 202 com o estado).
function enviar(req, res, entrada, linhas, nome) {
  const r = preparar(entrada, linhas);
  if (r.erro) return res.status(r.status || 500).json({ error: r.erro });
  if (req.query.status === '1' || !r.pronto) return res.status(r.pronto ? 200 : 202).json({ pronto: !!r.pronto, preparando: !!r.preparando, posicao: r.posicao || 0 });
  res.download(r.saida, `${nome}_sem_texto.mp4`);
}

module.exports = { preparar, enviar, alturaFaixa, rodarFfmpeg };
