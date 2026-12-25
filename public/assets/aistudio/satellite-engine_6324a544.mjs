// ============================================================================
// SATELLITE-ENGINE.MJS · NÚCLEO-SATÉLITE, MOMENTUM/SMA200, Z-SCORE, CAPEX/FLUJOS,
// VETO SATURACIÓN, INTERVALO DE COMPRA Y VIGILANCIA DE SALIDA / DIVIDENDOS
// ============================================================================
import { calculateSpanishIrpfTax, clamp } from './math-engine.mjs';
import { CANDIDATE_FUNDS, DEFAULT_SATELLITE_CONFIG, SATELLITE_UNIVERSE } from './config-seed.mjs';
import { DAY_MS, evaluateTransferEligibility, isEtfProduct, isValidIsoDate, madridDate } from './quant.mjs';

const finite = Number.isFinite;
const round2 = (n) => (finite(n) ? Math.round(n * 100) / 100 : null);
const round4 = (n) => (finite(n) ? Math.round(n * 10000) / 10000 : null);
const mean = (arr) => arr.reduce((s, v) => s + v, 0) / arr.length;

function normalizePrices(raw = [], todayStr) {
  if (!Array.isArray(raw)) return [];
  const byDate = new Map();
  for (const r of raw) {
    const close = Number(r?.close ?? r?.nav);
    const adjClose = Number(r?.adjClose ?? close);
    if (!isValidIsoDate(r?.date) || r.date > todayStr || !finite(close) || !(close > 0)) continue;
    byDate.set(r.date, {
      date: r.date,
      close,
      adjClose: finite(adjClose) && adjClose > 0 ? adjClose : close,
    });
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * Estrategia 1: Momentum Compuesto M_i = (R_3m + R_6m + R_12m) / 3 y filtro SMA_200.
 */
export function computeMomentumAndTrend(rawPrices = [], cfg = {}, now = Date.now()) {
  const todayStr = madridDate(new Date(now));
  const rows = normalizePrices(rawPrices, todayStr);
  if (!rows.length) {
    return {
      available: false,
      sessions: 0,
      latestPrice: null,
      latestDate: null,
      sma20: null,
      sma50: null,
      sma200: null,
      passesSma200: null,
      distSma200Pct: null,
      r3mPct: null,
      r6mPct: null,
      r12mPct: null,
      r12m1mPct: null,
      momentumPct: null,
      reason: 'Sin serie diaria suficiente',
    };
  }

  const last = rows.at(-1);
  const closes = rows.map((r) => r.close);
  const trs = rows.map((r) => r.adjClose);
  const n = rows.length;

  const sma = (win) => (n >= win ? round4(mean(closes.slice(-win))) : null);
  const sma20 = sma(20);
  const sma50 = sma(50);
  const sma200 = sma(200);
  const ret = (lookback, offset = 0) => {
    if (n <= lookback + offset) return null;
    const pEnd = trs[n - 1 - offset];
    const pStart = trs[n - 1 - lookback];
    return pStart > 0 ? (pEnd / pStart) - 1 : null;
  };

  const r3m = ret(63);
  const r6m = ret(126);
  const r12m = ret(252);
  const r12m1m = ret(252, 21);

  let momentum = null;
  if (cfg.excludeLastMonthInMomentum) {
    momentum = r12m1m;
  } else if (r3m != null && r6m != null && r12m != null) {
    momentum = (r3m + r6m + r12m) / 3;
  }

  const passesSma200 = sma200 != null ? last.close > sma200 : null;
  const distSma200Pct = sma200 > 0 ? round2((100 * (last.close - sma200)) / sma200) : null;

  return {
    available: n >= 200,
    sessions: n,
    latestPrice: round4(last.close),
    latestDate: last.date,
    sma20,
    sma50,
    sma200,
    passesSma200,
    distSma200Pct,
    r3mPct: r3m != null ? round2(r3m * 100) : null,
    r6mPct: r6m != null ? round2(r6m * 100) : null,
    r12mPct: r12m != null ? round2(r12m * 100) : null,
    r12m1mPct: r12m1m != null ? round2(r12m1m * 100) : null,
    momentumPct: momentum != null ? round2(momentum * 100) : null,
    reason: n < 200 ? `Solo ${n} sesiones (mínimo 200 para SMA200)` : momentum == null ? `Faltan 253 sesiones para M_i (${n})` : null,
  };
}

/**
 * Estrategia 2: Valoración extrema contrarian Z-Score y filtro anti-trampa de valor.
 */
export function evaluateContrarian(valuation = null, r3mPct = null) {
  if (!valuation || !finite(valuation.current) || !finite(valuation.histMean) || !(valuation.histStd > 0)) {
    return { status: 'PENDIENTE', zScore: null, undervalued: false, overvaluedTrim: false, antiTrapPassed: null, reason: 'Sin múltiplos históricos (CAPE / PE / PB / DY)' };
  }
  const higherIsCheaper = valuation.metric === 'DY';
  const rawZ = higherIsCheaper
    ? (valuation.histMean - valuation.current) / valuation.histStd
    : (valuation.current - valuation.histMean) / valuation.histStd;
  const zScore = round2(rawZ);
  const r3m = r3mPct ?? valuation.r3mPct ?? null;
  const epsRev = valuation.epsRevisionsPct ?? null;
  const momentumNotFalling = r3m != null ? r3m > -2 : null;
  const epsNotNeg = epsRev != null ? epsRev >= 0 : null;
  const antiTrapPassed = (momentumNotFalling === false || epsNotNeg === false)
    ? false
    : (momentumNotFalling === true || epsNotNeg === true) ? true : null;

  return {
    status: 'DISPONIBLE',
    metric: valuation.metric || 'CAPE',
    current: round2(valuation.current),
    histMean: round2(valuation.histMean),
    zScore,
    undervalued: zScore < -1.0 && antiTrapPassed !== false,
    overvaluedTrim: zScore >= 0,
    antiTrapPassed,
    reason: zScore < -1.0
      ? (antiTrapPassed === false ? `Barato (Z=${zScore}) pero trampa de valor activa` : `Infravalorado estadísticamente (Z=${zScore})`)
      : zScore >= 0 ? `Z=${zScore} (>= 0: reversión completada)` : `Z=${zScore} (neutro)`,
  };
}

/**
 * Estrategia 3: Rastreo de Capex corporativo (YoY) y flujos netos institucionales.
 */
export function evaluateCapexAndFlows(signals = {}) {
  const capexYoYPct = finite(signals.capexYoYPct) ? round2(signals.capexYoYPct) : null;
  let netFlowWeeksPositive = finite(signals.netFlowWeeksPositive) ? signals.netFlowWeeksPositive : null;
  let latestNetFlowEur = finite(signals.latestNetFlowEur) ? round2(signals.latestNetFlowEur) : null;

  // Si llegan series de shares + nav, calcular Flujo Neto_t = (Shares_t - Shares_{t-1}) * NAV_t
  if (Array.isArray(signals.sharesHistory) && signals.sharesHistory.length >= 2) {
    const flows = [];
    for (let i = 1; i < signals.sharesHistory.length; i++) {
      const prev = signals.sharesHistory[i - 1];
      const cur = signals.sharesHistory[i];
      if (finite(cur.shares) && finite(prev.shares) && finite(cur.nav) && cur.nav > 0) {
        flows.push((cur.shares - prev.shares) * cur.nav);
      }
    }
    if (flows.length) {
      latestNetFlowEur = round2(flows.at(-1));
      let streak = 0;
      for (let i = flows.length - 1; i >= 0 && flows[i] > 0; i--) streak++;
      netFlowWeeksPositive = streak;
    }
  }

  const capexAccelerating = capexYoYPct != null && capexYoYPct >= 10;
  const flowsSustained = netFlowWeeksPositive != null && netFlowWeeksPositive >= 4;
  return {
    available: capexYoYPct != null || netFlowWeeksPositive != null,
    capexYoYPct,
    capexAccelerating,
    netFlowWeeksPositive,
    latestNetFlowEur,
    flowsSustained,
    earlySignal: capexAccelerating || flowsSustained,
    reason: [
      capexYoYPct != null ? `Capex YoY: ${capexYoYPct >= 0 ? '+' : ''}${capexYoYPct}%` : null,
      netFlowWeeksPositive != null ? `Flujos positivos: ${netFlowWeeksPositive} sem.` : null,
    ].filter(Boolean).join(' · ') || 'Pendiente de datos Capex / flujos institucionales',
  };
}

/**
 * Estrategia 4: Filtro de Saturación (Veto si se activan >= 2 banderas rojas).
 */
export function evaluateSaturationVeto(inputs = {}, priceChange12mPct = null) {
  const flags = [];
  const p12 = priceChange12mPct ?? inputs.priceChange12mPct ?? null;
  const eps12 = finite(inputs.epsGrowthFwd12mPct) ? inputs.epsGrowthFwd12mPct : null;
  const launches = finite(inputs.newLaunches6_12m) ? inputs.newLaunches6_12m : null;
  const mediaZ = finite(inputs.mediaZScore) ? inputs.mediaZScore : null;

  if (launches != null && launches >= 3) {
    flags.push(`Avalancha de lanzamientos (${launches} vehículos nuevos en 6–12m)`);
  }
  if (p12 != null && eps12 != null && (p12 - eps12 >= 25 || (p12 > 15 && eps12 <= 0))) {
    flags.push(`Expansión pura de múltiplos (P +${round2(p12)}% vs EPS ${eps12 >= 0 ? '+' : ''}${round2(eps12)}%)`);
  }
  if (mediaZ != null && mediaZ > 2.0) {
    flags.push(`Euforia mediática (+${round2(mediaZ)}σ sobre media 12m)`);
  }

  const measuredCount = [launches != null, p12 != null && eps12 != null, mediaZ != null].filter(Boolean).length;
  return {
    vetoed: flags.length >= 2,
    flagsCount: flags.length,
    flags,
    measuredCriteria: measuredCount,
    status: measuredCount === 0 ? 'PENDIENTE' : measuredCount < 3 ? 'PARCIAL' : 'COMPLETA',
  };
}

/**
 * Vigilancia de sostenibilidad y recorte/suspensión de dividendos.
 */
export function evaluateDividendHealth(fund = {}, feedData = {}, cfg = {}, now = Date.now()) {
  const rawIncome = feedData.income || fund.income || null;
  const isAccName = /\b(?:acc|acumulaci[oó]n)\b/i.test(fund.name || '');
  const isDistName = !isAccName && /\b(?:dist|dis|reparto)\b/i.test(fund.name || '');
  const isDist = rawIncome === 'Distribution' || (rawIncome !== 'Accumulation' && isDistName);
  if (!isDist && (rawIncome === 'Accumulation' || isAccName)) {
    return {
      policy: 'ACUMULACION',
      status: 'OK',
      alert: false,
      summary: 'Clase de acumulación: reinvierte dividendos internamente en el VL.',
    };
  }

  const todayStr = madridDate(new Date(now));
  const divs = (feedData.dividends || [])
    .filter((d) => isValidIsoDate(d?.date) && d.date <= todayStr && finite(d.amount) && d.amount > 0)
    .sort((a, b) => a.date.localeCompare(b.date));

  if (!divs.length) {
    return {
      policy: isDist ? 'REPARTO' : 'DESCONOCIDA',
      status: isDist ? 'PENDIENTE' : 'OK',
      alert: false,
      summary: isDist ? 'Clase de reparto sin historial de pagos descargado todavía.' : 'Sin reparto de dividendos detectado.',
    };
  }

  const nowMs = Date.parse(`${todayStr}T00:00:00Z`);
  const ttmStart = nowMs - 365 * DAY_MS;
  const prevStart = nowMs - 730 * DAY_MS;
  const calTtmDiv = round4(divs.filter((d) => Date.parse(`${d.date}T00:00:00Z`) > ttmStart).reduce((s, d) => s + d.amount, 0));
  const calPrevTtmDiv = round4(divs.filter((d) => {
    const ms = Date.parse(`${d.date}T00:00:00Z`);
    return ms > prevStart && ms <= ttmStart;
  }).reduce((s, d) => s + d.amount, 0));

  const intervals = [];
  for (let i = 1; i < divs.length; i++) {
    const days = (Date.parse(`${divs[i].date}T00:00:00Z`) - Date.parse(`${divs[i - 1].date}T00:00:00Z`)) / DAY_MS;
    if (days > 10) intervals.push(days);
  }
  const avgIntervalDays = intervals.length >= 2 ? Math.round(mean(intervals.slice(-4))) : null;
  const lastDivDate = divs.at(-1).date;
  const daysSinceLast = Math.round((nowMs - Date.parse(`${lastDivDate}T00:00:00Z`)) / DAY_MS);
  const dropThr = Number(cfg.dividendDropThresholdPct ?? 10);
  const overdueFactor = Number(cfg.dividendOverdueFactor ?? 1.6);

  const overdue = Boolean(avgIntervalDays && daysSinceLast > avgIntervalDays * overdueFactor);
  const suspended = calPrevTtmDiv > 0 && calTtmDiv === 0;
  const paymentsPerYear = avgIntervalDays ? Math.max(1, Math.round(365 / avgIntervalDays)) : null;

  // Evita falsos recortes por desfases de pocos días ex-dividendo comparando K vs K pagos cuando no hay retraso
  const useExactCycle = Boolean(!overdue && !suspended && paymentsPerYear && divs.length >= 2 * paymentsPerYear);
  const ttmDiv = useExactCycle
    ? round4(divs.slice(-paymentsPerYear).reduce((s, d) => s + d.amount, 0))
    : calTtmDiv;
  const prevTtmDiv = useExactCycle
    ? round4(divs.slice(-2 * paymentsPerYear, -paymentsPerYear).reduce((s, d) => s + d.amount, 0))
    : calPrevTtmDiv;

  const divChangeYoYPct = prevTtmDiv > 0 ? round2((100 * (ttmDiv - prevTtmDiv)) / prevTtmDiv) : null;
  const cut = divChangeYoYPct != null && divChangeYoYPct <= -dropThr;
  const highPayout = finite(feedData.epsPayoutPct) && feedData.epsPayoutPct > 95;
  const latestPrice = feedData.prices?.at(-1)?.close ?? fund.navCurrent ?? null;
  const ttmYieldPct = latestPrice > 0 && ttmDiv > 0 ? round2((100 * ttmDiv) / latestPrice) : null;

  const reasons = [];
  if (suspended) reasons.push('Sin pagos en los últimos 12 meses tras haber repartido el año previo');
  else if (overdue) reasons.push(`Retraso anormal de dividendo (${daysSinceLast} días desde el último vs media de ${avgIntervalDays} días)`);
  if (cut) reasons.push(`Recorte de dividendo TTM (${divChangeYoYPct}% YoY: ${ttmDiv} frente a ${prevTtmDiv})`);
  if (highPayout) reasons.push(`Payout elevado (${feedData.epsPayoutPct}%): riesgo de recorte`);

  return {
    policy: 'REPARTO',
    status: suspended || overdue || cut ? 'ALERTA_DIVIDENDO' : highPayout ? 'VIGILAR' : 'OK',
    alert: suspended || overdue || cut,
    ttmDiv,
    prevTtmDiv,
    divChangeYoYPct,
    ttmYieldPct,
    lastDivDate,
    daysSinceLast,
    avgIntervalDays,
    reasons,
    summary: reasons.join(' · ') || `Dividendos estables (${divs.length} pagos · último ${lastDivDate}${ttmYieldPct != null ? ` · Yield ${ttmYieldPct}%` : ''})`,
  };
}

function resolvePreferredVehicle(item, catalog, stateFunds, modeConfig, now) {
  const eqIsin = item.equivalentFundIsin || (item.vehicle === 'FONDO' ? item.isin : null);
  const eqCand = eqIsin ? [...CANDIDATE_FUNDS, ...SATELLITE_UNIVERSE].find((c) => c.isin === eqIsin) : null;
  const eqProd = eqIsin ? catalog.get(eqIsin) : null;
  const heldTransferable = stateFunds.some((f) =>
    evaluateTransferEligibility({ fund: f, product: catalog.get(f.isin), now, modeConfig }).allowedSource
  );
  if (eqIsin && item.vehicle === 'ETF') {
    return {
      actionType: heldTransferable ? 'TRASPASO_FONDO' : 'ADQUISICION_FONDO',
      recommendedIsin: eqIsin,
      recommendedName: eqProd?.name || eqCand?.name || item.name,
      vehicle: 'FONDO',
      taxDeferred: true,
      fiscalNote: `Prioriza el fondo UCITS equivalente (${eqIsin}) sobre el ETF (${item.isin}) para diferir IRPF (art. 94 LIRPF).`,
    };
  }
  if (item.vehicle === 'FONDO') {
    return {
      actionType: heldTransferable ? 'TRASPASO_FONDO' : 'ADQUISICION_FONDO',
      recommendedIsin: item.isin,
      recommendedName: item.name,
      vehicle: 'FONDO',
      taxDeferred: true,
      fiscalNote: 'Fondo UCITS traspasable (diferimiento fiscal art. 94 LIRPF en MyInvestor si está confirmado).',
    };
  }
  return {
    actionType: 'COMPRA_ETF',
    recommendedIsin: item.isin,
    recommendedName: item.name,
    vehicle: 'ETF',
    taxDeferred: false,
    fiscalNote: 'Sin fondo traspasable equivalente en catálogo: vehículo ETF (rotaciones futuras sujetas a IRPF y spread).',
  };
}

function buildPurchaseInterval(trend, contrarian, vehicleObj, cfg, suggestedEur, now = Date.now()) {
  const days = Number(cfg.buyIntervalDays || 14);
  const today = new Date(now);
  const nextMonthEnd = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth() + 1, 0)).toISOString().slice(0, 10);
  const etfValidUntil = madridDate(new Date(now + days * DAY_MS));

  if (vehicleObj.vehicle === 'FONDO') {
    return {
      type: 'NAV_CIERRE',
      priceRangeEur: null,
      cadence: `Orden por importe (VL de cierre D / D+1) mientras P_t > SMA200. Revisión mensual (${nextMonthEnd}).`,
      tranches: suggestedEur > 1000 ? `2 tramos de ${round2(suggestedEur / 2)} € cada ${days} días` : `1 aportación/traspaso de ${suggestedEur} €`,
      validUntil: nextMonthEnd,
    };
  }

  const p = trend?.latestPrice;
  const sma20 = trend?.sma20;
  const sma200 = trend?.sma200;
  if (!(p > 0)) {
    return {
      type: 'PENDIENTE_PRECIO',
      priceRangeEur: null,
      cadence: `Pendiente de cotización diaria para calcular intervalo límite (${days} días).`,
      tranches: 'Sincroniza datos de mercado primero',
      validUntil: nextMonthEnd,
    };
  }
  const lowRaw = sma20 > 0 ? Math.min(sma20 * 0.995, p * 0.985) : p * 0.985;
  const lowFloor = contrarian?.undervalued ? p * 0.96 : (sma200 > 0 ? Math.max(sma200 * 1.002, lowRaw) : lowRaw);
  const low = round2(Math.min(lowFloor, p));
  const high = round2(Math.max(p * 1.01, sma20 ? sma20 * 1.005 : p * 1.01));
  const cur = trend.priceCurrency || 'EUR';
  return {
    type: 'LIMITE_ETF',
    priceRange: [low, high],
    priceRangeEur: [low, high],
    currency: cur,
    cadence: `Orden limitada entre ${low} y ${high} ${cur} (${trend.latestDate ? 'ref. ' + trend.latestDate : 'último cierre'}). Vigencia ${days} días; cancelar si rompe SMA200 (${sma200 ?? '—'} ${cur}).`,
    tranches: suggestedEur > 1200 ? `2 tramos de ${round2(suggestedEur / 2)} € cada ${days} días` : `1 compra de ${suggestedEur} €`,
    validUntil: etfValidUntil,
  };
}

