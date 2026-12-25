(() => {
  if (window.__GF_MAIN_HOOK__) return;
  window.__GF_MAIN_HOOK__ = true;
  const ISIN_RE = /^[A-Z]{2}[A-Z0-9]{9}\d$/;
  const num = (v) => {
    if (typeof v === 'number') return Number.isFinite(v) ? v : null;
    if (typeof v !== 'string') return null;
    const s = v.replace(/[\s€\u00a0]/g, '');
    const n = /^\d{1,3}(\.\d{3})+,\d+$/.test(s) ? Number(s.replaceAll('.', '').replace(',', '.')) : Number(s.replace(',', '.'));
    return Number.isFinite(n) ? n : null;
  };
  const pick = (o, keys) => {
    for (const k of keys) {
      const v = num(o?.[k]);
      if (v != null) return v;
    }
    return null;
  };
  const walk = (node, pos, cat, d = 0) => {
    if (!node || typeof node !== 'object' || d > 7) return;
    if (Array.isArray(node)) { node.forEach((x) => walk(x, pos, cat, d + 1)); return; }
    const rawIsin = String(node.isin || node.codigoIsin || node.isinCode || node.instrumentIsin || '').trim().toUpperCase();
    if (ISIN_RE.test(rawIsin)) {
      const val = pick(node, ['valorActual', 'valorMercado', 'marketValue', 'valoracion', 'saldo', 'currentValue', 'importeActual']);
      const inv = pick(node, ['importeInvertido', 'costeAdquisicion', 'inversion', 'invested', 'coste', 'importeCompra']);
      const units = pick(node, ['participaciones', 'titulos', 'unidades', 'shares', 'units', 'numeroParticipaciones']);
      const nav = pick(node, ['valorLiquidativo', 'vl', 'nav', 'ultimoPrecio', 'lastPrice']);
      const minimum = pick(node, ['impMinPrimeraSubs', 'inversionMinima', 'minimoInicial']);
      if (val != null && val >= 0) {
        pos.set(rawIsin, { ...(pos.get(rawIsin) || {}), isin: rawIsin, name: String(node.nombre || node.name || node.descripcion || rawIsin), currentValueEur: val, investedEur: inv ?? undefined, units: units ?? undefined, navCurrent: nav ?? undefined, minimum: minimum ?? undefined, verified: true });
      }
      if (node.codigoIsin && num(node.ter) != null) cat.set(rawIsin, node);
    }
    for (const v of Object.values(node)) if (v && typeof v === 'object') walk(v, pos, cat, d + 1);
  };
  const emit = (json) => {
    const pos = new Map();
    const cat = new Map();
    walk(json, pos, cat);
    if (pos.size || cat.size) {
      window.postMessage({ source: 'GF_MAIN_HOOK', positions: [...pos.values()], catalog: [...cat.values()] }, location.origin);
    }
  };
  const origFetch = window.fetch;
  window.fetch = async function (...args) {
    const res = await origFetch.apply(this, args);
    try {
      if ((res.headers.get('content-type') || '').includes('json')) res.clone().json().then(emit).catch(() => {});
    } catch {}
    return res;
  };
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.send = function (...args) {
    this.addEventListener('load', function () {
      try {
        if (this.responseType === 'json' && this.response) emit(this.response);
        else if ((!this.responseType || this.responseType === 'text') && this.responseText?.trim().startsWith('{') || this.responseText?.trim().startsWith('[')) emit(JSON.parse(this.responseText));
      } catch {}
    });
    return origSend.apply(this, args);
  };
})();
