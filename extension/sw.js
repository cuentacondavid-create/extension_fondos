const setBadge = (text, color) => {
  chrome.action.setBadgeText({ text });
  chrome.action.setBadgeBackgroundColor({ color });
  setTimeout(() => chrome.action.setBadgeText({ text: '' }), 6000);
};
chrome.action.onClicked.addListener(async (tab) => {
  if (!tab?.id) return;
  try {
    const data = await chrome.tabs.sendMessage(tab.id, { type: 'GF_COLLECT' });
    const positions = data?.positions || [];
    const catalog = data?.catalog || [];
    if (!positions.length && !catalog.length) {
      setBadge('0', '#d97706');
      chrome.tabs.sendMessage(tab.id, { type: 'GF_TOAST', ok: false, text: 'Sin fondos detectados. Abre tu cartera en MyInvestor y vuelve a pulsar.' }).catch(() => {});
      return;
    }
    const { apiBase = 'http://127.0.0.1:3000', bridgeToken = '' } = await chrome.storage.local.get(['apiBase', 'bridgeToken']);
    const headers = { 'Content-Type': 'application/json', ...(bridgeToken ? { 'X-GF-Bridge-Token': bridgeToken } : {}) };
    if (catalog.length) {
      await fetch(`${apiBase}/api/catalog`, { method: 'POST', headers, body: JSON.stringify(catalog) }).catch(() => {});
    }
    let summary = '';
    if (positions.length) {
      const res = await fetch(`${apiBase}/api/bridge/sync-positions`, { method: 'POST', headers, body: JSON.stringify({ broker: data.broker || 'MyInvestor', positions }) });
      const out = await res.json();
      if (!res.ok) throw new Error(out.error || `HTTP ${res.status}`);
      summary = `Sincronizados: ${out.updated} act., ${out.created} nuevos, ${out.verifiedCount} verificados 7d.`;
    } else {
      summary = `Catálogo importado (${catalog.length} fichas).`;
    }
    setBadge('OK', '#059669');
    chrome.tabs.sendMessage(tab.id, { type: 'GF_TOAST', ok: true, text: `Gestor Fondos · ${summary}` }).catch(() => {});
  } catch (err) {
    setBadge('ERR', '#dc2626');
    chrome.tabs.sendMessage(tab.id, { type: 'GF_TOAST', ok: false, text: `Error puente local: ${err?.message || err}` }).catch(() => {});
  }
});
