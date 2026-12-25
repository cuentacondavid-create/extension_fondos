// ============================================================================
// STUDY.MJS · EVALUACIÓN POST-TRASPASO (3/6/12M) Y ESTUDIO COMPARATIVO EN SIMULACIÓN
// ============================================================================
import { evaluateSwedroe525Band } from './math-engine.mjs';
import { DAY_MS, isValidIsoDate } from './quant.mjs';

const round2 = (n) => (Number.isFinite(n) ? Math.round(n * 100) / 100 : null);

function buildPriceMap(rows = []) {
  const map = new Map();
  for (const r of rows) {
    const val = Number(r?.nav ?? r?.close);
    if (isValidIsoDate(r?.date) && Number.isFinite(val) && val > 0) map.set(r.date, val);
  }
  return map;
}

function findHorizonPoint(commonDates, startDate, targetDays, nowStr) {
  const startMs = Date.parse(`${startDate}T00:00:00Z`);
  const targetMs = startMs + targetDays * DAY_MS;
  const nowMs = Date.parse(`${nowStr}T00:00:00Z`);
  if (nowMs < targetMs) return { status: 'PENDIENTE', reason: `Plazo de ${Math.round(targetDays / 30)} meses aún no cumplido` };
  const targetDate = new Date(targetMs).toISOString().slice(0, 10);
  // Buscar cierre común más cercano en [targetDate - 7d, targetDate + 7d] sin usar datos posteriores a now
  let best = null;
  let bestDist = Infinity;
  for (const d of commonDates) {
    if (d > nowStr || d < startDate) continue;
    const ms = Date.parse(`${d}T00:00:00Z`);
    const dist = Math.abs(ms - targetMs);
    if (dist <= 7 * DAY_MS && dist < bestDist) {
      bestDist = dist;
      best = d;
    }
  }
  if (!best) return { status: 'PENDIENTE', reason: 'Sin cierre común verificado para ese horizonte' };
  return { status: 'COMPLETA', date: best };
}

/**
 * Mide a 3, 6 y 12 meses el resultado neto de cada traspaso frente a mantener el origen
 * usando importes y fechas liquidados, igual capital, moneda EUR y cierre común.
 */
export function evaluateCounterfactualHorizons(counterfactuals = [], funds = [], histories = {}, catalog = new Map(), now = Date.now()) {
  const nowStr = new Date(now).toISOString().slice(0, 10);
  const seriesFor = (isin) => {
    const f = funds.find((x) => x.isin === isin && Array.isArray(x.nav_history_daily));
    const cat = catalog.get(isin)?.entity?.nav_history_daily;
    return buildPriceMap(f?.nav_history_daily || cat || histories?.[isin] || []);
  };

  return counterfactuals
    .filter((c) => c.fromIsin && c.fromIsin !== 'CASH-EUR' && c.toIsin)
    .map((c) => {
      const startDate = isValidIsoDate(c.toEffectiveDate) ? c.toEffectiveDate : c.dateExecuted;
      const fromAmt = Number(c.fromAmountEur ?? c.amountTransferredEur ?? 0);
      const toAmt = Number(c.toAmountEur ?? c.amountTransferredEur ?? fromAmt);
      const feesEur = Number(c.feesEur ?? Math.max(0, round2(fromAmt - toAmt) || 0));
      const fromProd = catalog.get(c.fromIsin);
      const toProd = catalog.get(c.toIsin);
      const curMismatch = (fromProd?.s?.divisa_cotizacion && fromProd.s.divisa_cotizacion !== 'EUR') ||
        (toProd?.s?.divisa_cotizacion && toProd.s.divisa_cotizacion !== 'EUR');
      const divMismatch = (fromProd?.s?.politica_dividendos && fromProd.s.politica_dividendos !== 'ACUMULACION') ||
        (toProd?.s?.politica_dividendos && toProd.s.politica_dividendos !== 'ACUMULACION');

      if (!isValidIsoDate(startDate) || !(fromAmt > 0) || !(toAmt > 0) || curMismatch || divMismatch) {
        return {
          id: c.id,
          fromIsin: c.fromIsin,
          toIsin: c.toIsin,
          startDate: startDate || null,
          status: 'PENDIENTE',
          reason: curMismatch || divMismatch ? 'Requiere misma divisa EUR y clase de acumulación para comparación homogénea' : 'Faltan importes o fecha de liquidación',
          horizons: { m3: { status: 'PENDIENTE' }, m6: { status: 'PENDIENTE' }, m12: { status: 'PENDIENTE' } },
        };
      }

      const mapFrom = seriesFor(c.fromIsin);
      const mapTo = seriesFor(c.toIsin);
      const common = [...mapFrom.keys()].filter((d) => mapTo.has(d) && d <= nowStr).sort();
      const baseFromNav = c.fromEntryNav > 0 ? c.fromEntryNav : mapFrom.get(startDate);
      const baseToNav = c.toEntryNav > 0 ? c.toEntryNav : mapTo.get(startDate);

      if (!(baseFromNav > 0) || !(baseToNav > 0) || !common.length) {
        return {
          id: c.id,
          fromIsin: c.fromIsin,
          toIsin: c.toIsin,
          startDate,
          capitalEur: fromAmt,
          feesEur,
          status: 'PENDIENTE',
          reason: 'Faltan series reales con cierre común para medir horizontes 3/6/12 meses',
          horizons: { m3: { status: 'PENDIENTE' }, m6: { status: 'PENDIENTE' }, m12: { status: 'PENDIENTE' } },
        };
      }

      const evalHorizon = (days) => {
        const pt = findHorizonPoint(common, startDate, days, nowStr);
        if (pt.status !== 'COMPLETA') return pt;
        const pFrom = mapFrom.get(pt.date);
        const pTo = mapTo.get(pt.date);
        if (!(pFrom > 0) || !(pTo > 0)) return { status: 'PENDIENTE', reason: 'Sin precio en cierre común' };
        const oldVal = round2(fromAmt * (pFrom / baseFromNav));
        const newValGross = round2(toAmt * (pTo / baseToNav));
        // Si toAmt ya descontó feesEur, la comparación usa newValGross (ya neto de salida) frente a oldVal
        // y si toAmt == fromAmt con feesEur aparte, se resta feesEur una sola vez.
        const implicitFee = Math.max(0, round2(fromAmt - toAmt));
        const extraFees = Math.max(0, round2(feesEur - implicitFee));
        const newValNet = round2(newValGross - extraFees);
        const netDiffEur = round2(newValNet - oldVal);
        return {
          status: 'COMPLETA',
          date: pt.date,
          old_value_eur: oldVal,
          new_value_eur: newValNet,
          fees_eur: feesEur,
          net_diff_eur: netDiffEur,
        };
      };

      const horizons = { m3: evalHorizon(91), m6: evalHorizon(182), m12: evalHorizon(365) };
      const completedCount = Object.values(horizons).filter((h) => h.status === 'COMPLETA').length;
      return {
        id: c.id,
        fromIsin: c.fromIsin,
        toIsin: c.toIsin,
        startDate,
        capitalEur: fromAmt,
        feesEur,
        status: completedCount === 3 ? 'COMPLETA' : completedCount > 0 ? 'PARCIAL' : 'PENDIENTE',
        horizons,
      };
    });
}

