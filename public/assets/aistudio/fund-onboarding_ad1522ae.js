/* Shared between the Linux application and the Manifest V3 extension. */
(() => {
  function decimal(raw) {
    const value = String(raw ?? '').trim().replace(/[\s\u00a0\u202f]/g, '');
    let normalized = value;
    if (/^[+-]?\d{1,3}(?:\.\d{3})+,\d+$/.test(value)) {
      normalized = value.replaceAll('.', '').replace(',', '.');
    } else if (/^[+-]?\d{1,3}(?:,\d{3})+\.\d+$/.test(value)) {
      normalized = value.replaceAll(',', '');
    } else {
      normalized = value.replace(',', '.');
    }
    if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(normalized)) return null;
    const result = Number(normalized);
    return Number.isFinite(result) ? result : null;
  }

  const isinPattern = /^[A-Z]{2}[A-Z0-9]{9}\d$/;
  function normalizeIsin(value) {
    const isin = String(value ?? '').trim().toUpperCase();
    if (!isinPattern.test(isin)) return null;
    const digits = Array.from(isin, (char) => /[A-Z]/.test(char) ? char.charCodeAt(0) - 55 : char).join('');
    const checksum = [...digits].reverse().reduce((sum, digit, i) => {
      const n = Number(digit) * (i % 2 ? 2 : 1);
      return sum + (n > 9 ? n - 9 : n);
    }, 0);
    return checksum % 10 === 0 ? isin : null;
  }

  const mismatchedTickers = new Set([
    '0P00000RQD.F', '0P0001CLDK.F', '0P0001CLDM.F', '0P00000RQC.F',
    '0P00000RQ7.F', '0P00000RQ8.F', '0P00000RQB.F', '0P00000M7V.F', '0P0001CLDL.F',
  ]);

  function isValidDateStr(date) {
    if (typeof date !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return false;
    const ms = Date.parse(`${date}T00:00:00Z`);
    return Number.isFinite(ms) && new Date(ms).toISOString().slice(0, 10) === date;
  }

  function isHedgedName(name) {
    return /\b(?:hedged|hdg|cubiert[oa])\b/i.test(String(name || ''));
  }

  function quotePatch(fund, data, now = Date.now()) {
    const patch = {};
    const warnings = [];
    const expectedCurrency = fund.purchaseCurrency || 'EUR';
    const isinMatches = !data?.isin || !fund?.isin || data.isin === fund.isin;
    const hedgedMatches = !data?.name || !fund?.name || isHedgedName(data.name) === isHedgedName(fund.name);
    const incomeMatches = !data?.income || (data.income === 'Accumulation' || !fund.income || fund.income === data.income);

    if (!isinMatches) warnings.push(`ISIN distinto (${data.isin} frente a ${fund.isin})`);
    if (!hedgedMatches) warnings.push('Cobertura distinta entre ficha y posición');
    if (data?.income && data.income !== 'Accumulation' && (!fund.income || fund.income === 'Accumulation')) {
      warnings.push('La ficha consultada no corresponde a clase de acumulación');
    }

    const todayStr = new Date(now).toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
    const validDate = isValidDateStr(data?.navDate) && data.navDate <= todayStr;
    if (data?.navDate && !validDate) warnings.push(`Fecha de valoración inválida o futura (${data.navDate})`);
    if (data?.navCurrency && data.navCurrency !== expectedCurrency) {
      warnings.push(`Divisa distinta (${data.navCurrency} frente a ${expectedCurrency})`);
    }

    if (isinMatches && hedgedMatches && incomeMatches && data?.navCurrent > 0 && validDate &&
        data.navDate >= (fund.navDate || '') && data.navCurrency === expectedCurrency) {
      Object.assign(patch, {
        navCurrent: data.navCurrent,
        navDate: data.navDate,
        navCurrency: data.navCurrency,
        quoteSource: data.quoteSource || fund.quoteSource || null,
        quoteFetchedAt: data.fetchedAt || new Date(now).toISOString(),
      });
      if (data.navCurrency === 'EUR' && fund.units > 0 && fund.valuationSource !== 'manual') {
        patch.currentValueEur = Math.round(fund.units * data.navCurrent * 100) / 100;
        patch.valuationPending = false;
      }
    }
    if (isinMatches && hedgedMatches && data?.terPct != null && (fund.terPct == null || ['Morningstar', 'Financial Times'].includes(fund.feeSource))) {
      Object.assign(patch, { terPct: data.terPct, feeSource: data.feeSource, feeUpdatedAt: data.fetchedAt || new Date(now).toISOString() });
    }
    if (isinMatches && hedgedMatches && data?.cagr3yPct != null) Object.assign(patch, { cagr3yPct: data.cagr3yPct, cagrPending: false });
    if (isinMatches && hedgedMatches && data?.return1yPct != null) patch.return1yPct = data.return1yPct;
    if (warnings.length) patch.quoteWarning = warnings.join(' · ');
    else if (Object.keys(patch).length) patch.quoteWarning = null;
    return patch;
  }

  function mount(root, { catalog, brokers, lookupFund, saveFund, close }) {
    root.innerHTML = `
      <style>
        .fund-entry { display:grid; gap:10px; color:#e2e8f0 }
        .fund-entry button, .fund-entry input, .fund-entry select { font:inherit }
        .fund-entry-grid { display:grid; grid-template-columns:repeat(auto-fit,minmax(180px,1fr)); gap:10px }
        .fund-entry label { display:grid; align-content:start; gap:4px; color:#e2e8f0; font-size:12px }
        .fund-entry label > :is(select,input) { box-sizing:border-box; width:100%; color:#fff; background:#0b121b; border:1px solid #537089; border-radius:5px; padding:6px }
        .fund-entry small { color:#b6c5d3; font-size:11px }
        .fund-entry-actions { display:flex; gap:8px; flex-wrap:wrap }
        .fund-entry button { color:#fff; background:#1b3b53; border:1px solid #537089; border-radius:5px; padding:6px 10px; cursor:pointer }
        .fund-entry button[type=submit] { background:#076849 }
        .fund-entry button:disabled { opacity:.65; cursor:wait }
      </style>
      <form class="fund-entry">
        <div class="fund-entry-grid">
          <label>Catálogo <select name="catalog"><option value="">Selecciona un fondo conocido</option></select><small>Rellena el ISIN y el bloque del fondo seleccionado.</small></label>
          <label>ISIN <input name="isin" required maxlength="12" placeholder="IE0032126645" autocomplete="off"><small>Código de la clase del fondo. Lo encontrarás en el extracto del bróker.</small></label>
          <label>Importe invertido <input name="amount" inputmode="decimal" placeholder="1.234,56"><small>Capital total empleado en la divisa de compra.</small></label>
          <label>Precio de compra por participación <input name="price" inputmode="decimal" placeholder="82,4937 o Consultar"><small>Si pones importe + fecha y pulsas Consultar, se rellena automático.</small></label>
          <label>Participaciones <input name="units" inputmode="decimal" placeholder="Ej. 12,3456"><small>Opcional. Con importe + participaciones calcula a qué precio compraste.</small></label>
          <label>Moneda de la compra <select name="currency"><option>EUR</option><option>USD</option><option>GBP</option><option>CHF</option></select><small>Divisa que aparece junto al precio de compra.</small></label>
          <label hidden data-fund-fx>Importe real en euros <input name="amountEur" inputmode="decimal"><small>Euros cargados en tu cuenta según el extracto de la compra.</small></label>
          <label>Bróker <select name="broker"></select><small>Entidad en la que tienes la posición.</small></label>
          <label>Bloque de la cartera <select name="tier"><option value="ALTO">ALTO · Momentum</option><option value="MEDIO">MEDIO · Núcleo regional</option><option value="BAJO">BAJO · Monetario / RF corta</option></select><small>Controla cómo participa el fondo en los pesos de los deslizadores.</small></label>
          <label>Fecha de compra <input name="date" type="date" required><small>Fecha de suscripción que figura en el extracto.</small></label>
          <label>Gastos corrientes anuales (%) <input name="fee" inputmode="decimal" placeholder="Automático si está disponible"><small>El TER u OCF cubre los gastos anuales del fondo. Escribe 0,15 para 0,15 %. La custodia del bróker va aparte.</small></label>
          <label>Nombre del fondo <input name="fundName" maxlength="200"><small>Se rellena por ISIN. Puedes escribirlo si la ficha no está disponible.</small></label>
          <label>Código Morningstar (opcional) <input name="msId" maxlength="10" placeholder="F0GBR04UOL"><small>Identificador alfanumérico de la ficha Morningstar. El ISIN verifica la clase.</small></label>
        </div>
        <div class="fund-entry-actions"><button type="button" name="lookup">Consultar datos</button><button type="submit">Guardar fondo</button><button type="button" name="cancel">Cancelar</button></div>
        <div data-fund-status role="status"></div>
      </form>`;
    const form = root.querySelector('form');
    const field = (key) => form.elements.namedItem(key);
    const feedback = form.querySelector('[data-fund-status]');
    const button = field('lookup');
    const submit = form.querySelector('[type=submit]');
    const byIsin = new Map(catalog.filter((fund) => normalizeIsin(fund.isin)).map((fund) => [fund.isin, fund]));
    for (const fund of byIsin.values()) field('catalog').add(new Option(fund.shortName || fund.name, fund.isin));
    for (const broker of brokers) field('broker').add(new Option(broker, broker));
    const now = new Date();
    field('date').value = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    let resolved = null;
    let lookupKey = '';
    let filledName = '';
    let filledFee = '';
    let filledPrice = '';
    let busy = false;
    const touched = { amount: false, price: false, units: false };
    const fmt = (n, d = 6) => String(Number(n.toFixed(d))).replace('.', ',');
    const setAuto = (key, val, dec = 6) => {
      field(key).value = fmt(val, dec);
      touched[key] = false;
      if (key === 'price') filledPrice = field('price').value;
    };

    function selectFund(isin) {
      field('isin').value = isin;
      const fund = byIsin.get(isin);
      if (fund?.riskTier) field('tier').value = fund.riskTier;
      field('catalog').value = fund ? isin : '';
      invalidate();
    }

    function invalidatePrice() {
      resolved = null;
      lookupKey = '';
      if (filledPrice && field('price').value === filledPrice) {
        field('price').value = '';
        touched.price = false;
        if (!touched.units) field('units').value = '';
      }
      filledPrice = '';
      feedback.textContent = '';
    }

    function invalidate() {
      if (filledName && field('fundName').value === filledName) field('fundName').value = '';
      if (filledFee && field('fee').value === filledFee) field('fee').value = '';
      filledFee = '';
      filledName = '';
      invalidatePrice();
    }

    field('catalog').onchange = () => selectFund(field('catalog').value);
    field('isin').oninput = () => {
      field('catalog').value = normalizeIsin(field('isin').value) || '';
      invalidate();
    };
    field('msId').oninput = invalidate;
    field('date').onchange = invalidatePrice;
    field('date').oninput = invalidatePrice;
    field('amount').oninput = () => {
      touched.amount = Boolean(field('amount').value.trim());
      const amt = decimal(field('amount').value), pr = decimal(field('price').value), un = decimal(field('units').value);
      if (amt > 0) {
        if (touched.units && un > 0 && (!touched.price || !pr)) setAuto('price', amt / un, 6);
        else if (pr > 0 && (!touched.units || !un)) setAuto('units', amt / pr, 6);
      } else {
        if (!touched.units) field('units').value = '';
        if (!touched.price) { field('price').value = ''; filledPrice = ''; }
      }
    };
    field('price').oninput = () => {
      touched.price = Boolean(field('price').value.trim());
      filledPrice = '';
      const amt = decimal(field('amount').value), pr = decimal(field('price').value), un = decimal(field('units').value);
      if (pr > 0) {
        if (amt > 0 && (!touched.units || !un)) setAuto('units', amt / pr, 6);
        else if (un > 0 && (!touched.amount || !amt)) setAuto('amount', un * pr, 2);
      } else {
        if (!touched.units) field('units').value = '';
        if (!touched.amount) field('amount').value = '';
      }
    };
    field('units').oninput = () => {
      touched.units = Boolean(field('units').value.trim());
      const amt = decimal(field('amount').value), pr = decimal(field('price').value), un = decimal(field('units').value);
      if (un > 0) {
        if (amt > 0 && (!touched.price || !pr)) setAuto('price', amt / un, 6);
        else if (pr > 0 && (!touched.amount || !amt)) setAuto('amount', un * pr, 2);
        else if (amt > 0) setAuto('price', amt / un, 6);
      } else {
        if (!touched.price) { field('price').value = ''; filledPrice = ''; }
        if (!touched.amount) field('amount').value = '';
      }
    };
    field('currency').onchange = () => {
      form.querySelector('[data-fund-fx]').style.display = field('currency').value === 'EUR' ? 'none' : '';
      field('amountEur').required = field('currency').value !== 'EUR';
      invalidate();
    };
    const fxLabel = form.querySelector('[data-fund-fx]');
    fxLabel.hidden = false;
    fxLabel.style.display = 'none';
    field('cancel').onclick = close;

    function setBusy(active) {
      busy = active;
      button.disabled = active;
      submit.disabled = active;
      for (const key of ['isin', 'catalog', 'msId', 'currency', 'date']) field(key).disabled = active;
    }

    async function find(isin) {
      const msId = field('msId').value.trim();
      const currency = field('currency').value;
      const purchaseDate = field('date').value;
      const key = `${isin}/${msId}/${currency}/${purchaseDate}`;
      if (lookupKey === key && resolved) return resolved;
      feedback.textContent = 'Consultando fichas y precio histórico por ISIN…';
      const catalogFund = byIsin.get(isin);
      const data = await lookupFund(isin, msId, currency, purchaseDate);
      resolved = { ...data, name: data.name || catalogFund?.name, region: data.region || catalogFund?.region };
      lookupKey = key;
      if (!field('fundName').value && resolved.name) {
        field('fundName').value = resolved.name;
        filledName = field('fundName').value;
      }
      if (!field('fee').value && data.terPct != null) {
        field('fee').value = String(data.terPct).replace('.', ',');
        filledFee = field('fee').value;
      }
      const amt = decimal(field('amount').value), un = decimal(field('units').value);
      if (touched.amount && touched.units && amt > 0 && un > 0) {
        setAuto('price', amt / un, 6);
      } else if (!touched.price && data.historicalNav > 0) {
        setAuto('price', data.historicalNav, 6);
        if (amt > 0 && !touched.units) setAuto('units', amt / data.historicalNav, 6);
        else if (un > 0 && !touched.amount) setAuto('amount', un * data.historicalNav, 2);
      }
      const details = [];
      if (touched.amount && touched.units && amt > 0 && un > 0) {
        details.push(`Precio calculado: ${fmt(amt / un, 4)} ${currency}.`);
      }
      if (data.historicalNav > 0) {
        const calcUnits = amt > 0 ? decimal(field('units').value) || (amt / data.historicalNav) : null;
        details.push(`Compra (${data.historicalDate}, ${data.historicalSource}): ${fmt(data.historicalNav, 4)} ${currency}${calcUnits ? ` · ${fmt(calcUnits, 6)} part.` : ''}.`);
      } else if (purchaseDate && !touched.price) {
        details.push(`Sin precio histórico para ${purchaseDate}; introdúcelo o pon participaciones.`);
      }
      if (data.quoteSource) details.push(`Último precio: ${data.navCurrent} ${data.navCurrency} (${data.navDate}, ${data.quoteSource}).`);
      else details.push('Precio actual pendiente.');
      if (data.feeSource) details.push(`TER ${data.feeSource}: ${data.terPct} %.`);
      else if (!field('fee').value) details.push('TER pendiente.');
      if (data.morningstarMismatch) details.push('Morningstar no verificado para este ISIN.');
      feedback.textContent = details.join(' ');
      return resolved;
    }

    button.onclick = async () => {
      const isin = normalizeIsin(field('isin').value);
      if (!isin) {
        feedback.textContent = 'Introduce un ISIN válido.';
        return;
      }
      setBusy(true);
      try { await find(isin); } catch (err) { feedback.textContent = err.message; }
      finally { setBusy(false); }
    };

    form.onsubmit = async (event) => {
      event.preventDefault();
      if (busy) return;
      const isin = normalizeIsin(field('isin').value);
      const currency = field('currency').value;
      const broker = field('broker').value;
      const riskTier = field('tier').value;
      const purchaseDate = field('date').value;
      if (!isin || !purchaseDate) {
        feedback.textContent = 'Introduce un ISIN válido y la fecha de compra.';
        return;
      }
      setBusy(true);
      try {
        let data = {};
        try { data = await find(isin); } catch (_) { /* Manual entry remains available. */ }
        if (!root.isConnected || !form.isConnected) return;
        let amount = decimal(field('amount').value);
        let purchasePrice = decimal(field('price').value);
        let units = decimal(field('units').value);
        if (!(purchasePrice > 0) && amount > 0 && units > 0) purchasePrice = amount / units;
        if (!(units > 0) && amount > 0 && purchasePrice > 0) units = amount / purchasePrice;
        if (!(amount > 0) && units > 0 && purchasePrice > 0) amount = units * purchasePrice;
        const investedEur = currency === 'EUR' ? amount : decimal(field('amountEur').value);
        if (!(amount > 0 && purchasePrice > 0 && units > 0 && investedEur > 0) || !Number.isFinite(units)) {
          throw new Error('Introduce importe y precio (o participaciones), o usa Consultar con fecha.');
        }
        const feeText = field('fee').value.trim();
        const fee = decimal(feeText);
        if (feeText && (fee == null || fee < 0 || fee > 100)) throw new Error('Introduce un porcentaje de gastos entre 0 y 100.');
        const name = field('fundName').value.trim() || data.name || isin;
        const fxRate = investedEur / amount;
        const todayStr = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
        const navDateValid = isValidDateStr(data.navDate) && data.navDate <= todayStr;
        const pricedInEur = currency === 'EUR' && data.navCurrent > 0 && navDateValid;
        const id = `fund-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
        const nowIso = new Date().toISOString();
        await saveFund({
          id, isin, name, shortName: name.slice(0, 35), region: data.region || byIsin.get(isin)?.region || '',
          gestora: byIsin.get(isin)?.gestora || '',
          broker, riskTier, investedEur, currentValueEur: pricedInEur ? Math.round(units * data.navCurrent * 100) / 100 : investedEur,
          units, purchasePrice, purchaseCurrency: currency, purchaseDate, valuationPending: !pricedInEur,
          valuationSource: pricedInEur ? 'auto' : null,
          purchaseFxEur: fxRate, morningstarId: field('msId').value.trim(),
          navCurrent: navDateValid ? (data.navCurrent ?? null) : null,
          navCurrency: navDateValid ? (data.navCurrency ?? null) : null,
          navDate: navDateValid ? (data.navDate ?? null) : null,
          quoteSource: navDateValid ? (data.quoteSource ?? null) : null,
          quoteFetchedAt: data.fetchedAt ?? nowIso,
          income: data.income ?? null,
          lots: [{ lotId: `${id}-1`, date: purchaseDate, units, buyNav: purchasePrice * fxRate, investedEur }],
          terPct: feeText ? fee : null, feeSource: feeText ? filledFee === feeText ? data.feeSource || 'Manual' : 'Manual' : null,
          feeUpdatedAt: feeText ? (data.fetchedAt ?? nowIso) : null,
          cagr3yPct: data.cagr3yPct ?? 0, return1yPct: data.return1yPct ?? 0,
          cagrPending: data.cagr3yPct == null, marketMetricsPending: true,
          volatilityPct: 0, sharpe3y: 0, maxDrawdownPct: 0, yahooTicker: '',
          targetWeightPct: 10, scoreInicial: 0,
        });
        close();
      } catch (err) {
        feedback.textContent = err.message;
      } finally {
        setBusy(false);
      }
    };
    return { selectFund };
  }

  globalThis.GFFundOnboarding = { decimal, normalizeIsin, mount, mismatchedTickers, quotePatch };
})();
