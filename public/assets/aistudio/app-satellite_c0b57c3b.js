// ============================================================================
// APP-SATELLITE.JS · PANEL NÚCLEO-SATÉLITE, CANDIDATOS E INTERVALO DE COMPRA
// Y VIGILANCIA ACTIVA DE CARTERA (SALIDA POR VALOR / CORTE DE DIVIDENDOS)
// ============================================================================

function pillClassForStatus(status) {
  if (status === 'VENDER_O_TRASPASAR' || status === 'ALERTA_DIVIDENDO') return 'sat-pill is-rose';
  if (status === 'VIGILAR' || status === 'PENDIENTE' || status === 'SIN_DATOS_SERIE') return 'sat-pill is-amber';
  return 'sat-pill is-emerald';
}

function fmtSigned(n, suffix = '%') {
  if (n == null || !Number.isFinite(Number(n))) return 'Pendiente';
  const v = Number(n);
  return `${v >= 0 ? '+' : ''}${v.toLocaleString('es-ES', { maximumFractionDigits: 2 })}${suffix}`;
}

export function renderSatellite(ctx) {
  const sec = document.getElementById('sec-satellite');
  const SNAP = ctx.getSnap();
  const sat = SNAP?.analysis?.satellite;
  if (!sec || !sat) return;

  const { esc, fmtEur } = ctx;
  const cfg = sat.config || {};
  const alloc = sat.allocation || {};
  const candidates = sat.acquisitionCandidates || [];
  const vetoed = sat.vetoedCandidates || [];
  const surveillance = sat.surveillance || [];
  const universe = sat.universeSummary || [];

  const updatedLabel = sat.lastUpdatedAt
    ? new Date(sat.lastUpdatedAt).toLocaleString('es-ES', { timeZone: 'Europe/Madrid' })
    : 'Sin sincronizar aún';

  sec.innerHTML = `
    <div class="sat-head">
      <div>
        <strong style="color:#fff;font-size:14px;">🛰️ Radar Núcleo–Satélite, Candidatos e Intervalo de Compra y Vigilancia</strong>
        <div class="text-muted" style="font-size:11.5px;margin-top:3px;">
          Núcleo real: <strong class="text-sky">${esc(alloc.coreCurrentPct)}%</strong> (obj. ${esc(alloc.coreTargetPct)}% · ${fmtEur(alloc.coreCurrentEur)}) ·
          Satélite real: <strong class="text-purple">${esc(alloc.satelliteCurrentPct)}%</strong> (obj. ${esc(alloc.satelliteTargetPct)}% · ${fmtEur(alloc.satelliteCurrentEur)}) ·
          Presupuesto satélite disponible: <strong class="text-emerald">${fmtEur(alloc.satelliteAvailableBudgetEur)}</strong> ·
          Último radar: <span>${esc(updatedLabel)}</span>
        </div>
      </div>
      <div class="sat-actions">
        <span class="${sat.sellAlertsCount > 0 ? 'sat-pill is-rose' : 'sat-pill is-emerald'}">Salida valor: ${esc(sat.sellAlertsCount)}</span>
        <span class="${sat.dividendAlertsCount > 0 ? 'sat-pill is-rose' : 'sat-pill is-emerald'}">Alertas dividendo: ${esc(sat.dividendAlertsCount)}</span>
        <button id="btn-sync-satellite" type="button" class="btn btn-primary">Actualizar radar y series</button>
      </div>
    </div>

    <div class="rebalance-status-box ${sat.sellAlertsCount > 0 || sat.dividendAlertsCount > 0 ? '' : 'is-ok'}">
      <strong>Capa fiscal España (art. 94 LIRPF) + 4 Estrategias:</strong>
      prioriza <strong>fondos UCITS traspasables</strong> frente a ETFs equivalentes; los candidatos requieren superar <strong>SMA200</strong> y <strong>Momentum Mᵢ &gt; 0</strong>, o bien <strong>Z-Score &lt; -1,0</strong> sin trampa de valor o impulso <strong>Capex/Flujos</strong>, siempre sin veto por saturación (máx. 1/3 banderas).
    </div>

    <h3 class="sat-subhead">1. Candidatos de adquisición e intervalo de compra recomendado (${candidates.length})</h3>
    ${candidates.length ? `
      <div class="proposals-grid">
        ${candidates.map((c) => `
          <div class="prop-card ${c.taxDeferred ? 'urgency-ALTA' : ''}">
            <div>
              <div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;margin-bottom:6px;">
                <div>
                  <strong style="color:#fff;font-size:13px;">#${esc(c.rank)} · ${esc(c.name)}</strong>
                  <div class="text-muted" style="font-size:11px;">${esc(c.isin)} · ${esc(c.themeLabel)}${c.secondOrderOf ? ` · 2.º orden (${esc(c.secondOrderOf)})` : ''}</div>
                </div>
                <span class="${c.taxDeferred ? 'sat-pill is-emerald' : 'sat-pill is-amber'}">${esc(c.actionType)}</span>
              </div>

              <div class="prop-metrics">
                <div><div class="text-muted">Momentum Mᵢ</div><strong>${esc(fmtSigned(c.trend?.momentumPct))}</strong></div>
                <div><div class="text-muted">vs SMA200</div><strong class="${c.trend?.passesSma200 ? 'text-emerald' : 'text-rose'}">${esc(fmtSigned(c.trend?.distSma200Pct))}</strong></div>
                <div><div class="text-muted">Z-Score / Capex</div><strong>${c.contrarian?.zScore != null ? esc(c.contrarian.zScore) : 'Pend.'} / ${c.capexFlows?.capexYoYPct != null ? esc(fmtSigned(c.capexFlows.capexYoYPct)) : 'Pend.'}</strong></div>
              </div>

              <div class="sat-interval-box">
                <div style="font-size:11px;font-weight:700;color:var(--sky);margin-bottom:2px;">
                  Intervalo y cadencia de compra (${fmtEur(c.suggestedEur)} orientativo)
                </div>
                <div style="font-size:11.5px;color:#f8fafc;">${esc(c.purchaseInterval?.cadence)}</div>
                <div class="text-muted" style="font-size:11px;margin-top:3px;">
                  Fraccionamiento: <strong>${esc(c.purchaseInterval?.tranches)}</strong> · Vigencia: ${esc(c.purchaseInterval?.validUntil)}
                </div>
              </div>
            </div>

            <div class="text-muted" style="font-size:11px;line-height:1.45;">
              <div><strong>Señales:</strong> ${esc((c.strategiesTriggered || []).join(' · '))}</div>
              <div><strong>Fiscalidad:</strong> ${esc(c.fiscalNote)}</div>
              <div><strong>Fuente:</strong> ${esc(c.sourceInfo)}${c.trend?.latestDate ? ` (${esc(c.trend.latestDate)})` : ''}</div>
            </div>
          </div>
        `).join('')}
      </div>
    ` : `
      <div class="rebalance-status-box">
        No hay candidatos calificados todavía o ninguno supera las condiciones de entrada. Pulsa <strong>«Actualizar radar y series»</strong> para descargar históricos diarios de Yahoo/FT, GDELT y SEC EDGAR (o importa múltiplos en el desplegable inferior).
      </div>
    `}

    ${vetoed.length ? `
      <div class="sat-veto-box">
        <strong>🚫 Vehículos vetados por saturación (${vetoed.length}):</strong>
        <ul>
          ${vetoed.map((v) => `<li><strong>${esc(v.name)} (${esc(v.isin)}):</strong> ${esc(v.reason)}</li>`).join('')}
        </ul>
      </div>
    ` : ''}

    <h3 class="sat-subhead">2. Vigilancia activa en cartera: venta / traspaso y riesgo de dividendos (${surveillance.length} posiciones)</h3>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Instrumento</th>
            <th>Tendencia &amp; Valor</th>
            <th>Dividendos (TTMs)</th>
            <th>Estado y Plan de Salida</th>
          </tr>
        </thead>
        <tbody>
          ${surveillance.map((row) => `
            <tr>
              <td>
                <strong style="color:#fff;">${esc(row.name)}</strong>
                <div class="text-muted" style="font-size:11px;">${esc(row.isin)} · ${esc(row.vehicle)} · ${esc(row.block)} · ${fmtEur(row.currentValueEur)}</div>
              </td>
              <td>
                <div>${row.trend?.available
                  ? `P: <strong>${esc(row.trend.latestPrice)}</strong> · SMA200: <strong>${esc(row.trend.sma200)}</strong> (<span class="${row.trend.passesSma200 ? 'text-emerald' : 'text-rose'}">${esc(fmtSigned(row.trend.distSma200Pct))}</span>)`
                  : '<span class="text-muted">Serie diaria &lt; 200 ses.</span>'}</div>
                <div class="text-muted" style="font-size:11px;">
                  Mᵢ: ${esc(fmtSigned(row.trend?.momentumPct))} · 3m: ${esc(fmtSigned(row.trend?.r3mPct))} · Z: ${row.contrarian?.zScore != null ? esc(row.contrarian.zScore) : 'Pend.'}
                </div>
              </td>
              <td>
                <div><span class="${pillClassForStatus(row.dividend?.status)}">${esc(row.dividend?.policy)} · ${esc(row.dividend?.status)}</span></div>
                <div class="text-muted" style="font-size:11px;margin-top:3px;">${esc(row.dividend?.summary)}</div>
              </td>
              <td>
                <div style="margin-bottom:4px;"><span class="${pillClassForStatus(row.status)}">${esc(row.status)}</span></div>
                <div style="font-size:11.5px;"><strong>${esc(row.exitAction)}</strong></div>
                ${row.reasons?.length ? `<div class="text-rose" style="font-size:11px;margin-top:2px;">${esc(row.reasons.join(' · '))}</div>` : ''}
                ${!row.taxDeferredExit && row.status === 'VENDER_O_TRASPASAR'
                  ? `<div class="text-muted" style="font-size:10.5px;">Coste salida est.: IRPF ${fmtEur(row.estimatedTaxEur)} + spread ${fmtEur(row.estimatedSpreadEur)}</div>`
                  : ''}
              </td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>

    <details data-details-id="sat-config" style="margin-top:12px;">
      <summary>⚙️ Parámetros Núcleo–Satélite y Vigilancia (${esc(cfg.coreTargetPct)}% Núcleo / ${esc(cfg.satelliteTargetPct)}% Satélite)</summary>
      <div class="shared-grid" style="margin-top:8px;">
        <label class="field-box">% Núcleo objetivo (50–95)
          <input id="sat-core-pct" class="num-input" type="number" min="50" max="95" value="${esc(cfg.coreTargetPct)}">
        </label>
        <label class="field-box">Top-K candidatos satélite (1–5)
          <input id="sat-topk" class="num-input" type="number" min="1" max="5" value="${esc(cfg.topK)}">
        </label>
        <label class="field-box">Vigencia orden límite (días)
          <input id="sat-days" class="num-input" type="number" min="3" max="60" value="${esc(cfg.buyIntervalDays)}">
        </label>
        <label class="field-box">Alerta caída dividendo (%)
          <input id="sat-div-drop" class="num-input" type="number" min="1" max="80" value="${esc(cfg.dividendDropThresholdPct)}">
        </label>
        <label class="field-box">Spread ETF est. (%)
          <input id="sat-spread" class="num-input" type="number" min="0" max="5" step="0.05" value="${esc(cfg.estimatedSpreadPct)}">
        </label>
        <label class="field-box">Cálculo Momentum
          <select id="sat-excl-1m" class="sel-input">
            <option value="0" ${!cfg.excludeLastMonthInMomentum ? 'selected' : ''}>Media (3m + 6m + 12m)/3</option>
            <option value="1" ${cfg.excludeLastMonthInMomentum ? 'selected' : ''}>Clásico 12m-1m</option>
          </select>
        </label>
      </div>
      <div style="margin-top:10px;">
        <button id="btn-save-sat-cfg" type="button" class="btn btn-secondary">Guardar parámetros satélite</button>
      </div>
    </details>

    <details data-details-id="sat-universe" style="margin-top:6px;">
      <summary>🌐 Radar completo del universo monitorizado (${universe.length} vehículos) e importación JSON de múltiplos</summary>
      <div class="table-wrap" style="margin-top:8px;">
        <table>
          <thead>
            <tr>
              <th>Vehículo</th>
              <th>Bloque / Temática</th>
              <th>Precio / SMA200</th>
              <th>Mᵢ</th>
              <th>Z / Capex / Saturación</th>
              <th>Fuente</th>
            </tr>
          </thead>
          <tbody>
            ${universe.map((u) => `
              <tr>
                <td><strong>${esc(u.name)}</strong><div class="text-muted" style="font-size:10.5px;">${esc(u.isin)} · ${esc(u.vehicle)}</div></td>
                <td>${esc(u.block)} · ${esc(u.themeLabel)}</td>
                <td>${u.latestPrice != null ? `${esc(u.latestPrice)} / ${esc(u.sma200 ?? '—')}` : 'Pendiente'}</td>
                <td>${esc(fmtSigned(u.momentumPct))}</td>
                <td>Z: ${u.zScore ?? 'Pend.'} · Capex: ${fmtSigned(u.capexYoYPct)} · ${u.vetoed ? '<span class="text-rose">VETADO</span>' : 'OK'}</td>
                <td class="text-muted" style="font-size:11px;">${esc(u.sourceInfo)}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
      <div style="margin-top:12px;">
        <label style="display:block;font-weight:700;margin-bottom:4px;" for="sat-json-input">
          Importar métricas fundamentales o flujos opcionales (JSON por ISIN: CAPE/PE/PB, Capex, Shares, Lanzamientos, EPS fwd):
        </label>
        <textarea id="sat-json-input" class="sat-textarea" rows="3" placeholder='{"IE00BM67HT60":{"valuation":{"metric":"PE","current":24,"histMean":29,"histStd":3,"epsRevisionsPct":4},"capexYoYPct":22,"sharesHistory":[{"shares":1000,"nav":95},{"shares":1100,"nav":98}]}}'></textarea>
        <div style="margin-top:6px;">
          <button id="btn-import-sat-json" type="button" class="btn btn-secondary">Importar métricas satélite JSON</button>
        </div>
      </div>
    </details>
  `;

  sec.querySelector('#btn-sync-satellite')?.addEventListener('click', async () => {
    ctx.showBanner('⏳ Sincronizando radar Núcleo–Satélite (Yahoo Finance / FT / GDELT / SEC EDGAR)…');
    try {
      const res = await ctx.api('/api/sync-satellite', 'POST');
      ctx.setSnap(res);
      ctx.renderAll();
      const info = res.satelliteSync || {};
      const errNote = info.errors?.length ? ` · ${info.errors.length} avisos (${info.errors.slice(0, 2).join('; ')})` : '';
      ctx.showBanner(`✅ Radar actualizado (${info.syncedCount ?? 0} instrumentos)${errNote}`, false);
    } catch (err) {
      ctx.showBanner('❌ Error al actualizar radar satélite: ' + err.message, true);
    }
  });

  sec.querySelector('#btn-save-sat-cfg')?.addEventListener('click', async () => {
    const coreTargetPct = Number(sec.querySelector('#sat-core-pct')?.value);
    const topK = Number(sec.querySelector('#sat-topk')?.value);
    const buyIntervalDays = Number(sec.querySelector('#sat-days')?.value);
    const dividendDropThresholdPct = Number(sec.querySelector('#sat-div-drop')?.value);
    const estimatedSpreadPct = Number(sec.querySelector('#sat-spread')?.value);
    const excludeLastMonthInMomentum = sec.querySelector('#sat-excl-1m')?.value === '1';
    try {
      await ctx.savePatch({
        modeConfig: {
          satelliteConfig: {
            coreTargetPct,
            satelliteTargetPct: Math.round((100 - coreTargetPct) * 100) / 100,
            topK,
            buyIntervalDays,
            dividendDropThresholdPct,
            estimatedSpreadPct,
            excludeLastMonthInMomentum,
          },
        },
      });
      ctx.showBanner('✅ Parámetros Núcleo–Satélite guardados.');
    } catch {}
  });

  sec.querySelector('#btn-import-sat-json')?.addEventListener('click', async () => {
    const raw = sec.querySelector('#sat-json-input')?.value?.trim();
    if (!raw) return ctx.showBanner('Pega primero un JSON válido por ISIN.', true);
    try {
      const parsed = JSON.parse(raw);
      const res = await ctx.api('/api/satellite-data', 'POST', parsed);
      ctx.setSnap(res);
      ctx.renderAll();
      ctx.showBanner(`✅ Métricas satélite importadas (${res.importedCount} ISIN).`);
    } catch (err) {
      ctx.showBanner('❌ Error al importar JSON satélite: ' + err.message, true);
    }
  });
}