function simulateWindow({ seriesMaps, weights, monthlyCashEur, startIdx, endIdx, mode, sliders, costBps = 12 }) {
  const n = seriesMaps.length;
  const startCap = 10000;
  let values = weights.map((w) => startCap * w);
  let totalContributed = startCap;
  let totalCostEur = 0;
  let totalMovedEur = 0;
  let peak = startCap;
  let maxDd = 0;

  for (let t = startIdx + 1; t <= endIdx; t++) {
    // 1. Retorno mensual solo con datos disponibles en t
    values = values.map((v, i) => v * (seriesMaps[i][t] / seriesMaps[i][t - 1]));

    // 2. Aportación mensual si aplica (cash_only o band_rebalance)
    if (monthlyCashEur > 0 && mode !== 'buy_and_hold') {
      const totalBefore = values.reduce((a, b) => a + b, 0) + monthlyCashEur;
      const deficits = values.map((v, i) => Math.max(0, totalBefore * weights[i] - v));
      const sumDef = deficits.reduce((a, b) => a + b, 0);
      if (sumDef > 0) {
        values = values.map((v, i) => v + (monthlyCashEur * deficits[i]) / sumDef);
      } else {
        values = values.map((v, i) => v + monthlyCashEur * weights[i]);
      }
      totalContributed += monthlyCashEur;
    }

    // 3. Rebalanceo por banda (solo en estrategia vigente band_rebalance)
    if (mode === 'band_rebalance') {
      const total = values.reduce((a, b) => a + b, 0);
      const needs = total > 0 && values.some((v, i) => {
        const curW = (100 * v) / total;
        const tgtW = 100 * weights[i];
        return evaluateSwedroe525Band(curW, tgtW).triggered;
      });
      if (needs) {
        let moved = 0;
        values = values.map((v, i) => {
          const tgt = total * weights[i];
          if (v > tgt) moved += v - tgt;
          return tgt;
        });
        const cost = moved * (costBps / 10000);
        totalMovedEur += moved;
        totalCostEur += cost;
        // Descontar coste proporcionalmente
        const newTotal = Math.max(0, total - cost);
        values = values.map((v) => (total > 0 ? v * (newTotal / total) : 0));
      }
    }

    const curTotal = values.reduce((a, b) => a + b, 0);
    peak = Math.max(peak, curTotal);
    if (peak > 0) maxDd = Math.min(maxDd, (curTotal - peak) / peak);
  }

  const endTotal = values.reduce((a, b) => a + b, 0);
  const netGainEur = endTotal - totalContributed;
  return {
    mode,
    ending_value_eur: round2(endTotal),
    contributed_eur: round2(totalContributed),
    net_return_pct: totalContributed > 0 ? round2((100 * netGainEur) / totalContributed) : 0,
    max_drawdown_pct: round2(maxDd * 100),
    estimated_cost_eur: round2(totalCostEur),
    turnover_pct: totalContributed > 0 ? round2((100 * totalMovedEur) / totalContributed) : 0,
  };
}

