// ============================================================================
// APP-UI.JS · ORQUESTADOR FRONTEND LINUX (GTK3 / WEBKIT2GTK)
// ============================================================================
import '/fund-onboarding.js';
import { renderChartsHtml, renderBogleheadsHtml } from '/app-charts.js';
import { renderHelpModalHtml } from '/app-help.js';
import { renderSatellite } from '/app-satellite.js';
import {
  renderSliders,
  renderTable,
  renderProposals,
} from '/app-sections.js';

let SNAP = null;
let BH_FEED = null;
let selectedFundId = null;
let bannerTimeout = null;

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtEur(n) {
  const val = Number(n) || 0;
  return val.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
}

function fmtPct(n) {
  const val = Number(n) || 0;
  return (val >= 0 ? '+' : '') + val.toFixed(1) + '%';
}

function showBanner(msg, isError = false) {
  const el = document.getElementById('status-banner');
  if (!el) return;
  el.textContent = msg;
  el.className = isError ? 'status-banner text-rose' : 'status-banner';
  el.classList.remove('hidden');

  if (bannerTimeout) clearTimeout(bannerTimeout);
  bannerTimeout = setTimeout(() => {
    el.classList.add('hidden');
  }, 6000);
}

async function api(path, method = 'GET', body = null) {
  const opts = {
    method,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  };
  if (body) opts.body = JSON.stringify(body);
  const resp = await fetch(path, opts);
  if (!resp.ok) {
    const errData = await resp.json().catch(() => ({}));
    throw new Error(errData.error || `HTTP ${resp.status}`);
  }
  return resp.json();
}

async function savePatch(patch) {
  try {
    const payload = SNAP?.state?.revision != null ? { expectedRevision: SNAP.state.revision, ...patch } : patch;
    const res = await api('/api/state', 'POST', payload);
    SNAP = res;
    renderAll();
    return res;
  } catch (err) {
    if (err.message.includes('otra ventana') || err.message.includes('Actualiza')) {
      try { SNAP = await api('/api/state'); renderAll(); } catch {}
    }
    showBanner('❌ Error al guardar cambios: ' + err.message, true);
    throw err;
  }
}

// ----------------------------------------------------------------------------
// MODAL: AÑADIR FONDO INDEXADO
// ----------------------------------------------------------------------------
function closeAddFundModal() {
  const box = document.getElementById('sec-add-modal');
  if (box) {
    box.classList.add('hidden');
    box.replaceChildren();
  }
}

function closeHelpModal() {
  const box = document.getElementById('sec-help-modal');
  if (box) {
    box.classList.add('hidden');
    box.replaceChildren();
  }
}

function closeSettlementModal() {
  const box = document.getElementById('sec-settlement-modal');
  if (box) {
    box.classList.add('hidden');
    box.replaceChildren();
  }
}

