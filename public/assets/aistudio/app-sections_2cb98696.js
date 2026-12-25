import { renderPlan } from './app-plan.js';
// ============================================================================
// APP-SECTIONS.JS · RENDERIZADO DE SLIDERS, TABLA Y PROPUESTAS
// ============================================================================

export function renderSliders(ctx) {
  const sec = document.getElementById('sec-sliders');
  const SNAP = ctx.getSnap();
  if (!sec || !SNAP) return;
  const sl = SNAP.state.sliders || {};
  const s = SNAP.summary;
  const tgt = s.targetTierWeights || { ALTO: 80, MEDIO: 20, BAJO: 0 };

  const slider=(id,label,value,color,note,min=0,max=100,step=1)=>`
    <div class="slider-box">
      <div class="field-row text-${color}">
        <label for="slider-${id}">${label}</label>
        <strong id="val-slider-${id}">${value}%</strong>
      </div>
      <input id="slider-${id}" type="range" min="${min}" max="${max}" step="${step}" value="${value}">
      <small class="text-muted">${note}</small>
    </div>`;
  sec.innerHTML = `
    <div class="card">
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;flex-wrap:wrap;gap:8px;">
        <strong style="color:#fff;font-size:13px;">🎯 Asignación Estratégica por Niveles de Riesgo</strong>
        <div style="font-size:11.5px;font-weight:700;">
          Pesos Objetivo:
          <span id="tgt-alto" class="text-sky">Alto: ${tgt.ALTO}%</span> ·
          <span id="tgt-medio" class="text-amber">Medio: ${tgt.MEDIO}%</span> ·
          <span id="tgt-bajo" class="text-emerald">Bajo: ${tgt.BAJO}%</span>
        </div>
      </div>

      <div class="sliders-grid">
        ${slider('alto','1. Riesgo alto (renta variable)',sl.sliderAltoPct,'sky','Peso de la renta variable en la cartera.')}
        ${slider('medio','2. Riesgo medio (% del resto)',sl.sliderMedioVsBajoPct,'amber','El resto se asigna a riesgo bajo.')}
        ${slider('drift','3. Umbral fijo',sl.driftThresholdPct,'purple','Solo se aplica con la banda fija.',1,10,0.5)}
      </div>
    </div>`;

  const sAlto = document.getElementById('slider-alto');
  const sMedio = document.getElementById('slider-medio');
  const sDrift = document.getElementById('slider-drift');

  const previewTiers = () => {
    const a = Number(sAlto.value), rem = 100 - a, m = Math.round((rem * Number(sMedio.value)) / 100), b = Math.max(0, rem - m);
    document.getElementById('val-slider-alto').textContent = `${a}%`;
    document.getElementById('val-slider-medio').textContent = `${sMedio.value}%`;
    document.getElementById('tgt-alto').textContent = `Alto: ${a}%`;
    document.getElementById('tgt-medio').textContent = `Medio: ${m}%`;
    document.getElementById('tgt-bajo').textContent = `Bajo: ${b}%`;
  };
  sAlto.oninput = previewTiers;
  sMedio.oninput = previewTiers;
  sDrift.oninput = () => { document.getElementById('val-slider-drift').textContent = `${sDrift.value}%`; };

  sAlto.onchange = sMedio.onchange = () => ctx.savePatch({sliders:{
    sliderAltoPct:Number(sAlto.value),sliderMedioVsBajoPct:Number(sMedio.value),
  }});
  sDrift.onchange=()=>ctx.savePatch({sliders:{driftThresholdPct:Number(sDrift.value)}});
}

