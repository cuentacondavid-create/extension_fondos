// ============================================================================
// APP-CHARTS.JS · SERIES REALES BASE 100, DIVERSIFICACIÓN Y AUDITORÍA POST-TRASPASO
// ============================================================================

function esc(s) {
  return String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeHttpUrl(raw) {
  try {
    const u = new URL(String(raw || ''));
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : '#';
  } catch {
    return '#';
  }
}

function buildRealSeries(analyzed, weeklyReview) {
  const histories = weeklyReview?.histories || {};
  const total = analyzed.reduce((s, a) => s + Math.max(0, a.position.currentValueEur), 0) || 1;
  const covered = analyzed
    .map((a) => {
      const rows = a.position.nav_history_daily || histories[a.position.isin];
      if (!Array.isArray(rows) || rows.length < 3) return null;
      const map = new Map();
      for (const r of rows) {
        const val = Number(r.nav ?? r.close);
        if (r.date && Number.isFinite(val) && val > 0) map.set(r.date, val);
      }
      return map.size >= 3 ? { a, map } : null;
    })
    .filter(Boolean);

  if (!covered.length) return null;
  const coveredVal = covered.reduce((s, c) => s + Math.max(0, c.a.position.currentValueEur), 0);
  const coveragePct = Math.round((1000 * coveredVal) / total) / 10;

  // Fechas comunes ordenadas entre los fondos con serie real
  const allDates = [...covered[0].map.keys()].filter((d) => covered.every((c) => c.map.has(d))).sort();
  if (allDates.length < 3) return null;

  const baseWeightSum = covered.reduce((s, c) => s + Math.max(0, c.a.position.currentValueEur), 0) || covered.length;
  const hasCap = covered.some((c) => c.a.position.currentValueEur > 0);
  const pts = allDates.map((date) => {
    let val = 0;
    for (const c of covered) {
      const w = hasCap ? Math.max(0, c.a.position.currentValueEur) / baseWeightSum : 1 / covered.length;
      const baseNav = c.map.get(allDates[0]);
      val += (100 * (c.map.get(date) / baseNav)) * w;
    }
    return { date, p: Math.round(val * 10) / 10 };
  });

  return {
    pts,
    startDate: allDates[0],
    endDate: allDates.at(-1),
    coveredCount: covered.length,
    totalCount: analyzed.length,
    coveragePct,
    source: 'Financial Times / Catálogo v3 (cierres reales comunes)',
  };
}

function buildSyntheticSeries36m(analyzed) {
  const total = analyzed.reduce((s, a) => s + a.position.currentValueEur, 0) || 1;
  const pts = [];
  const hasCap = analyzed.some((a) => a.position.currentValueEur > 0);
  for (let i = 0; i < 36; i++) {
    let p = 0;
    analyzed.forEach((a) => {
      const w = hasCap ? a.position.currentValueEur / total : 1 / analyzed.length;
      const arr = a.position.monthlySeries36m;
      const g = Math.max(-0.9, Number(a.position.cagr3yPct || 0) / 100);
      const v = Array.isArray(arr) && arr[i] != null ? arr[i] : 100 * Math.pow(1 + g, i / 12);
      p += v * w;
    });
    const msci = 100 * Math.pow(1 + 0.131 / 12, i) + Math.sin(i * 0.65) * 1.4;
    const sp500 = 100 * Math.pow(1 + 0.1485 / 12, i) + Math.cos(i * 0.55) * 1.6;
    const opt = p + (i / 35) * 7.5;
    pts.push({
      p: i === 0 ? 100 : Math.round(p * 10) / 10,
      o: i === 0 ? 100 : Math.round(opt * 10) / 10,
      m: i === 0 ? 100 : Math.round(msci * 10) / 10,
      s: i === 0 ? 100 : Math.round(sp500 * 10) / 10,
    });
  }
  return pts;
}

function renderSvgSingle(pts) {
  const allVals = pts.map((d) => d.p);
  const minVal = Math.floor(Math.min(...allVals) - 2);
  const maxVal = Math.ceil(Math.max(...allVals) + 2);
  const W = 740, H = 210, padL = 42, padR = 16, padT = 14, padB = 22;
  const x = (i) => padL + (i / Math.max(1, pts.length - 1)) * (W - padL - padR);
  const y = (v) => padT + (1 - (v - minVal) / Math.max(1, maxVal - minVal)) * (H - padT - padB);
  const poly = pts.map((d, i) => `${x(i).toFixed(1)},${y(d.p).toFixed(1)}`).join(' ');
  return `
    <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;background:#090f17;border-radius:6px;border:1px solid #192738;">
      ${[0, 0.25, 0.5, 0.75, 1].map((t) => {
        const v = Math.round(minVal + t * (maxVal - minVal));
        const yy = y(v).toFixed(1);
        return `<line x1="${padL}" y1="${yy}" x2="${W - padR}" y2="${yy}" stroke="#192738" stroke-dasharray="3,3"/><text x="${padL - 6}" y="${Number(yy) + 4}" fill="#64748b" font-size="10" text-anchor="end">${v}</text>`;
      }).join('')}
      <polyline fill="none" stroke="#38bdf8" stroke-width="2.6" points="${poly}" />
    </svg>`;
}

export function renderChartsHtml(analyzed, counterfactuals, selectedFundId, analysis = null, weeklyReview = null, counterfactualStudy = []) {
  if (!analyzed.length) return '';
  const realSeries = buildRealSeries(analyzed, weeklyReview);
  const synSeries = buildSyntheticSeries36m(analyzed);
  const synLast = synSeries[synSeries.length - 1];
  const allVals = synSeries.flatMap((d) => [d.p, d.o, d.m, d.s]);
  const minVal = Math.floor(Math.min(...allVals) - 3);
  const maxVal = Math.ceil(Math.max(...allVals) + 3);
  const W = 740, H = 200, padL = 40, padR = 16, padT = 14, padB = 22;
  const x = (i) => padL + (i / (synSeries.length - 1)) * (W - padL - padR);
  const y = (v) => padT + (1 - (v - minVal) / Math.max(1, maxVal - minVal)) * (H - padT - padB);
  const poly = (k) => synSeries.map((d, i) => `${x(i).toFixed(1)},${y(d[k]).toFixed(1)}`).join(' ');

  const sel = analyzed.find((a) => a.position.id === selectedFundId) || analyzed[0];
  const totalAlpha = (counterfactuals || []).reduce((s, c) => s + Number(c.netAlphaGeneratedEur || 0), 0);
  const div = analysis?.diversification || {};
  const perf = analysis?.portfolio_summary?.personal_performance;
  const study = analysis?.strategy_study;
  const studyMap = new Map((counterfactualStudy || []).map((h) => [h.id, h]));

  const fmtList = (items) => (items && items.length)
    ? items.slice(0, 6).map((x) => `${esc(x.name)}: <strong>${x.pct}%</strong>`).join(' · ')
    : '<span class="text-muted">Sin fichas suficientes</span>';

  return `
    <div class="charts-grid">
      <div class="card">
        ${realSeries ? `
          <strong style="font-size:14px;color:#fff;">Evolución real ponderada a pesos actuales (Base 100)</strong>
          <div class="text-muted" style="font-size:11px;margin-bottom:8px;">
            Periodo: <strong>${esc(realSeries.startDate)} → ${esc(realSeries.endDate)}</strong> · Último: <span class="text-sky">${realSeries.pts.at(-1).p}</span> · Cobertura: ${realSeries.coveredCount}/${realSeries.totalCount} fondos (${realSeries.coveragePct}% del capital) · Fuente: ${esc(realSeries.source)}
          </div>
          ${renderSvgSingle(realSeries.pts)}
        ` : `
          <strong style="font-size:14px;color:#fff;">Serie real de cartera</strong>
          <div class="text-muted" style="font-size:11.5px;margin:8px 0;">Faltan series históricas reales comunes (FT / catálogo v3) para representar la evolución real con fechas verificadas.</div>
        `}

        <details style="margin-top:10px;border-top:1px solid #1e2f42;padding-top:8px;">
          <summary style="cursor:pointer;color:#94a3b8;font-size:11.5px;">Ilustración sintética Base 100 (curvas simuladas; no se usa en decisiones ni cálculos)</summary>
          <div class="text-muted" style="font-size:11px;margin:6px 0 8px;">
            Mi Cartera sim. (<span class="text-sky">${synLast.p}</span>) · Optimizada sim. (<span class="text-emerald">${synLast.o}</span>) · MSCI World sim. (<span class="text-amber">${synLast.m}</span>) · S&amp;P 500 sim. (<span class="text-purple">${synLast.s}</span>)
          </div>
          <svg viewBox="0 0 ${W} ${H}" style="width:100%;height:auto;background:#090f17;border-radius:6px;border:1px solid #192738;">
            ${[0, 0.25, 0.5, 0.75, 1].map((t) => {
              const v = Math.round(minVal + t * (maxVal - minVal));
              const yy = y(v).toFixed(1);
              return `<line x1="${padL}" y1="${yy}" x2="${W - padR}" y2="${yy}" stroke="#192738" stroke-dasharray="3,3"/><text x="${padL - 6}" y="${Number(yy) + 4}" fill="#64748b" font-size="10" text-anchor="end">${v}</text>`;
            }).join('')}
            <polyline fill="none" stroke="#c084fc" stroke-width="1.5" stroke-dasharray="4,3" points="${poly('s')}" />
            <polyline fill="none" stroke="#fbbf24" stroke-width="1.8" points="${poly('m')}" />
            <polyline fill="none" stroke="#34d399" stroke-width="2.2" stroke-dasharray="5,3" points="${poly('o')}" />
            <polyline fill="none" stroke="#38bdf8" stroke-width="2.8" points="${poly('p')}" />
          </svg>
        </details>

        ${div.by_index ? `
          <div style="margin-top:12px;border-top:1px solid #1e2f42;padding-top:10px;font-size:11.5px;">
            <strong style="color:#fff;">Diversificación verificada y coberturas de datos</strong>
            <div style="margin-top:6px;"><strong>Índices (${div.by_index.coverage_pct}% cubierto):</strong> ${fmtList(div.by_index.breakdown)}</div>
            <div style="margin-top:4px;"><strong>Divisas (${div.by_currency.coverage_pct}% cubierto):</strong> ${fmtList(div.by_currency.breakdown)}</div>
            <div style="margin-top:4px;"><strong>Países/Regiones ficha (${div.by_country.coverage_pct}% cubierto):</strong> ${fmtList(div.by_country.breakdown)}</div>
            <div style="margin-top:4px;"><strong>Sectores ficha (${div.by_sector.coverage_pct}% cubierto):</strong> ${fmtList(div.by_sector.breakdown)}</div>
            ${div.correlations?.length ? `<details style="margin-top:6px;"><summary style="cursor:pointer;color:#7dd3fc;">Correlaciones sobre fechas comunes (${div.correlations.length} pares)</summary>
              <ul style="padding-left:18px;margin-top:4px;">${div.correlations.map((c) => `<li>${esc(c.names[0])} vs ${esc(c.names[1])}: <strong>${c.correlation != null ? c.correlation : 'No disponible'}</strong> (${c.months} meses comunes)${c.same_index ? ' · Mismo índice' : ''}</li>`).join('')}</ul>
            </details>` : ''}
          </div>
        ` : ''}

        ${study ? `
          <details style="margin-top:10px;border-top:1px solid #1e2f42;padding-top:8px;font-size:11.5px;">
            <summary style="cursor:pointer;color:#7dd3fc;">Estudio comparativo en simulación (fuera de muestra; no altera pesos)</summary>
            ${study.sufficient ? `
              <div class="text-muted" style="font-size:11px;margin:6px 0;">Periodo reservado: <strong>${esc(study.out_of_sample_period)}</strong> (${study.out_of_sample_months} meses sin solapar) · Cobertura: ${study.coverage_pct}%</div>
              <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:8px;margin-top:6px;">
                ${Object.entries(study.strategies).map(([k, st]) => `<div style="background:#0b121b;border:1px solid #1e2f42;border-radius:5px;padding:6px 8px;">
                  <strong>${k === 'buy_and_hold' ? 'Mantener pesos iniciales' : k === 'cash_only_rebalance' ? 'Solo aportaciones' : 'Estrategia vigente (bandas)'}</strong>
                  <div>Retorno neto: <strong>${st.net_return_pct}%</strong></div>
                  <div class="text-muted">Caída máx.: ${st.max_drawdown_pct}% · Coste est.: ${st.estimated_cost_eur} € · Rotación: ${st.turnover_pct}%</div>
                </div>`).join('')}
              </div>
              <div class="text-muted" style="font-size:10.5px;margin-top:4px;">${esc(study.disclaimer)}</div>
            ` : `<div class="text-muted" style="font-size:11px;margin-top:6px;">${esc(study.reason)} (Cobertura actual: ${study.coverage_pct}%)</div>`}
          </details>
        ` : ''}
      </div>

      <div style="display:flex;flex-direction:column;gap:12px;">
        <div class="card">
          <div class="text-sky" style="font-size:11px;font-weight:700;">Ficha Cuantitativa · ${esc(sel.position.isin)} · ${esc(sel.position.broker)}</div>
          <strong style="color:#fff;font-size:13px;">${esc(sel.position.name)}</strong>
          <div class="text-muted" style="font-size:10.5px;margin-top:2px;">
            VL: ${sel.position.navCurrent != null ? `${sel.position.navCurrent} ${esc(sel.position.navCurrency || 'EUR')} (${esc(sel.position.navDate || '—')}, ${esc(sel.position.quoteSource || 'Manual')})` : 'Pendiente'} · TER: ${sel.fees.feePending ? 'Pendiente' : sel.position.terPct + '% (' + esc(sel.position.feeSource || 'Catálogo') + ')'}
          </div>
          <div class="prop-metrics" style="margin-top:8px;">
            <div><div class="text-muted">CAGR 3A</div><strong class="text-emerald">${sel.position.cagrPending ? 'Pendiente' : sel.position.cagr3yPct + '%'}</strong></div>
            <div><div class="text-muted">Sharpe / Vol</div><strong class="text-sky">${sel.position.marketMetricsPending ? 'Pendiente' : sel.position.sharpe3y + ' / ' + sel.position.volatilityPct + '%'}</strong></div>
            <div><div class="text-muted">TER + Cust.</div><strong class="text-amber">${sel.fees.feePending ? 'Pendiente' : sel.fees.totalAnnualRatePct + '%'}</strong></div>
          </div>
          <div class="prop-metrics" style="margin-top:6px;">
            <div><div class="text-muted">Comis. 1A</div><strong>${sel.fees.feePending ? 'Pendiente' : sel.fees.fee1yEur + ' €'}</strong></div>
            <div><div class="text-muted">Comis. 3A</div><strong>${sel.fees.feePending ? 'Pendiente' : sel.fees.fee3yEur + ' €'}</strong></div>
            <div><div class="text-muted">Comis. 10A</div><strong class="text-amber">${sel.fees.feePending ? 'Pendiente' : sel.fees.fee10yEur + ' €'}</strong></div>
          </div>
        </div>

        ${perf ? `<div class="card" style="font-size:11.5px;">
          <strong style="color:#fff;font-size:12px;">Rentabilidad personal (flujos externos)</strong>
          <div style="margin-top:6px;">Ganancia: <strong>${perf.gain_eur >= 0 ? '+' : ''}${perf.gain_eur} €</strong> · Periodo: <strong>${perf.period_return_pct != null ? perf.period_return_pct + '%' : 'Indet.'}</strong></div>
          <div>TWR anual: <strong>${perf.twr_annualized_pct != null ? perf.twr_annualized_pct + '%' : 'Indet.'}</strong> · TIR (XIRR): <strong>${perf.xirr_pct != null ? perf.xirr_pct + '%' : 'Indet.'}</strong></div>
          <div class="text-muted" style="font-size:10.5px;margin-top:3px;">${esc(perf.status_reason)}</div>
        </div>` : ''}

        <div class="card">
          <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
            <strong style="color:#fff;font-size:12px;">Auditoría post-traspaso (NAV / liquidación)</strong>
            <span class="${totalAlpha >= 0 ? 'text-emerald' : 'text-rose'}" style="font-weight:800;font-size:11px;">Alpha neto ${totalAlpha >= 0 ? '+' : ''}${totalAlpha.toFixed(2)} €</span>
          </div>
          <div style="display:flex;flex-direction:column;gap:6px;max-height:145px;overflow-y:auto;">
            ${(counterfactuals || []).map((c) => {
              const hs = studyMap.get(c.id);
              const fmtH = (lbl, h) => h?.status === 'COMPLETA' ? `${lbl}: ${h.net_diff_eur >= 0 ? '+' : ''}${h.net_diff_eur} €` : `${lbl}: Pend.`;
              return `
              <div style="background:#0b121b;border:1px solid #1e2f42;border-radius:5px;padding:6px 8px;font-size:11px;">
                <div style="display:flex;justify-content:space-between;">
                  <strong>${esc(c.fromFundName)} ➔ ${esc(c.toFundName)}</strong>
                  <span class="${Number(c.netAlphaGeneratedEur || 0) >= 0 ? 'text-emerald' : 'text-rose'}">${Number(c.netAlphaGeneratedEur || 0) >= 0 ? '+' : ''}${Number(c.netAlphaGeneratedEur || 0).toFixed(2)} €</span>
                </div>
                <div class="text-muted" style="font-size:10px;">${esc(c.dateExecuted)} · ${c.amountTransferredEur} €${c.mode ? ` · ${c.mode === 'CONFIRMED_SETTLEMENT' ? 'Confirmada' : 'Estimación'}` : ''}${hs ? ` · ${fmtH('3m', hs.horizons.m3)} · ${fmtH('6m', hs.horizons.m6)} · ${fmtH('12m', hs.horizons.m12)}` : ''}</div>
              </div>
            `;
            }).join('')}
          </div>
        </div>
      </div>
    </div>
  `;
}

export function renderBogleheadsHtml(audit, feed) {
  if (!audit) return '';
  const { xray, withdrawal4Pct } = audit;
  const topics = (feed && feed.forumTopics) || [];
  return `
    <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:10px;">
      <strong style="color:#fff;">🏛️ Inteligencia Bogleheads.es · Regla 5/25 · Caché 6h</strong>
      <div style="display:flex;gap:6px;">
        <button id="btn-dl-ips" class="btn btn-secondary">📜 Exportar IPS (.MD)</button>
        <button id="btn-sync-bh" class="btn btn-primary">🔄 Sync bogleheads.es</button>
      </div>
    </div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:12px;">
      <div>
        <div class="text-sky" style="font-size:11px;font-weight:800;margin-bottom:6px;">🌍 EXPOSICIÓN REGIONAL ESTIMADA (HEURÍSTICA)</div>
        ${xray.map((r) => `<div class="field-row" style="font-size:11.5px;margin-bottom:4px;"><span>${esc(r.region)}</span><strong class="${r.status === 'EXCESO' ? 'text-rose' : r.status === 'ALTO' ? 'text-amber' : 'text-emerald'}">${r.pct}% (${r.eur} €)</strong></div>`).join('')}
      </div>
      <div>
        <div class="text-emerald" style="font-size:11px;font-weight:800;margin-bottom:6px;">🏖️ RETIRADA 4% · SIMULACIÓN</div>
        <div style="font-size:12px;margin-bottom:6px;">Renta: <strong class="text-emerald">${withdrawal4Pct.annualEur} €/año</strong> (${withdrawal4Pct.monthlyEur} €/mes)</div>
        ${withdrawal4Pct.order.map((o, i) => `<div class="text-muted" style="font-size:11px;">${i + 1}. ${esc(o.name)} (IRPF ~${o.irpfEstPct}%)</div>`).join('')}
      </div>
      <div>
        <div class="text-amber" style="font-size:11px;font-weight:800;margin-bottom:6px;">📡 NOVEDADES EN VIVO · BOGLEHEADS.ES</div>
        ${topics.length ? topics.slice(0, 4).map((t) => `<div style="font-size:11px;margin-bottom:4px;"><a href="${esc(safeHttpUrl(t.link))}" target="_blank" rel="noopener noreferrer" style="color:#7dd3fc;">${esc(t.title)}</a> <span class="text-muted">(${esc(t.publishedAt)})</span></div>`).join('') : '<div class="text-muted" style="font-size:11px;">Pulsa Sync bogleheads.es para cargar el foro y guías.</div>'}
      </div>
    </div>
  `;
}
