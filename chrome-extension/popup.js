// Popup Script v1 — configuração da extensão

document.addEventListener('DOMContentLoaded', () => {
  const apiUrlInput = document.getElementById('apiUrl');
  const saveBtn = document.getElementById('saveBtn');
  const clearBtn = document.getElementById('clearBtn');
  const statusDiv = document.getElementById('status');

  console.log('[popup] Popup carregado');

  const extKeyInput = document.getElementById('extKey');
  // Restaurar URL e chave salvas
  chrome.storage.local.get(['apiUrl', 'extKey'], (result) => {
    if (result.apiUrl) {
      apiUrlInput.value = result.apiUrl;
      console.log('[popup] URL restaurada:', result.apiUrl);
    }
    if (result.extKey && extKeyInput) extKeyInput.value = result.extKey;
  });

  // Mostrar o produto ativo (a extensão NUNCA pergunta — lê do servidor).
  const DEFAULT_API = 'https://multimixvendas.duckdns.org';
  function loadAtivo() {
    chrome.storage.local.get(['apiUrl', 'extKey'], (result) => {
      const api = (result.apiUrl && result.apiUrl.trim()) || DEFAULT_API;
      const box = document.getElementById('ativoBox');
      if (!box) return;
      fetch(`${api}/extension/produto-ativo`, { headers: { 'X-Extension-Key': result.extKey || '' } })
        .then((r) => r.json().then((j) => { if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status); return j; }))
        .then(({ produto }) => {
          box.innerHTML = produto
            ? `<b style="color:#1e7e34">${String(produto.produto || '').replace(/</g, '&lt;')}</b><br><span style="color:#888">Os anúncios coletados vão para este produto.</span>`
            : `<span style="color:#c62828">Nenhum produto em análise.</span><br><span style="color:#888">Ative a coleta de um produto no dashboard.</span>`;
        })
        .catch((e) => { box.innerHTML = `<span style="color:#c62828">Não foi possível consultar o servidor.</span><br><span style="color:#888">${String(e.message || '').replace(/</g, '&lt;')}</span>`; });
    });
  }
  loadAtivo();
  document.getElementById('saveBtn')?.addEventListener('click', () => setTimeout(loadAtivo, 300));

  // ── Monitoramento automático (status + controles) ──────────────────────
  const monBox = document.getElementById('monBox');
  const toggleBtn = document.getElementById('toggleMonBtn');
  function fmtWhen(ts) {
    if (!ts) return 'nunca';
    const m = Math.floor((Date.now() - ts) / 60000);
    if (m < 1) return 'agora';
    if (m < 60) return m + ' min atrás';
    const h = Math.floor(m / 60);
    return h < 24 ? h + 'h atrás' : Math.floor(h / 24) + 'd atrás';
  }
  function loadMonStatus() {
    chrome.runtime.sendMessage({ action: 'get_monitor_status' }, (r) => {
      if (chrome.runtime.lastError || !r) { monBox.textContent = 'Indisponível'; return; }
      const enabled = r.monitorEnabled !== false;
      const last = r.monitorLast;
      const linha = last
        ? (last.empty ? 'Nada a coletar no último ciclo.' : `Último ciclo: <b style="color:#4ade80">${last.ok || 0} ok</b>${last.fail ? ` · <b style="color:#fca5a5">${last.fail} falhou</b>` : ''}`)
        : 'Ainda não rodou.';
      monBox.innerHTML = `Estado: <b style="color:${enabled ? '#4ade80' : '#fca5a5'}">${enabled ? 'ATIVO' : 'PAUSADO'}</b><br>${linha}<br><span style="color:#8b929e">${fmtWhen(last?.at)}</span>`;
      toggleBtn.textContent = enabled ? '⏸️ Pausar' : '▶️ Ativar';
    });
  }
  loadMonStatus();
  document.getElementById('syncNowBtn')?.addEventListener('click', () => {
    monBox.innerHTML = 'Sincronizando… <span style="color:#8b929e">(pode levar alguns segundos)</span>';
    chrome.runtime.sendMessage({ action: 'run_monitor_now' }, () => setTimeout(loadMonStatus, 4000));
  });
  document.getElementById('forceSyncBtn')?.addEventListener('click', () => {
    if (!confirm('Recoletar TODOS os concorrentes monitorados agora? Vai abrir várias abas ocultas — deixe o Chrome aberto até terminar.')) return;
    monBox.innerHTML = 'Forçando recoleta de todos… <span style="color:#8b929e">(pode demorar; abas abrindo/fechando)</span>';
    chrome.runtime.sendMessage({ action: 'run_monitor_force' }, () => setTimeout(loadMonStatus, 8000));
  });
  toggleBtn?.addEventListener('click', () => {
    chrome.storage.local.get(['monitorEnabled'], (r) => {
      const next = r.monitorEnabled === false; // se estava pausado, ativa
      chrome.storage.local.set({ monitorEnabled: next }, loadMonStatus);
    });
  });

  // Salvar URL
  saveBtn.addEventListener('click', () => {
    const apiUrl = apiUrlInput.value.trim() || DEFAULT_API;   // vazio = servidor padrão (basta colar a chave)
    apiUrlInput.value = apiUrl;

    // Validar URL básica
    try {
      new URL(apiUrl);
    } catch (e) {
      showStatus('URL inválida', 'error');
      return;
    }

    const extKey = extKeyInput ? extKeyInput.value.trim() : '';
    chrome.storage.local.set({ apiUrl, extKey }, () => {
      console.log('[popup] URL e chave salvas');
      showStatus('✓ Configuração salva!', 'success');
    });
  });

  // Limpar dados
  clearBtn.addEventListener('click', () => {
    chrome.storage.local.remove(['apiUrl', 'extKey'], () => {
      apiUrlInput.value = '';
      if (extKeyInput) extKeyInput.value = '';
      console.log('[popup] Dados limpos');
      showStatus('Dados removidos', 'success');
    });
  });

  // Salvar quando Enter for pressionado
  apiUrlInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') {
      saveBtn.click();
    }
  });

  function showStatus(message, type) {
    statusDiv.textContent = message;
    statusDiv.className = 'status ' + type;
    statusDiv.style.display = 'block';

    setTimeout(() => {
      statusDiv.style.display = 'none';
    }, 3000);
  }
});