export function renderTable(ctx) {
  const sec = document.getElementById('sec-table');
  const SNAP = ctx.getSnap();
  if (!sec || !SNAP) return;
  const analyzed = SNAP.analyzed || [];
  const selectedFundId = ctx.getSelectedFundId();

  sec.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;flex-wrap:wrap;gap:8px;">
      <strong style="color:#fff;font-size:13.5px;">📊 Cartera de Fondos Indexados (${analyzed.length} posiciones)</strong>
      <span class="text-muted" style="font-size:11px;">Haz clic en una fila para ver el análisis detallado y gráfico Base 100</span>
    </div>

    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>Fondo / ISIN</th>
            <th>Broker</th>
            <th>Riesgo</th>
            <th style="text-align:right;">Invertido</th>
            <th style="text-align:right;">Valor Actual</th>
            <th style="text-align:right;">PnL (€ / %)</th>
            <th style="text-align:right;">Peso / Obj.</th>
            <th style="text-align:right;">Desviación</th>
            <th style="text-align:right;">CAGR 3A</th>
            <th style="text-align:right;">TER</th>
            <th>Diagnóstico</th>
            <th style="text-align:center;">Acción</th>
          </tr>
        </thead>
        <tbody>
          ${analyzed.map((a) => {
            const p = a.position;
            const isSel = p.id === selectedFundId;
            const pnlClass = a.pnlEur >= 0 ? 'text-emerald' : 'text-rose';
            const driftClass = a.needsRebalance ? (a.driftPct > 0 ? 'text-amber' : 'text-sky') : 'text-muted';

            return `
              <tr class="${isSel ? 'selected' : ''}" data-id="${ctx.esc(p.id)}" style="cursor:pointer;">
                <td>
                  <strong style="color:#fff;">${ctx.esc(p.shortName || p.name)}</strong>
                  <div class="text-muted" style="font-size:10.5px;">${ctx.esc(p.isin)} · ${ctx.esc(p.gestora || 'Gestora')}</div>
                </td>
                <td><span style="background:#1e293b;padding:2px 6px;border-radius:4px;font-size:11px;">${ctx.esc(p.broker || 'MyInvestor')}</span></td>
                <td><strong class="${p.riskTier === 'ALTO' ? 'text-sky' : p.riskTier === 'MEDIO' ? 'text-amber' : 'text-emerald'}">${ctx.esc(p.riskTier)}</strong></td>
                <td style="text-align:right;"><input id="fld-${ctx.esc(p.id)}-investedEur" class="num-input" size="8" inputmode="decimal" data-fund-field="investedEur" aria-label="Importe invertido (€)" title="Importe invertido (€)" value="${ctx.esc(p.investedEur)}"></td>
                <td style="text-align:right;">
                  <input id="fld-${ctx.esc(p.id)}-currentValueEur" class="num-input" size="8" inputmode="decimal" data-fund-field="currentValueEur" aria-label="Valor actual (€)" title="Saldo real en euros según el extracto" value="${ctx.esc(p.currentValueEur)}">
                  <div style="font-size:10px;margin-top:2px;" class="${p.valuationPending ? 'text-rose' : p.valuationSource === 'manual' ? 'text-amber' : 'text-muted'}">
                    ${p.valuationSource === 'manual'
                      ? `Manual (${p.valuationConfirmedAt ? p.valuationConfirmedAt.slice(0, 10) : 'sin fecha'}) <button type="button" class="btn-inline-link" data-reset-auto="${ctx.esc(p.id)}" title="Volver a valoración automática por VL">Auto</button>`
                      : p.valuationPending
                        ? ctx.esc(p.valuationReason || 'Valoración pendiente')
                        : `${ctx.esc(p.quoteSource || 'VL')} · ${ctx.esc(p.navDate || '—')}${p.quoteFetchedAt ? ` (cons. ${p.quoteFetchedAt.slice(0, 10)})` : ''}`}
                    ${p.quoteWarning ? `<div class="text-rose">${ctx.esc(p.quoteWarning)}</div>` : ''}
                  </div>
                </td>
                <td style="text-align:right;"><strong class="${pnlClass}">${ctx.fmtEur(a.pnlEur)}<br/><span style="font-size:10.5px;">(${ctx.fmtPct(a.pnlPct)})</span></strong></td>
                <td style="text-align:right;">${a.currentWeightPct}% / <span class="text-sky">${a.targetWeightPct}%</span></td>
                <td style="text-align:right;"><strong class="${driftClass}">${a.driftPct > 0 ? '+' : ''}${a.driftPct} pp<br/><span style="font-size:10.5px;">${a.driftEur < 0 ? "Sobran" : "Faltan"} ${ctx.fmtEur(Math.abs(a.driftEur))}</span></strong></td>
                <td style="text-align:right;"><strong class="text-emerald">${p.cagrPending ? 'Pendiente' : ctx.fmtPct(p.cagr3yPct)}</strong></td>
                <td style="text-align:right;">
                  <input id="fld-${ctx.esc(p.id)}-terPct" class="num-input" size="7" inputmode="decimal" data-fund-field="terPct" aria-label="Gastos corrientes anuales (%)" title="TER u OCF anual. Escribe 0,15 para 0,15 %" placeholder="Pendiente" value="${ctx.esc(p.terPct)}">
                  ${p.feeSource ? `<div class="text-muted" style="font-size:9.5px;margin-top:2px;">${ctx.esc(p.feeSource)}${p.feeUpdatedAt ? ' · ' + ctx.esc(p.feeUpdatedAt.slice(0, 10)) : ''}</div>` : ''}
                </td>
                <td>
                  <div style="font-size:11px;font-weight:700;">${ctx.esc(a.needsRebalance ? a.driftPct>0?'Por encima del objetivo':'Por debajo del objetivo' : 'Dentro de banda')}</div>
                  <div class="text-muted" style="font-size:10px;" title="Puntuación Quality-Momentum para repartir pesos dentro de su bloque">Peso bloque (QM) ${a.scoreAhora}/100</div>
                </td>
                <td style="text-align:center;">
                  <button type="button" class="btn btn-danger btn-del-fund" data-id="${ctx.esc(p.id)}" title="Eliminar fondo de la cartera" style="padding:3px 8px;font-size:11px;">🗑️</button>
                </td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </div>
  `;

  sec.querySelectorAll('tbody tr').forEach((row) => {
    row.onclick = (e) => {
      if (e.target.closest('input, button, .btn-del-fund')) return;
      ctx.setSelectedFundId(row.dataset.id);
      renderTable(ctx);
      ctx.renderChartsSection();
    };
  });

  sec.querySelectorAll('[data-reset-auto]').forEach((btn) => {
    btn.onclick = async (e) => {
      e.stopPropagation();
      try {
        const res = await ctx.api('/api/funds', 'PATCH', {
          id: btn.dataset.resetAuto,
          field: 'valuationMode',
          value: 'auto',
          expectedRevision: SNAP?.state?.revision,
        });
        ctx.setSnap(res);
        ctx.renderAll();
        ctx.showBanner('Valoración devuelta a modo automático.');
      } catch (error) {
        ctx.showBanner(error.message, true);
      }
    };
  });

  sec.querySelectorAll('[data-fund-field]').forEach((input) => {
    input.onkeydown = (event) => { if (event.key === 'Enter') input.blur(); };
    input.onchange = async () => {
      const field = input.dataset.fundField;
      const value = globalThis.GFFundOnboarding.decimal(input.value);
      const allowBlank = field === 'terPct' && !input.value.trim();
      if ((!allowBlank && value == null) || value < 0 || (field === 'terPct' && value > 100)) {
        ctx.showBanner('Introduce un valor válido.', true);
        input.value = input.defaultValue;
        return;
      }
      input.disabled = true;
      try {
        const res = await ctx.api('/api/funds', 'PATCH', {
          id: input.closest('tr').dataset.id,
          field,
          value,
          expectedRevision: SNAP?.state?.revision,
        });
        ctx.setSnap(res);
        ctx.renderAll();
      } catch (error) {
        ctx.showBanner(error.message, true);
        input.value = input.defaultValue;
      } finally {
        input.disabled = false;
      }
    };
  });

  sec.querySelectorAll('.btn-del-fund').forEach((btn) => {
    btn.onclick = async (e) => {
      e.stopPropagation();
      const id = btn.dataset.id;
      const target = SNAP.state.funds.find((f) => f.id === id);
      const name = target ? target.shortName : 'este fondo';
      if (!confirm(`¿Eliminar ${name} de la cartera?`)) return;

      const next = SNAP.state.funds.filter((f) => f.id !== id);
      await ctx.savePatch({ funds: next });
      ctx.showBanner(`🗑️ Fondo eliminado: ${name}.`);
    };
  });
}

export function renderProposals(ctx) {
  const sec = document.getElementById('sec-proposals');
  const SNAP = ctx.getSnap();
  if (!sec || !SNAP) return;
  const proposals = SNAP.proposals || [];

  const review = SNAP.state.weeklyReview;
  const cfg = SNAP.state.modeConfig;
  const signal = review?.signal;
  const watching = signal && SNAP.summary.reviewStatus.startsWith('En observación');
  const source = signal && SNAP.state.funds.find(f=>f.id===signal.fromFundId || f.isin===signal.fromIsin);
  const plan = SNAP.analysis?.rebalancing_plan || {};
  const alerts = SNAP.analysis?.portfolio_alerts || [];
  const missingTarget = alerts.find(a => a.code === 'MISSING_TARGET');
  const lockedCount = alerts.filter(a => a.code === 'LOCKED_TAX_FRICTION').length;
  const pendingValuation = alerts.some(a => a.code === 'PENDING_VALUATION');
  const pendingDetails = alerts.filter(a => a.code === 'PENDING_VALUATION_DETAIL');
  const quoteMismatches = alerts.filter(a => a.code === 'QUOTE_MISMATCH');
  const outCount = SNAP.summary.rebalanceAlertCount || 0;
  const blockers = [];
  if (pendingValuation) {
    const causes = pendingDetails.map(d => `${d.isin}: ${d.reason}`).join(' · ');
    blockers.push('Hay valoraciones pendientes o caducadas' + (causes ? ` (${causes})` : '') + '. Pulsa «Actualizar datos» o edita el valor actual en la tabla.');
  }
  if (quoteMismatches.length) {
    blockers.push('Avisos de fuente externa: ' + quoteMismatches.map(d => `${d.isin}: ${d.reason}`).join(' · '));
  }
  if (missingTarget) blockers.push(`Falta cubrir el ${missingTarget.weight_pct} % objetivo de un bloque de riesgo sin fondos asignados (añade un fondo en ese bloque o ajusta los deslizadores / Pesos por fondo).`);
  if (lockedCount) blockers.push(`${lockedCount} ${lockedCount === 1 ? 'posición está excluida' : 'posiciones están excluidas'} del reequilibrio automático (sin validar en «Confirmar fondos en MyInvestor», ETFs, otro bróker o fondos no indexados de acumulación).`);
  if (plan.pending_candidate) blockers.push(`Efectivo en reserva para candidato: ${plan.pending_candidate.name} (${plan.pending_candidate.isin}, ${ctx.fmtEur(plan.pending_candidate.amount_eur)}). ${plan.pending_candidate.reason}`);
  else if (plan.unallocated_eur > 0) {
    const rb = plan.reserved_breakdown || {};
    const detail = [
      rb.missing_target_eur > 0 && `${ctx.fmtEur(rb.missing_target_eur)} por bloque sin asignar`,
      rb.pending_valuation_eur > 0 && `${ctx.fmtEur(rb.pending_valuation_eur)} por valoración pendiente`,
      rb.min_or_eligibility_eur > 0 && `${ctx.fmtEur(rb.min_or_eligibility_eur)} por mínimos o elegibilidad`,
    ].filter(Boolean).join(', ');
    blockers.push(`Quedan ${ctx.fmtEur(plan.unallocated_eur)} en reserva sin destino validado${detail ? ` (${detail})` : ''}.`);
  }
  const boxClass = proposals.length ? 'is-ready' : outCount === 0 && !blockers.length ? 'is-ok' : '';
  const stateLabel = plan.state_label || 'Dentro de banda';
  const leadText = proposals.length
    ? `[${stateLabel}] Respuesta a Alertas Rebalanceo (${outCount} fuera de banda): ${proposals.length} ${proposals.length === 1 ? 'orden lista' : 'órdenes listas'} abajo.`
    : outCount > 0 || blockers.length
      ? `[${stateLabel}] Alertas Rebalanceo marca ${outCount} ${outCount === 1 ? 'fondo fuera de banda' : 'fondos fuera de banda'}:`
      : `[${stateLabel}] 0 fondos fuera de banda. La cartera está alineada dentro de sus tolerancias.`;

  sec.innerHTML = `
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px;">
      <strong style="color:#fff;font-size:13.5px;">⚖️ Reequilibrio de la cartera · ${ctx.esc(stateLabel)} · Alertas Rebalanceo: ${outCount} fuera de banda</strong>
    </div>
    <div class="rebalance-status-box ${boxClass}">
      <strong>${ctx.esc(leadText)}</strong>
      ${blockers.length ? `<ul>${blockers.map(b => `<li>${ctx.esc(b)}</li>`).join('')}</ul>` : ''}
    </div>

    <div id="plan-settings"></div>
    <h3>Revisión semanal de fondos</h3>
    <p class="text-muted" style="font-size:11px;">Criterios separados: <strong>Peso bloque (QM)</strong> reparte pesos en modo automático; <strong>Puntuación por índice v3</strong> compara equivalentes en catálogo; esta <strong>Revisión semanal FT</strong> propone rotaciones tras confirmaciones consecutivas.</p>
    <p><strong>${ctx.esc(SNAP.summary.reviewStatus)}</strong></p>
    ${review ? `<p>Última revisión: ${new Date(review.at).toLocaleDateString('es-ES')}. Próxima: ${new Date(review.at + 7*86400000).toLocaleDateString('es-ES')}. Historial válido de ${review.coverage} de ${review.total} fondos de cartera y catálogo (Financial Times, clases de acumulación en EUR).</p>` : ''}
    ${watching ? `<p>${ctx.esc(source?.shortName || 'Líquido disponible')} → ${ctx.esc(signal.toFundName)} (${ctx.esc(signal.toIsin)}). ${signal.observedAmountEur ? ctx.fmtEur(signal.observedAmountEur) + ' en la fecha de revisión.' : ''} ${ctx.esc(signal.reason)}</p>` : ''}
    ${review?.comparisons.length ? `<details data-details-id="comparaciones"><summary>Comparaciones entre fondos equivalentes (${review.comparisons.length})</summary><ul>${review.comparisons.map(c=>`<li>${ctx.esc(c.from)} → ${ctx.esc(c.to)}. ${ctx.esc(c.details)} <strong>${c.passes?'Supera los filtros.':'Mantener.'}</strong>${c.filterChecks ? `<div class="text-muted" style="font-size:10.5px;">${c.filterChecks.map(fc=>`${fc.passed?'✓':'✗'} ${ctx.esc(fc.filter)}: ${ctx.esc(fc.value)}`).join(' · ')}</div>` : ''}</li>`).join('')}</ul></details>` : ''}
    ${review?.uncompared?.length ? `<details data-details-id="no-comparadas"><summary>Posiciones sin comparación válida (${review.uncompared.length})</summary><p>Sin alternativa con índice, categoría y serie histórica comparables en este catálogo.</p><ul>${review.uncompared.map(m=>`<li>${ctx.esc(m)}</li>`).join('')}</ul></details>` : ''}
    ${review?.missing.length ? `<details data-details-id="faltantes"><summary>Fondos con datos insuficientes (${review.missing.length})</summary><ul>${review.missing.map(m=>`<li>${ctx.esc(m)}</li>`).join('')}</ul></details>` : ''}
    <details data-details-id="criterios"><summary>Criterios y frecuencia</summary>
      <p>Para un traspaso se exige el mismo índice, categoría, nivel de riesgo y clase comparable en EUR. La alternativa debe superar al origen en 6 de los primeros 8 trimestres y en 3 de los últimos 4, con al menos 0,25 puntos anuales de ventaja en ambos periodos tras el coste estimado. Sus gastos deben ser iguales o menores y su caída máxima puede empeorar hasta 1 punto.</p>
      <p>Con el cupo lleno, una entrada externa sustituye el 100 % del origen. Con plaza libre o destino ya en cartera se simula el 50 %. Una aportación con efectivo requiere plaza y déficit en ese nivel de riesgo.</p>
      <label>Revisiones consecutivas <input class="num-input" type="number" min="2" max="12" data-review-setting="confirmationWeeks" value="${cfg.confirmationWeeks}"></label>
      <label>Días de espera tras registrar una operación <input class="num-input" type="number" min="7" max="365" data-review-setting="cooldownDays" value="${cfg.cooldownDays}"></label>
    </details>
    ${proposals.length ? '<h3>Registrar en esta cartera</h3><p>Solo después de operar en tu banco. «Registrar (estimación)» usa el último VL y coste medio/FIFO estimado; «Liquidación real…» registra fechas, participaciones y VL exactos del extracto.</p>' : ''}
    <div class="proposals-grid">
      ${(() => {
        const originCounts = new Map();
        for (const p of proposals) if (p.fromIsin !== 'CASH-EUR') originCounts.set(p.fromFundId, (originCounts.get(p.fromFundId) || 0) + 1);
        return proposals.map((p,i)=>{
          const cash=p.fromIsin==='CASH-EUR';
          const blockedByCash=!cash && proposals.some(x=>x.fromIsin==='CASH-EUR');
          const multiSameSrc = !cash && (originCounts.get(p.fromFundId) || 0) > 1 && p.fromInitialBalanceEur != null;
          return `<div class="prop-card">
            <strong class="text-sky">${cash?'Aportación':'Traspaso'} · ${ctx.fmtEur(p.amountEur)} · ${p.sourcePct.toLocaleString('es-ES')} % ${cash?'del efectivo del mes':multiSameSrc?`del saldo inicial (${ctx.fmtEur(p.fromInitialBalanceEur)})`:'del saldo inicial'}</strong>
            <p>${ctx.esc(p.fromFundName)} ${cash?'':ctx.esc(p.fromIsin)} → ${ctx.esc(p.toFundName)} ${ctx.esc(p.toIsin)}</p>
            <p class="text-muted">${ctx.esc(p.reason)}</p>
            <div style="display:flex;gap:6px;flex-wrap:wrap;">
              <button class="btn btn-emerald btn-apply-prop" data-idx="${i}" ${blockedByCash?'disabled title="Registra primero las aportaciones"':''}>Registrar (estimación)</button>
              <button class="btn btn-primary btn-settle-prop" data-idx="${i}" ${blockedByCash?'disabled title="Registra primero las aportaciones"':''}>Liquidación real…</button>
              <button class="btn btn-secondary btn-tg-prop" data-idx="${i}">Telegram</button>
            </div>
          </div>`;
        }).join('');
      })()}
    </div>
    ${(() => {
      const ledger = [...(SNAP.state.operationsLedger || [])].reverse();
      if (!ledger.length) return '';
      const latestActive = ledger.find((o) => o.status === 'ACTIVE');
      return `<details data-details-id="historial-ops" style="margin-top:12px;"><summary>Historial local de operaciones (${ledger.length})</summary>
        <div style="display:grid;gap:8px;margin-top:8px;">
          ${ledger.slice(0, 12).map((op) => {
            const isUndone = op.status === 'UNDONE';
            const isLatest = latestActive?.opId === op.opId;
            const badge = isUndone ? 'DESHECHA' : op.mode === 'CONFIRMED_SETTLEMENT' ? 'LIQUIDACIÓN CONFIRMADA' : 'ESTIMACIÓN';
            const cls = isUndone ? 'text-muted' : op.mode === 'CONFIRMED_SETTLEMENT' ? 'text-emerald' : 'text-amber';
            return `<div style="background:#0b121b;border:1px solid #1e2f42;border-radius:6px;padding:8px 10px;font-size:11.5px;">
              <div style="display:flex;justify-content:space-between;gap:8px;flex-wrap:wrap;">
                <span><strong class="${cls}">[${badge}]</strong> ${ctx.esc(op.toDate)} · ${ctx.esc(op.proposal?.fromFundName)} → ${ctx.esc(op.proposal?.toFundName)} (${ctx.fmtEur(op.toAmountEur)})</span>
                <span style="display:flex;gap:6px;">
                  ${!isUndone && op.mode === 'ESTIMATE' && isLatest ? `<button type="button" class="btn btn-primary btn-confirm-est" data-op="${ctx.esc(op.opId)}" style="padding:3px 8px;font-size:11px;">Confirmar liquidación real</button>` : ''}
                  ${isLatest ? `<button type="button" class="btn btn-danger btn-undo-op" data-op="${ctx.esc(op.opId)}" style="padding:3px 8px;font-size:11px;">Deshacer registro</button>` : ''}
                </span>
              </div>
              <div class="text-muted" style="font-size:10.5px;margin-top:3px;">
                Coste arrastrado: ${ctx.fmtEur(op.carriedCostEur)}${op.toUnits ? ` · Part. entrada: ${op.toUnits}` : ''}${op.feesEur ? ` · Gastos: ${ctx.fmtEur(op.feesEur)}` : ''}${op.lotHistoryIncomplete ? ' · ⚠️ Historial de lotes incompleto' : ''}${op.homogeneousNotice ? ' · ⚠️ Mismo ISIN en varias entidades' : ''}${isUndone && op.undoneAt ? ` · Deshecha el ${op.undoneAt.slice(0, 10)}` : ''}
              </div>
            </div>`;
          }).join('')}
        </div>
      </details>`;
    })()}
  `;
  renderPlan(ctx,SNAP);
  sec.querySelectorAll('[data-review-setting]').forEach(input=>{
    input.onchange = async () => {
      if (!input.reportValidity() || !input.value) return;
      await ctx.savePatch({modeConfig:{[input.dataset.reviewSetting]:Number(input.value)}});
    };
  });

  sec.querySelectorAll('.btn-apply-prop').forEach((btn) => {
    const reqId = `est_${Date.now()}_${Math.random().toString(36).slice(2, 7)}_${btn.dataset.idx}`;
    btn.onclick = async () => {
      if (btn.disabled) return;
      const p = proposals[Number(btn.dataset.idx)];
      if (!confirm(`¿Registrar estimación local de ${p.fromFundName} ➔ ${p.toFundName} (${ctx.fmtEur(p.amountEur)})?`)) return;
      btn.disabled = true;
      ctx.showBanner('⏳ Aplicando estimación en la cartera...');
      try {
        const res = await ctx.api('/api/apply-proposal', 'POST', {
          proposal: p,
          mode: 'ESTIMATE',
          clientRequestId: reqId,
          expectedRevision: SNAP.state.revision,
        });
        ctx.setSnap(res);
        ctx.renderAll();
        ctx.showBanner(`✅ Estimación guardada · ${p.toFundName} (+${ctx.fmtEur(p.amountEur)}).`);
      } catch (err) {
        btn.disabled = false;
        ctx.showBanner('❌ Error al aplicar propuesta: ' + err.message, true);
      }
    };
  });

  sec.querySelectorAll('.btn-settle-prop').forEach((btn) => {
    btn.onclick = () => {
      const p = proposals[Number(btn.dataset.idx)];
      ctx.openSettlementModal({ proposal: p });
    };
  });

  sec.querySelectorAll('.btn-confirm-est').forEach((btn) => {
    btn.onclick = () => {
      const op = (SNAP.state.operationsLedger || []).find((o) => o.opId === btn.dataset.op);
      if (op) ctx.openSettlementModal({ replaceOpId: op.opId, existingOp: op });
    };
  });

  sec.querySelectorAll('.btn-undo-op').forEach((btn) => {
    btn.onclick = async () => {
      if (!confirm('¿Deshacer localmente este registro? Conserva la trazabilidad en el historial y no afecta a tu banco.')) return;
      btn.disabled = true;
      try {
        const res = await ctx.api('/api/undo-operation', 'POST', {
          opId: btn.dataset.op,
          expectedRevision: SNAP.state.revision,
        });
        ctx.setSnap(res);
        ctx.renderAll();
        ctx.showBanner('↩️ Registro deshecho localmente conservando la trazabilidad.');
      } catch (err) {
        btn.disabled = false;
        ctx.showBanner('❌ No se pudo deshacer: ' + err.message, true);
      }
    };
  });

  sec.querySelectorAll('.btn-tg-prop').forEach((btn) => {
    btn.onclick = async () => {
      const p = proposals[Number(btn.dataset.idx)];
      btn.disabled = true;
      try {
        const res = await ctx.api('/api/telegram/send', 'POST', { proposal: p });
        ctx.showBanner(res.detail || 'Propuesta enviada a Telegram.', !res.ok);
      } catch (err) {
        ctx.showBanner('❌ Error Telegram: ' + err.message, true);
      } finally { btn.disabled = false; }
    };
  });
}