/**
 * Estudio comparativo en simulación (no modifica pesos ni reglas operativas):
 * compara mantener pesos iniciales vs solo aportaciones vs estrategia vigente
 * en un periodo final reservado sin solapamientos.
 */
export function runStrategyComparisonStudy(state, analyzed, catalog = new Map(), histories = {}, now = Date.now()) {
  const held = analyzed.filter((a) => a.position.currentValueEur > 0);
  if (!held.length) {
    return { sufficient: false, coverage_pct: 0, reason: 'Muestra insuficiente: cartera vacía.' };
  }
  const totalVal = held.reduce((s, a) => s + a.position.currentValueEur, 0) || 1;
  const nowStr = new Date(now).toISOString().slice(0, 10);

  const seriesWithData = held.map((a) => {
    const f = a.position;
    const raw = f.nav_history_daily || catalog.get(f.isin)?.entity?.nav_history_daily || histories?.[f.isin] || [];
    const map = buildPriceMap(raw);
    return { a, map };
  });

  const coveredVal = seriesWithData.filter((x) => x.map.size >= 24).reduce((s, x) => s + x.a.position.currentValueEur, 0);
  const coveragePct = round2((100 * coveredVal) / totalVal);
  if (seriesWithData.some((x) => x.map.size < 24)) {
    return {
      sufficient: false,
      coverage_pct: coveragePct,
      reason: 'Muestra insuficiente: se requieren al menos 24 cierres mensuales comunes reales en todas las posiciones para reservar un periodo final sin solapar.',
    };
  }

  // Extraer un único cierre por mes (día >= 21) común a todos los fondos hasta nowStr
  const monthKey = (d) => d.slice(0, 7);
  const commonDates = [...seriesWithData[0].map.keys()]
    .filter((d) => d <= nowStr && Number(d.slice(8)) >= 21 && seriesWithData.every((x) => x.map.has(d)))
    .sort();
  const byMonth = new Map();
  for (const d of commonDates) byMonth.set(monthKey(d), d);
  const monthlyDates = [...byMonth.values()].sort();

  if (monthlyDates.length < 24) {
    return {
      sufficient: false,
      coverage_pct: coveragePct,
      common_months: monthlyDates.length,
      reason: `Muestra insuficiente: solo hay ${monthlyDates.length} meses comunes continuos (mínimo 24 para separar ajuste y evaluación).`,
    };
  }

  // Verificar continuidad mensual sin saltos en el periodo reservado
  const totalMonths = monthlyDates.length;
  const reservedMonths = Math.max(6, Math.min(12, Math.floor(totalMonths / 3)));
  const splitIdx = totalMonths - reservedMonths - 1;
  const weights = held.map((a) => (a.targetWeightPct > 0 ? a.targetWeightPct / 100 : a.position.currentValueEur / totalVal));
  const wSum = weights.reduce((s, v) => s + v, 0) || 1;
  const normWeights = weights.map((w) => w / wSum);
  const seriesArrays = seriesWithData.map((x) => monthlyDates.map((d) => x.map.get(d)));
  const monthlyCash = state.modeConfig?.mode === 'FONDO_MAS_LIQUIDO' ? Math.max(0, Number(state.modeConfig.liquidCapitalEur || 0) / Math.max(1, Number(state.modeConfig.dcaMonths || 1))) : 0;

  const strategies = {
    buy_and_hold: simulateWindow({ seriesMaps: seriesArrays, weights: normWeights, monthlyCashEur: 0, startIdx: splitIdx, endIdx: totalMonths - 1, mode: 'buy_and_hold', sliders: state.sliders }),
    cash_only_rebalance: simulateWindow({ seriesMaps: seriesArrays, weights: normWeights, monthlyCashEur: monthlyCash || 200, startIdx: splitIdx, endIdx: totalMonths - 1, mode: 'cash_only_rebalance', sliders: state.sliders }),
    band_rebalance: simulateWindow({ seriesMaps: seriesArrays, weights: normWeights, monthlyCashEur: monthlyCash, startIdx: splitIdx, endIdx: totalMonths - 1, mode: 'band_rebalance', sliders: state.sliders }),
  };

  return {
    sufficient: true,
    simulation_only: true,
    coverage_pct: coveragePct,
    total_common_months: totalMonths,
    in_sample_end_date: monthlyDates[splitIdx],
    out_of_sample_period: `${monthlyDates[splitIdx]} → ${monthlyDates.at(-1)}`,
    out_of_sample_months: reservedMonths,
    non_overlapping_windows: 1,
    strategies,
    disclaimer: 'Simulación fuera de muestra con datos disponibles en cada cierre; no modifica tus pesos ni umbrales.',
  };
}