function openSettlementModal({ proposal = null, replaceOpId = null, existingOp = null } = {}) {
  const box = document.getElementById('sec-settlement-modal');
  if (!box || !SNAP) return;
  const p = proposal || existingOp?.proposal;
  if (!p) return;
  const isCash = p.fromIsin === 'CASH-EUR';
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
  const dec = (v) => globalThis.GFFundOnboarding.decimal(v);
  const defAmt = existingOp?.fromAmountEur ?? p.amountEur ?? '';
  const defToAmt = existingOp?.toAmountEur ?? p.amountEur ?? '';
  const defFromDate = existingOp?.fromDate ?? today;
  const defToDate = existingOp?.toDate ?? today;
  const defToUnits = existingOp?.toUnits ?? '';
  const defFromUnits = existingOp?.movedUnitsFromSrc ?? '';
  const defFees = existingOp?.feesEur ?? 0;

  box.innerHTML = `
    <div class="modal-dialog" role="document">
      <div class="modal-header">
        <strong id="settlement-modal-title" style="color:#fff;">${replaceOpId ? 'Confirmar liquidación real (sustituye la estimación)' : 'Registrar liquidación real del extracto'}</strong>
        <button id="btn-close-settlement-modal" class="btn btn-danger" type="button" aria-label="Cerrar">✕</button>
      </div>
      <form id="settlement-form" class="fund-entry">
        <p class="text-muted" style="font-size:12px;">${esc(p.fromFundName)} → ${esc(p.toFundName)} (${esc(p.toIsin)}). Esta confirmación solo actualiza tus datos locales y ${replaceOpId ? 'sustituye la estimación previa sin duplicarla' : 'conserva los lotes fiscales FIFO'}.</p>
        <div class="fund-entry-grid">
          <label>Fecha efectiva salida <input name="fromEffectiveDate" type="date" required value="${esc(defFromDate)}"><small>Fecha de reembolso o cargo en cuenta.</small></label>
          <label>Fecha efectiva entrada <input name="toEffectiveDate" type="date" required value="${esc(defToDate)}"><small>Fecha valor de suscripción en destino.</small></label>
          <label>Importe salida (€) <input name="fromAmountEur" inputmode="decimal" required value="${esc(String(defAmt).replace('.', ','))}"><small>Importe efectivo aplicado.</small></label>
          ${isCash ? '' : `<label>Participaciones reembolsadas <input name="fromUnits" inputmode="decimal" value="${esc(defFromUnits ? String(defFromUnits).replace('.', ',') : '')}" placeholder="Opcional si pones VL"><small>Necesario para FIFO exacto por lotes.</small></label>
          <label>VL de salida (€) <input name="fromNav" inputmode="decimal" placeholder="Opcional"><small>Valor liquidativo de reembolso.</small></label>`}
          <label>Importe entrada (€) <input name="toAmountEur" inputmode="decimal" required value="${esc(String(defToAmt).replace('.', ','))}"><small>Importe neto abonado en destino.</small></label>
          <label>Participaciones abonadas <input name="toUnits" inputmode="decimal" value="${esc(defToUnits ? String(defToUnits).replace('.', ',') : '')}" placeholder="Opcional si pones VL"><small>Según liquidación de tu entidad.</small></label>
          <label>VL de entrada (€) <input name="toNav" inputmode="decimal" placeholder="Opcional"><small>Valor liquidativo aplicado en destino.</small></label>
          <label>Gastos conocidos (€) <input name="feesEur" inputmode="decimal" value="${esc(String(defFees).replace('.', ','))}"><small>Comisiones o gastos explícitos del extracto.</small></label>
        </div>
        <div class="fund-entry-actions">
          <button type="submit">Guardar liquidación real</button>
          <button type="button" id="btn-cancel-settlement">Cancelar</button>
        </div>
        <div id="settlement-status" class="text-rose" role="status"></div>
      </form>
    </div>`;
  box.classList.remove('hidden');
  box.onclick = (event) => { if (event.target === box) closeSettlementModal(); };
  box.querySelector('#btn-close-settlement-modal').onclick = closeSettlementModal;
  box.querySelector('#btn-cancel-settlement').onclick = closeSettlementModal;

  const form = box.querySelector('#settlement-form');
  const statusEl = box.querySelector('#settlement-status');
  const reqId = `req_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  let busy = false;

  form.onsubmit = async (e) => {
    e.preventDefault();
    if (busy) return;
    const f = (k) => form.elements.namedItem(k)?.value;
    const fromAmountEur = dec(f('fromAmountEur'));
    const toAmountEur = dec(f('toAmountEur'));
    const fromUnits = isCash ? null : dec(f('fromUnits'));
    const fromNav = isCash ? null : dec(f('fromNav'));
    const toUnits = dec(f('toUnits'));
    const toNav = dec(f('toNav'));
    const feesEur = dec(f('feesEur')) ?? 0;
    if (!(fromAmountEur > 0) || !(toAmountEur > 0) || feesEur < 0) {
      statusEl.textContent = 'Revisa los importes y gastos.';
      return;
    }
    busy = true;
    form.querySelector('[type=submit]').disabled = true;
    try {
      const res = await api('/api/confirm-settlement', 'POST', {
        proposal: p,
        replaceOpId,
        clientRequestId: reqId,
        expectedRevision: SNAP.state.revision,
        settlement: {
          fromEffectiveDate: f('fromEffectiveDate'),
          toEffectiveDate: f('toEffectiveDate'),
          fromAmountEur,
          fromUnits,
          fromNav,
          toAmountEur,
          toUnits,
          toNav,
          feesEur,
        },
      });
      SNAP = res;
      closeSettlementModal();
      renderAll();
      showBanner(replaceOpId ? '✅ Estimación sustituida por liquidación real.' : '✅ Liquidación real registrada localmente.');
    } catch (err) {
      statusEl.textContent = err.message;
      busy = false;
      form.querySelector('[type=submit]').disabled = false;
    }
  };
}

function openHelpModal() {
  const box = document.getElementById('sec-help-modal');
  if (!box) return;
  box.innerHTML = renderHelpModalHtml();
  box.classList.remove('hidden');
  box.onclick = (event) => { if (event.target === box) closeHelpModal(); };
  box.querySelector('#btn-close-help-modal').onclick = closeHelpModal;
  box.querySelector('#btn-help-ok').onclick = closeHelpModal;
  box.querySelector('#btn-close-help-modal').focus();
}

function openAddFundModal() {
  const box = document.getElementById('sec-add-modal');
  if (!box) return;
  if (!SNAP) {
    showBanner('⏳ Cargando estado de la cartera, inténtalo de nuevo en un segundo.');
    return;
  }

  box.innerHTML = `
    <div class="modal-dialog" role="document">
      <div class="modal-header">
        <strong id="add-modal-title">Añadir fondo a la cartera</strong>
        <button id="btn-close-add-modal" class="btn btn-danger" type="button" aria-label="Cerrar">✕</button>
      </div>
      <div id="fund-entry"></div>
    </div>`;
  box.classList.remove('hidden');
  box.onclick = (event) => { if (event.target === box) closeAddFundModal(); };
  box.querySelector('#btn-close-add-modal').onclick = closeAddFundModal;
  const entry = box.querySelector('#fund-entry');
  globalThis.GFFundOnboarding.mount(entry, {
    catalog: [...(SNAP.candidates || []), ...SNAP.state.funds],
    brokers: SNAP.brokers,
    lookupFund: (isin, morningstarId, currency, date) =>
      api('/api/fund-lookup?' + new URLSearchParams({ isin, morningstarId, currency, ...(date ? { date } : {}) })),
    saveFund: async (fund) => {
      SNAP = await api('/api/funds', 'POST', { ...fund, expectedRevision: SNAP?.state?.revision });
      renderAll();
      showBanner(`Fondo añadido · ${fund.name} · ${fmtEur(fund.investedEur)} invertidos.`);
    },
    close: closeAddFundModal,
  });
}

function renderModeSection() {
  const sec = document.getElementById('sec-mode');
  if (!sec || !SNAP) return;
  const cfg = SNAP.state.modeConfig || {};
  const isSolo = cfg.mode === 'CARTERA_SOLO';

  const modeButton=(id,mode,color,label,pill,description)=>`
    <button type="button" id="btn-mode-${id}" data-mode="${mode}" class="mode-btn ${cfg.mode===mode?'active-'+color:''}">
      <span class="mode-btn-head"><strong>${label}</strong><span class="mode-pill">${pill}</span></span>
      <span class="text-muted">${description}</span>
    </button>`;
  const input=(key,id,label,min,max,color,unit)=>`
    <div class="${color==='emerald'?'liquid-box':'field-box'}">
      <div class="field-row"><label for="cfg-${id}" class="text-${color}">${label}</label>
        <strong>${unit?esc(cfg[key])+' '+unit:fmtEur(cfg[key])}</strong>
      </div>
      <input id="cfg-${id}" data-setting="${key}" class="num-input" required
        ${unit?`type="number" min="${min}" max="${max}"`:'inputmode="decimal"'} value="${esc(cfg[key])}">
    </div>`;
  sec.innerHTML=`
    <div class="mode-buttons">
      ${modeButton('solo','CARTERA_SOLO','sky','Modo 1 · Cartera sola','Traspasos elegibles','Solo entre fondos con diferimiento confirmado y sin inyectar efectivo.')}
      ${modeButton('liquid','FONDO_MAS_LIQUIDO','emerald','Modo 2 · Fondo + líquido','Efectivo','Primero reparte el efectivo del mes. Después comprueba las bandas.')}
    </div>
    <div class="shared-grid card">
      ${input('targetAltoCount','alto-count','Cupo riesgo alto (RV)',1,10,'sky','fondos')}
      ${input('targetMedioCount','medio-count','Cupo riesgo medio (RF)',0,6,'amber','fondos')}
      <label class="field-box text-purple">Banda de rebalanceo
        <select id="cfg-band-mode" class="sel-input" data-setting="rebalanceBandMode">
          <option value="SWEDROE_5_25">Regla Swedroe 5/25</option>
          <option value="FIXED">Umbral fijo (%)</option>
        </select>
      </label>
      ${isSolo?'':input('liquidCapitalEur','liquid-eur','Líquido disponible (€)',0,null,'emerald','')+
        input('dcaMonths','dca-months','Plazo de aportación (DCA)',1,24,'emerald','meses')}
    </div>`;
  sec.querySelector('#cfg-band-mode').value=cfg.rebalanceBandMode;
  sec.querySelectorAll('[data-mode]').forEach(btn=>btn.onclick=()=>{
    if (btn.dataset.mode!==cfg.mode) savePatch({modeConfig:{mode:btn.dataset.mode}});
  });
  sec.querySelectorAll('[data-setting]').forEach(el=>el.onchange=()=>{
    const key=el.dataset.setting;
    const value=key==='rebalanceBandMode'?el.value:globalThis.GFFundOnboarding.decimal(el.value);
    if (!el.reportValidity() || value==null || value<0) {
      el.value=cfg[key];
      return showBanner('Introduce un valor válido.',true);
    }
    savePatch({modeConfig:{[key]:value}});
  });
}

function renderKpis() {
  const sec = document.getElementById('sec-kpis');
  if (!sec || !SNAP) return;
  const s = SNAP.summary;
  const ps = SNAP.analysis.portfolio_summary || {};
  const risk = ps.risk_metrics;
  const perf = ps.personal_performance || s.personalPerformance;
  const cfg = SNAP.state.modeConfig || {};
  const isLiquid = cfg.mode === 'FONDO_MAS_LIQUIDO';
  const perfLine = perf
    ? `Personal: ${perf.twr_annualized_pct != null ? `TWR ${perf.twr_annualized_pct}%/a` : perf.twr_period_pct != null ? `TWR ${perf.twr_period_pct}%` : 'TWR indet.'} · ${perf.xirr_pct != null ? `TIR ${perf.xirr_pct}%/a` : perf.period_return_pct != null ? `Periodo ${perf.period_return_pct}%` : 'TIR indet.'}`
    : '';

  sec.innerHTML = `
    <div class="kpi-card">
      <div class="kpi-label">Capital Cartera</div>
      <div class="kpi-val text-sky">${fmtEur(s.totalCurrentValueEur)}</div>
      <div class="kpi-sub">Invertido: ${fmtEur(s.totalInvestedEur)} · PnL: <span class="${s.totalPnlEur >= 0 ? 'text-emerald' : 'text-rose'}">${fmtEur(s.totalPnlEur)} (${fmtPct(s.totalPnlPct)})</span>${perfLine ? `<br/>${esc(perfLine)}` : ''}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Rentabilidad & Riesgo</div>
      <div class="kpi-val text-emerald">${s.cagrFundCount ? s.weightedCagr3yPct.toLocaleString("es-ES") + "% / año" : "Pendiente"}</div>
      <div class="kpi-sub">CAGR 3A ponderado (${s.cagrFundCount}/${SNAP.analyzed.length} fondos). ${risk ? `Estimación a pesos actuales (${risk.months}m): Sharpe ${risk.sharpe_ratio ?? "No disp."} · Vol ${risk.volatility_annual_pct}% · Máx. caída ${risk.max_drawdown_pct}%` : esc(ps.risk_unavailable_reason || "Faltan 36 meses comunes para medir riesgo.")}</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">${s.feesIncomplete ? `Costes parciales (${s.knownFeeFundCount}/${s.totalFeeFundCount} con TER)` : 'Costes anuales (TER + custodia)'}</div>
      <div class="kpi-val text-amber">${s.weightedTerPct != null ? s.weightedTerPct + '% / año' : 'Pendiente'}</div>
      <div class="kpi-sub">Drag 10A: <strong class="text-rose">${s.totalCompoundFeeDrag10yEur != null ? '-' + fmtEur(s.totalCompoundFeeDrag10yEur) : 'Pendiente'}</strong> (${s.totalFees1yEur != null ? fmtEur(s.totalFees1yEur) + '/año' : 'Pendiente'})</div>
    </div>
    <div class="kpi-card">
      <div class="kpi-label">Alertas Rebalanceo</div>
      <div class="kpi-val ${s.rebalanceAlertCount > 0 ? 'text-amber' : 'text-emerald'}">${s.rebalanceAlertCount} fuera de banda</div>
      <div class="kpi-sub">Desviación máx.: <strong>${s.maxAbsDriftPct}%</strong> · ${
        s.rebalanceAlertCount > 0
          ? SNAP.proposals.length
            ? `Se corrige en <a href="#sec-proposals" class="kpi-link text-sky">Reequilibrio de la cartera</a> (${SNAP.proposals.length} ${SNAP.proposals.length === 1 ? 'orden lista' : 'órdenes listas'}).`
            : `Se resuelve en <a href="#sec-proposals" class="kpi-link text-amber">Reequilibrio de la cartera</a> (bloqueado: 0 órdenes).`
          : `Alineado con <a href="#sec-proposals" class="kpi-link text-emerald">Reequilibrio de la cartera</a>.`
      }</div>
    </div>
    ${isLiquid ? `
      <div class="kpi-card">
        <div class="kpi-label">Capital Total + Líquido</div>
        <div class="kpi-val text-emerald">${fmtEur(s.totalCapitalWithLiquidEur)}</div>
        <div class="kpi-sub">Líquido disponible: <strong class="text-emerald">${fmtEur(s.liquidCapitalEur)}</strong></div>
      </div>
    ` : `
      <div class="kpi-card">
        <div class="kpi-label">Distribución Real vs Objetivo</div>
        <div class="kpi-val text-purple">${s.actualTierWeights.ALTO}% / ${s.actualTierWeights.MEDIO}% / ${s.actualTierWeights.BAJO}%</div>
        <div class="kpi-sub">Obj: Alto ${s.targetTierWeights.ALTO}% · Medio ${s.targetTierWeights.MEDIO}% · Bajo ${s.targetTierWeights.BAJO}%</div>
      </div>
    `}
  `;
}

function renderBogleheadsSection() {
  const sec = document.getElementById('sec-bogleheads');
  if (!sec || !SNAP) return;
  sec.innerHTML = renderBogleheadsHtml(SNAP.bogleheadsAudit, BH_FEED);

  const btnSync = document.getElementById('btn-sync-bh');
  if (btnSync) {
    btnSync.onclick = async () => {
      showBanner('⏳ Sincronizando bogleheads.es...');
      try {
        BH_FEED = await api('/api/bogleheads?force=1');
        renderBogleheadsSection();
        showBanner('✅ Feed de bogleheads.es sincronizado.');
      } catch (e) {
        showBanner('❌ Error al sincronizar bogleheads.es: ' + e.message, true);
      }
    };
  }

  const btnIps = document.getElementById('btn-dl-ips');
  if (btnIps) {
    btnIps.onclick = () => {
      if (!SNAP.bogleheadsAudit?.ipsMarkdown) {
        showBanner('❌ No hay IPS generado.', true);
        return;
      }
      const blob = new Blob([SNAP.bogleheadsAudit.ipsMarkdown], { type: 'text/markdown;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'IPS_Bogleheads.md';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      showBanner('📜 IPS Bogleheads exportado como IPS_Bogleheads.md.');
    };
  }
}

function renderChartsSection() {
  const sec = document.getElementById('sec-charts');
  if (!sec || !SNAP) return;
  sec.innerHTML = renderChartsHtml(SNAP.analyzed, SNAP.counterfactuals, selectedFundId, SNAP.analysis, SNAP.state.weeklyReview, SNAP.counterfactualStudy);
}

const uiCtx = {
  getSnap: () => SNAP,
  setSnap: (v) => { SNAP = v; },
  getSelectedFundId: () => selectedFundId,
  setSelectedFundId: (v) => { selectedFundId = v; },
  esc,
  fmtEur,
  fmtPct,
  showBanner,
  api,
  savePatch,
  openSettlementModal,
  renderAll,
  renderChartsSection,
};

function renderTodayBanner() {
  const sec = document.getElementById('sec-today');
  if (!sec || !SNAP) return;
  const plan = SNAP.analysis?.rebalancing_plan || {};
  const alerts = SNAP.analysis?.portfolio_alerts || [];
  const proposals = SNAP.proposals || [];
  const tg = SNAP.telegramStatus || {};
  const dataDates = SNAP.analyzed.map((a) => a.position.navDate || a.position.valuationConfirmedAt?.slice(0, 10)).filter(Boolean).sort();
  const latestDate = dataDates.at(-1) || 'Sin fecha';
  const totalAmount = proposals.reduce((s, p) => s + Number(p.amountEur || 0), 0);
  const pendingVal = alerts.some((a) => a.code === 'PENDING_VALUATION');
  const missingTarget = alerts.some((a) => a.code === 'MISSING_TARGET');
  const locked = alerts.some((a) => a.code === 'LOCKED_TAX_FRICTION');

  let cardClass = 'is-calm';
  let headline = 'Qué hacer hoy: No necesitas hacer nada';
  let detail = `La cartera está dentro de banda (${plan.state_label || 'Dentro de banda'}). Datos al ${latestDate}.`;
  let nextStep = 'Siguiente paso: esperar a la próxima revisión semanal o nueva aportación.';
  let fixBtn = '';

  if (proposals.length > 0) {
    cardClass = '';
    headline = `Qué hacer hoy: ${proposals.length} ${proposals.length === 1 ? 'operación propuesta' : 'operaciones propuestas'} · ${fmtEur(totalAmount)}`;
    detail = `${proposals[0].reason} Datos al ${latestDate}.`;
    nextStep = 'Siguiente paso: ejecuta la orden en tu entidad y después regístrala abajo en Reequilibrio.';
    fixBtn = `<button type="button" class="btn btn-primary" data-jump-sec="sec-proposals">Ir a propuestas</button>`;
  } else if (pendingVal) {
    cardClass = 'is-blocked';
    headline = 'Qué hacer hoy: Bloqueado por valoración pendiente o caducada';
    detail = `Algún fondo no tiene VL válido de los últimos 8 días (último dato: ${latestDate}).`;
    nextStep = 'Siguiente paso: pulsa «Actualizar datos» o confirma el valor real en la tabla.';
    fixBtn = `<button type="button" class="btn btn-primary" id="today-fix-sync">Actualizar datos ahora</button>`;
  } else if (missingTarget || plan.pending_candidate || locked || plan.unallocated_eur > 0) {
    cardClass = 'is-blocked';
    headline = `Qué hacer hoy: ${plan.state_label || 'Pendiente de completar'}`;
    detail = plan.pending_candidate
      ? `${fmtEur(plan.pending_candidate.amount_eur)} en espera para ${plan.pending_candidate.name} (${plan.pending_candidate.isin}). Datos al ${latestDate}.`
      : missingTarget
        ? `Falta asignar un bloque de riesgo objetivo (datos al ${latestDate}).`
        : `Hay ${fmtEur(plan.unallocated_eur || 0)} sin asignar o fondos sin confirmar en MyInvestor (datos al ${latestDate}).`;
    nextStep = 'Siguiente paso: corrige el bloqueo desde el acceso directo.';
    const targetPanel = missingTarget ? 'pesos-fondo' : 'confirmar-myinvestor';
    fixBtn = `<button type="button" class="btn btn-primary" data-open-details="${targetPanel}">${missingTarget ? 'Ajustar pesos / bloque' : 'Confirmar fondos MyInvestor'}</button>`;
  } else if ((SNAP.analysis?.satellite?.sellAlertsCount || 0) > 0 || (SNAP.analysis?.satellite?.dividendAlertsCount || 0) > 0) {
    const sat = SNAP.analysis.satellite;
    cardClass = 'is-blocked';
    headline = `Vigilancia de cartera: ${sat.sellAlertsCount} señales de salida · ${sat.dividendAlertsCount} alertas de dividendo`;
    detail = 'Al menos una posición en cartera ha roto su SMA200/tendencia o muestra recorte/retraso de dividendo.';
    nextStep = 'Siguiente paso: revisa el diagnóstico y plan de traspaso/venta en el Radar Núcleo–Satélite.';
    fixBtn = `<button type="button" class="btn btn-primary" data-jump-sec="sec-satellite">Ir a vigilancia satélite</button>`;
  } else if (SNAP.analysis?.satellite?.acquisitionCandidates?.length > 0) {
    const top = SNAP.analysis.satellite.acquisitionCandidates[0];
    detail += ` Radar satélite: ${top.name} (${top.actionType}) como candidato #1.`;
  }

  const tgClass = tg.status === 'SENT' ? 'text-emerald' : tg.status === 'FAILED' ? 'text-rose' : 'text-amber';
  sec.innerHTML = `
    <div class="today-card ${cardClass}">
      <div>
        <strong style="color:#fff;font-size:13.5px;">${esc(headline)}</strong>
        <div class="text-muted" style="font-size:11.5px;margin-top:2px;">${esc(detail)} <strong>${esc(nextStep)}</strong></div>
      </div>
      <div class="today-actions">
        <span class="tg-pill ${tgClass}" title="${esc(tg.lastDetail || '')}">Telegram: ${esc(tg.label || 'Pendiente')}</span>
        ${fixBtn}
      </div>
    </div>`;

  sec.querySelector('#today-fix-sync')?.addEventListener('click', () => document.getElementById('btn-sync-yahoo')?.click());
  sec.querySelector('[data-jump-sec]')?.addEventListener('click', (e) => {
    const targetId = e.currentTarget.dataset.jumpSec || 'sec-proposals';
    document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  sec.querySelector('[data-open-details]')?.addEventListener('click', (e) => {
    const id = e.currentTarget.dataset.openDetails;
    const det = document.querySelector(`[data-details-id="${id}"]`);
    if (det) {
      det.open = true;
      det.scrollIntoView({ behavior: 'smooth', block: 'center' });
    } else {
      document.getElementById('sec-proposals')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });
}

function renderAll() {
  if (!SNAP) return;
  const active = document.activeElement;
  const focusId = active?.id || '';
  const selStart = active && 'selectionStart' in active ? active.selectionStart : null;
  const selEnd = active && 'selectionEnd' in active ? active.selectionEnd : null;
  const sx = window.scrollX;
  const sy = window.scrollY;
  const tableWrap = document.querySelector('#sec-table .table-wrap');
  const tableScrollLeft = tableWrap ? tableWrap.scrollLeft : 0;
  const openDetails = [...document.querySelectorAll('details[open][data-details-id]')].map((d) => d.dataset.detailsId);

  renderTodayBanner();
  renderModeSection();
  renderKpis();
  renderSliders(uiCtx);
  renderTable(uiCtx);
  renderProposals(uiCtx);
  renderSatellite(uiCtx);
  renderBogleheadsSection();
  renderChartsSection();

  for (const key of openDetails) {
    const det = document.querySelector(`details[data-details-id="${key}"]`);
    if (det) det.open = true;
  }
  const newTableWrap = document.querySelector('#sec-table .table-wrap');
  if (newTableWrap) newTableWrap.scrollLeft = tableScrollLeft;
  window.scrollTo(sx, sy);
  if (focusId) {
    const nextEl = document.getElementById(focusId);
    if (nextEl) {
      nextEl.focus({ preventScroll: true });
      if (selStart != null && 'setSelectionRange' in nextEl) {
        try { nextEl.setSelectionRange(selStart, selEnd ?? selStart); } catch {}
      }
    }
  }
}

// ----------------------------------------------------------------------------
// INICIALIZACIÓN DE LA APLICACIÓN
// ----------------------------------------------------------------------------
async function init() {
  const btnAdd = document.getElementById('btn-add-fund');
  if (btnAdd) btnAdd.onclick = openAddFundModal;

  const btnHelp = document.getElementById('btn-help');
  if (btnHelp) btnHelp.onclick = openHelpModal;

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeAddFundModal();
      closeHelpModal();
      closeSettlementModal();
    }
  });

  const btnSyncYahoo = document.getElementById('btn-sync-yahoo');
  if (btnSyncYahoo) {
    btnSyncYahoo.onclick = async () => {
      showBanner('Consultando series y fichas de fondos…');
      try {
        const res = await api('/api/sync-yahoo', 'POST');
        SNAP = res;
        renderAll();
        const issues = res.errors.length ? ` · ${res.errors.length} pendientes. ${res.errors.join(' · ')}` : '';
        showBanner(`${res.syncedCount} fondos actualizados${issues}`, res.errors.length > 0);
      } catch (err) {
        showBanner('❌ Error al sincronizar con Yahoo Finance: ' + err.message, true);
      }
    };
  }

  document.getElementById('btn-preview').onclick=()=>document.getElementById('plan-settings')?.scrollIntoView({block:'center'});
  const btnTelegram = document.getElementById('btn-send-telegram');
  if (btnTelegram) {
    btnTelegram.onclick = async () => {
      showBanner('⏳ Enviando resumen a Telegram...');
      try {
        const res = await api('/api/telegram/send', 'POST', {});
        showBanner(res.detail || 'Resumen enviado a Telegram.', !res.ok);
      } catch (err) {
        showBanner('❌ Error al enviar a Telegram: ' + err.message, true);
      }
    };
  }

  try {
    SNAP = await api('/api/state');
    renderAll();
    api('/api/bogleheads')
      .then((f) => {
        BH_FEED = f;
        renderBogleheadsSection();
      })
      .catch(() => {});
  } catch (err) {
    showBanner('❌ Error al conectar con el servidor local: ' + err.message, true);
  }
}

init();