/**
 * Motor integral Núcleo-Satélite:
 * 1) Evalúa candidatos de adquisición (Momentum/SMA200 + Contrarian + Capex/Flujos - Veto Saturación)
 *    con vehículo preferente (fondo traspasable vs ETF) e intervalo de compra.
 * 2) Vigila cada posición en cartera para recomendar venta/traspaso ante deterioro de valor o dividendos.
 */
export function evaluateCoreSatellite(state, analyzed = [], catalog = new Map(), satelliteFeed = {}, now = Date.now()) {
  const cfg = { ...DEFAULT_SATELLITE_CONFIG, ...(state.modeConfig?.satelliteConfig || {}) };
  const byIsin = satelliteFeed?.instruments || {};
  const totalValueEur = analyzed.reduce((s, a) => s + Math.max(0, a.position.currentValueEur || 0), 0);
  const liquidEur = state.modeConfig?.mode === 'FONDO_MAS_LIQUIDO' ? Math.max(0, Number(state.modeConfig.liquidCapitalEur || 0)) : 0;
  const totalCapital = totalValueEur + liquidEur;

  // 1. Reparto actual Núcleo vs Satélite
  const satUniverseIsins = new Set(SATELLITE_UNIVERSE.filter((u) => u.block === 'SATELITE').map((u) => u.isin));
  const satCurrentEur = analyzed
    .filter((a) => a.position.portfolioBlock === 'SATELITE' || satUniverseIsins.has(a.position.isin))
    .reduce((s, a) => s + Math.max(0, a.position.currentValueEur || 0), 0);
  const coreCurrentEur = Math.max(0, totalValueEur - satCurrentEur);
  const satCurrentPct = totalCapital > 0 ? round2((100 * satCurrentEur) / totalCapital) : 0;
  const coreCurrentPct = totalCapital > 0 ? round2((100 * coreCurrentEur) / totalCapital) : 0;
  const satBudgetEur = round2(Math.max(0, (totalCapital * (cfg.satelliteTargetPct / 100)) - satCurrentEur));

  // 2. Evaluar universo de candidatos (Satélite + equivalentes)
  const evaluatedUniverse = SATELLITE_UNIVERSE.filter((u) => u.block !== 'REFUGIO').map((item) => {
    const feed = byIsin[item.isin] || {};
    const prices = feed.prices || catalog.get(item.isin)?.entity?.nav_history_daily || state.weeklyReview?.histories?.[item.isin] || [];
    const trend = computeMomentumAndTrend(prices, cfg, now);
    trend.priceCurrency = feed.priceCurrency || item.currency || 'EUR';
    const contrarian = evaluateContrarian(feed.valuation, trend.r3mPct);
    const capexFlows = evaluateCapexAndFlows(feed);
    const saturation = evaluateSaturationVeto(feed.saturation || {}, trend.r12mPct);
    const dividend = evaluateDividendHealth(item, { ...feed, prices }, cfg, now);

    // Señal combinada de entrada:
    // - Momentum válido: P_t > SMA200 y M_i > 0
    // - O Contrarian válido: Z < -1.0 sin trampa de valor
    // - Bonus Capex / Flujos positivos
    const momentumQualified = trend.passesSma200 === true && trend.momentumPct != null && trend.momentumPct > 0;
    const contrarianQualified = contrarian.undervalued === true;
    const capexQualified = capexFlows.earlySignal && trend.passesSma200 !== false;
    const compositeRank = (trend.momentumPct ?? -999) + (contrarianQualified ? 8 : 0) + (capexFlows.earlySignal ? 5 : 0);

    return {
      item,
      trend,
      contrarian,
      capexFlows,
      saturation,
      dividend,
      momentumQualified,
      contrarianQualified,
      capexQualified,
      compositeRank,
      sourceInfo: feed.source || (prices.length ? 'Histórico local' : 'Pendiente de sincronización'),
      fetchedAt: feed.fetchedAt || null,
    };
  });

  const vetoedCandidates = evaluatedUniverse
    .filter((e) => e.saturation.vetoed)
    .map((e) => ({
      isin: e.item.isin,
      name: e.item.shortName || e.item.name,
      flags: e.saturation.flags,
      flagsCount: e.saturation.flagsCount,
      reason: `Vetado por saturación (${e.saturation.flagsCount}/3 banderas rojas): ${e.saturation.flags.join(' · ')}`,
    }));

  const themeId = (e) => e.item.themeKey || e.item.equivalentFundIsin || e.item.isin;
  const dedupByTheme = (list) => {
    const byTheme = new Map();
    for (const e of list) {
      const key = themeId(e);
      const prev = byTheme.get(key);
      if (!prev || (prev.item.vehicle !== 'FONDO' && e.item.vehicle === 'FONDO')) {
        byTheme.set(key, e);
      }
    }
    return [...byTheme.values()];
  };

  const eligibleMomentum = dedupByTheme(
    evaluatedUniverse
      .filter((e) => !e.saturation.vetoed && e.momentumQualified && e.item.block === 'SATELITE')
      .sort((a, b) => b.compositeRank - a.compositeRank)
  );

  const selectedTop = eligibleMomentum.slice(0, cfg.topK);
  const takenThemes = new Set(selectedTop.map(themeId));
  const selectedContrarian = dedupByTheme(
    evaluatedUniverse.filter((e) => !e.saturation.vetoed && e.item.block === 'SATELITE' && e.contrarianQualified && !takenThemes.has(themeId(e)))
  );
  selectedContrarian.forEach((e) => takenThemes.add(themeId(e)));
  const selectedEarly = dedupByTheme(
    evaluatedUniverse.filter((e) => !e.saturation.vetoed && e.item.block === 'SATELITE' && e.capexQualified && !takenThemes.has(themeId(e)))
  );

  const finalSelected = [...selectedTop, ...selectedContrarian, ...selectedEarly];
  const perCandidateBudgetEur = round2(
    Math.max(100, (satBudgetEur > 0 ? satBudgetEur : totalCapital * (cfg.satelliteTargetPct / 100)) / Math.max(1, finalSelected.length))
  );

  const acquisitionCandidates = finalSelected.map((e, idx) => {
    const vehicleObj = resolvePreferredVehicle(e.item, catalog, state.funds || [], state.modeConfig || {}, now);
    const interval = buildPurchaseInterval(e.trend, e.contrarian, vehicleObj, cfg, perCandidateBudgetEur, now);
    const strategiesTriggered = [
      e.momentumQualified ? `Momentum M=${e.trend.momentumPct}% > SMA200 (+${e.trend.distSma200Pct}%)` : null,
      e.contrarianQualified ? `Valoración extrema (${e.contrarian.reason})` : null,
      e.capexQualified ? `Capex/Flujos (${e.capexFlows.reason})` : null,
    ].filter(Boolean);

    return {
      rank: idx + 1,
      isin: vehicleObj.recommendedIsin,
      sourceThemeIsin: e.item.isin,
      name: vehicleObj.recommendedName,
      themeLabel: e.item.themeLabel,
      secondOrderOf: e.item.secondOrderOf || null,
      block: e.item.block,
      vehicle: vehicleObj.vehicle,
      actionType: vehicleObj.actionType,
      taxDeferred: vehicleObj.taxDeferred,
      fiscalNote: vehicleObj.fiscalNote,
      suggestedEur: perCandidateBudgetEur,
      purchaseInterval: interval,
      strategiesTriggered,
      trend: e.trend,
      contrarian: e.contrarian,
      capexFlows: e.capexFlows,
      saturation: e.saturation,
      sourceInfo: e.sourceInfo,
      fetchedAt: e.fetchedAt,
    };
  });

  // 3. Vigilancia activa de posiciones en cartera (vender / traspasar por valor o dividendos)
  const topSatelliteIsins = new Set(selectedTop.map((e) => e.item.isin));
  const surveillance = (state.funds || []).filter((f) => (f.currentValueEur || 0) > 0).map((fund) => {
    const feed = byIsin[fund.isin] || {};
    const prices = feed.prices || fund.nav_history_daily || catalog.get(fund.isin)?.entity?.nav_history_daily || state.weeklyReview?.histories?.[fund.isin] || [];
    const trend = computeMomentumAndTrend(prices, cfg, now);
    trend.priceCurrency = feed.priceCurrency || fund.purchaseCurrency || 'EUR';
    const contrarian = evaluateContrarian(feed.valuation, trend.r3mPct);
    const saturation = evaluateSaturationVeto(feed.saturation || {}, trend.r12mPct);
    const dividend = evaluateDividendHealth(fund, { ...feed, prices }, cfg, now);

    const etf = isEtfProduct(fund, catalog.get(fund.isin)?.m);
    const elig = evaluateTransferEligibility({ fund, product: catalog.get(fund.isin), now, modeConfig: state.modeConfig || {} });
    const valueTriggers = [];
    const dividendTriggers = [];

    if (trend.passesSma200 === false) {
      valueTriggers.push(`Precio (${trend.latestPrice}) bajo SMA200 (${trend.sma200}, ${trend.distSma200Pct}%)`);
    }
    if (trend.momentumPct != null && trend.momentumPct < 0) {
      valueTriggers.push(`Momentum compuesto negativo (${trend.momentumPct}%)`);
    }
    const isSatHolding = fund.portfolioBlock === 'SATELITE' || satUniverseIsins.has(fund.isin);
    if (isSatHolding && topSatelliteIsins.size > 0 && !topSatelliteIsins.has(fund.isin) && trend.passesSma200 === false) {
      valueTriggers.push(`Fuera del Top ${cfg.topK} satélite`);
    }
    if (isSatHolding && contrarian.overvaluedTrim) {
      valueTriggers.push(`Reversión a la media completada (${contrarian.reason})`);
    }
    if (isSatHolding && saturation.vetoed) {
      valueTriggers.push(`Saturación extrema (${saturation.flags.join(' · ')})`);
    }
    if (dividend.alert) {
      dividendTriggers.push(...dividend.reasons);
    }

    const allReasons = [...valueTriggers, ...dividendTriggers];
    let status = 'MANTENER';
    if (!trend.available && dividend.status === 'PENDIENTE') {
      status = 'SIN_DATOS_SERIE';
    } else if (dividend.alert || (isSatHolding && (trend.passesSma200 === false || saturation.vetoed))) {
      status = 'VENDER_O_TRASPASAR';
    } else if (trend.passesSma200 === false || valueTriggers.length > 0 || dividend.status === 'VIGILAR' || (trend.r3mPct != null && trend.r3mPct < -5)) {
      status = 'VIGILAR';
    }

    // Cálculo fiscal y fricción de salida
    const gainEur = round2(Math.max(0, (fund.currentValueEur || 0) - (fund.investedEur || 0)));
    const estimatedTaxEur = elig.allowedSource ? 0 : calculateSpanishIrpfTax(gainEur, state.modeConfig?.priorBaseEur || 0);
    const estimatedSpreadEur = etf ? round2((fund.currentValueEur || 0) * ((cfg.estimatedSpreadPct || 0.15) / 100) + (cfg.brokerCommissionEur || 0)) : 0;
    const netExitEur = round2(Math.max(0, (fund.currentValueEur || 0) - estimatedTaxEur - estimatedSpreadEur));
    const topTransferable = acquisitionCandidates.find((c) => c.taxDeferred && c.vehicle === 'FONDO' && c.isin !== fund.isin);
    const preferredRefuge = topTransferable
      ? { isin: topTransferable.isin, name: topTransferable.name }
      : { isin: 'FR0000989626', name: 'Groupama Trésorerie IC (Monetario Refugio)' };

    let exitAction = 'Mantener posición dentro del plan';
    if (status === 'VENDER_O_TRASPASAR') {
      exitAction = elig.allowedSource
        ? `Traspasar sin peaje IRPF (0 €) hacia ${preferredRefuge.name} (${preferredRefuge.isin})`
        : `Evaluar venta${etf ? ' de ETF' : ''}: peaje IRPF est. ${estimatedTaxEur} € + fricción ${estimatedSpreadEur} € (neto ${netExitEur} €)`;
    } else if (status === 'VIGILAR') {
      exitAction = 'Vigilar cierre mensual / próximo pago de dividendo antes de rotar';
    } else if (status === 'SIN_DATOS_SERIE') {
      exitAction = 'Falta serie diaria >= 200 sesiones; pulsa «Actualizar radar y datos»';
    }

    return {
      fundId: fund.id,
      isin: fund.isin,
      name: fund.shortName || fund.name,
      broker: fund.broker,
      vehicle: etf ? 'ETF' : 'FONDO',
      block: isSatHolding ? 'SATELITE' : 'NUCLEO',
      currentValueEur: round2(fund.currentValueEur || 0),
      status,
      valueTriggers,
      dividendTriggers,
      reasons: allReasons,
      exitAction,
      estimatedTaxEur,
      estimatedSpreadEur,
      netExitEur,
      taxDeferredExit: elig.allowedSource,
      trend,
      dividend,
      contrarian,
      saturation,
    };
  });

  return {
    config: cfg,
    allocation: {
      coreCurrentEur: round2(coreCurrentEur),
      coreCurrentPct,
      coreTargetPct: cfg.coreTargetPct,
      satelliteCurrentEur: round2(satCurrentEur),
      satelliteCurrentPct: satCurrentPct,
      satelliteTargetPct: cfg.satelliteTargetPct,
      satelliteAvailableBudgetEur: satBudgetEur,
    },
    acquisitionCandidates,
    vetoedCandidates,
    universeSummary: evaluatedUniverse.map((e) => ({
      isin: e.item.isin,
      name: e.item.shortName,
      vehicle: e.item.vehicle,
      block: e.item.block,
      themeLabel: e.item.themeLabel,
      latestPrice: e.trend.latestPrice,
      latestDate: e.trend.latestDate,
      sma200: e.trend.sma200,
      passesSma200: e.trend.passesSma200,
      momentumPct: e.trend.momentumPct,
      zScore: e.contrarian.zScore,
      capexYoYPct: e.capexFlows.capexYoYPct,
      netFlowWeeks: e.capexFlows.netFlowWeeksPositive,
      vetoed: e.saturation.vetoed,
      sourceInfo: e.sourceInfo,
    })),
    surveillance,
    sellAlertsCount: surveillance.filter((s) => s.status === 'VENDER_O_TRASPASAR').length,
    dividendAlertsCount: surveillance.filter((s) => s.dividend?.alert).length,
    lastUpdatedAt: satelliteFeed?.updatedAt || null,
  };
}
