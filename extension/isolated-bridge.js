(() => {
  const netPos = new Map();
  const netCat = new Map();
  const ISIN_RE = /\b([A-Z]{2}[A-Z0-9]{9}\d)\b/;
  const EUR_RE = /(\d{1,3}(?:\.\d{3})*,\d{2}|\d+,\d{2})\s*€/g;
  const parseEs = (s) => Number(s.replaceAll('.', '').replace(',', '.'));
  window.addEventListener('message', (e) => {
    if (e.source !== window || e.origin !== location.origin || e.data?.source !== 'GF_MAIN_HOOK') return;
    for (const p of e.data.positions || []) if (p?.isin) netPos.set(p.isin, { ...(netPos.get(p.isin) || {}), ...p });
    for (const c of e.data.catalog || []) if (c?.codigoIsin) netCat.set(c.codigoIsin, c);
  });
  const scanDom = () => {
    const map = new Map();
    for (const el of document.querySelectorAll('tr, [role="row"], article, li, [class*="card"], [class*="fund"]')) {
      const txt = (el.innerText || '').trim();
      if (!txt || txt.length > 600) continue;
      const m = txt.match(ISIN_RE);
      if (!m) continue;
      const eur = [...txt.matchAll(EUR_RE)].map((x) => parseEs(x[1])).filter(Number.isFinite);
      if (!eur.length) continue;
      const name = txt.split('\n').map((l) => l.trim()).find((l) => l.length > 5 && !l.includes(m[1]) && !l.includes('€')) || m[1];
      map.set(m[1], { isin: m[1], name, currentValueEur: eur[0], investedEur: eur[1], verified: true });
    }
    return map;
  };
  const showToast = (text, ok) => {
    let el = document.getElementById('gf-bridge-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'gf-bridge-toast';
      Object.assign(el.style, { position: 'fixed', bottom: '16px', right: '16px', zIndex: 2147483647, padding: '10px 14px', borderRadius: '8px', font: '600 12px/1.4 system-ui,sans-serif', boxShadow: '0 8px 24px rgba(0,0,0,.45)' });
      document.body.appendChild(el);
    }
    el.style.background = ok ? '#0c201a' : '#261217';
    el.style.color = ok ? '#a7f3d0' : '#fecdd3';
    el.style.border = `1px solid ${ok ? '#10b981' : '#f43f5e'}`;
    el.textContent = text;
    clearTimeout(el._t);
    el._t = setTimeout(() => el.remove(), 4500);
  };
  chrome.runtime.onMessage.addListener((msg, _s, reply) => {
    if (msg?.type === 'GF_COLLECT') {
      const merged = new Map([...scanDom(), ...netPos]);
      reply({ broker: 'MyInvestor', positions: [...merged.values()], catalog: [...netCat.values()] });
    } else if (msg?.type === 'GF_TOAST') {
      showToast(msg.text, msg.ok);
    }
  });
})();
