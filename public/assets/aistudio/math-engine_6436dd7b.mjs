// ============================================================================
// SRC/MATH-ENGINE.MJS · MOTOR CUANTITATIVO, SLIDERS 100%, IRPF Y COMISIONES
// ============================================================================
import { getBrokerMeta } from './config-seed.mjs';

export function clamp(v, min, max) {
  return Math.max(min, Math.min(max, v));
}

export function computeTierWeightsFromSliders(sliderAltoPct, sliderMedioVsBajoPct) {
  const alto = clamp(Math.round(Number(sliderAltoPct) || 0), 0, 100);
  const remainder = 100 - alto;
  const medio = Math.round((remainder * clamp(Number(sliderMedioVsBajoPct) || 0, 0, 100)) / 100);
  const bajo = Math.max(0, remainder - medio);
  return { ALTO: alto, MEDIO: medio, BAJO: bajo };
}

export function calculateSpanishIrpfSaved(latentGainEur, brokerId, isTaxExempt = null, priorBaseEur = 0) {
  const exempt = isTaxExempt === true && getBrokerMeta(brokerId).spanishTaxExempt;
  return exempt ? calculateSpanishIrpfTax(latentGainEur, priorBaseEur) : 0;
}
export function calculateSpanishIrpfTax(latentGainEur, priorBaseEur = 0) {
  if (!(latentGainEur > 0)) return 0;
  let remaining = latentGainEur, skip = Math.max(0, Number(priorBaseEur) || 0);
  let tax = 0;
  const brackets = [
    { limit: 6000, rate: 0.19 },
    { limit: 44000, rate: 0.21 },
    { limit: 150000, rate: 0.23 },
    { limit: 100000, rate: 0.27 },
    { limit: Infinity, rate: 0.30 },
  ];
  for (const b of brackets) {
    if (remaining <= 0) break;
    const avail = Math.max(0, b.limit - skip);
    skip = Math.max(0, skip - b.limit);
    const taxable = Math.min(remaining, avail);
    tax += taxable * b.rate;
    remaining -= taxable;
  }
  return Math.round(tax * 100) / 100;
}

export function evaluateSwedroe525Band(currentWeightPct, targetWeightPct) {
  const safeTarget = Math.max(0, Number(targetWeightPct) || 0);
  const tolerancePct = Math.min(5, safeTarget * 0.25);
  const triggered = Math.abs(currentWeightPct - safeTarget) > tolerancePct + 1e-10;
  return { tolerancePct, triggered };
}

export function estimateOutOfMarketDragEur(amountEur, fromGestora, toGestora, targetCagrPct, isCash) {
  if (isCash || amountEur <= 0) return 0;
  const gFrom = String(fromGestora || '').toLowerCase();
  const gTo = String(toGestora || '').toLowerCase();
  const daysOut = gFrom && gTo && gFrom === gTo ? 1 : 4.5;
  const g = clamp(Number(targetCagrPct ?? 8) / 100, -0.35, 0.25);
  const transit = Math.max(0, amountEur * Math.expm1(Math.log1p(g) * (daysOut / 252)));
  // Swing pricing oculto de iShares (~0.12% por pata afectada)
  const isharesLegs = (gFrom === 'ishares' ? 1 : 0) + (gTo === 'ishares' ? 1 : 0);
  const swing = amountEur * 0.0012 * isharesLegs;
  return Math.round((transit + swing) * 100) / 100;
}

export function computeCompositeQualityMomentumScore(fund) {
  const num = (v, fb) => (v != null && Number.isFinite(Number(v)) ? Number(v) : fb);
  const cagr3y = num(fund.cagr3yPct, 0);
  const ret1y = num(fund.return1yPct, cagr3y);
  const sharpe = num(fund.sharpe3y, 0.8);
  const dd = num(fund.maxDrawdownPct, -14);
  const ter = num(fund.terPct, 0.15);

  const cagr3yScore = clamp(cagr3y * 4.4, 0, 100);
  const ret1yScore = clamp(ret1y * 3.5, 0, 100);
  const riskAdjScore = clamp(sharpe * 62 - Math.max(0, Math.abs(dd) - 12) * 1.4, 0, 100);
  const feeScore = clamp(100 - ter * 220, 20, 100);
  return Math.round((0.5 * cagr3yScore + 0.2 * ret1yScore + 0.2 * riskAdjScore + 0.1 * feeScore) * 10) / 10;
}

export function calculateFeeProjection(currentValueEur, terPct, brokerId, expectedCagrPct, trackingDifferencePct = null, benchmarkCagrPct = null) {
  const meta = getBrokerMeta(brokerId);
  const custody = Math.max(0, Number(meta.custodyPct) || 0);
  const feePending = terPct == null || !Number.isFinite(Number(terPct));
  if (feePending) {
    return {
      feePending: true,
      totalAnnualRatePct: custody > 0 ? Math.round(custody * 100) / 100 : null,
      fee1yEur: null,
      fee3yEur: null,
      fee5yEur: null,
      fee10yEur: null,
      compoundLoss10yEur: null,
    };
  }
  const ter = Math.max(0, Number(terPct));
  const tdLag = trackingDifferencePct != null && Number(trackingDifferencePct) < 0 ? Math.abs(Number(trackingDifferencePct)) : 0;
  const totalRatePct = Math.max(ter, tdLag) + custody;
  const r = clamp(totalRatePct / 100, 0, 0.99);
  const gNav = clamp((expectedCagrPct != null && Number.isFinite(Number(expectedCagrPct)) ? Number(expectedCagrPct) : 8) / 100, -0.35, 0.25);
  // Evita descontar dos veces el TER cuando expectedCagrPct ya viene neto en el VL.
  const g = benchmarkCagrPct != null && Number.isFinite(Number(benchmarkCagrPct))
    ? clamp(Number(benchmarkCagrPct) / 100, -0.35, 0.25)
    : clamp((1 + gNav) / Math.max(0.01, 1 - ter / 100) - 1, -0.35, 0.30);

  const acc = (years) => {
    let sum = 0;
    const netF = (1 + g) * (1 - r);
    for (let t = 0; t < years; t++) sum += currentValueEur * Math.pow(netF, t) * (1 + g) * r;
    return Math.round(sum * 100) / 100;
  };
  const gross10 = currentValueEur * Math.pow(1 + g, 10);
  const net10 = currentValueEur * Math.pow((1 + g) * (1 - r), 10);

  return {
    feePending: false,
    totalAnnualRatePct: Math.round(totalRatePct * 100) / 100,
    fee1yEur: acc(1),
    fee3yEur: acc(3),
    fee5yEur: acc(5),
    fee10yEur: acc(10),
    compoundLoss10yEur: Math.round((gross10 - net10) * 100) / 100,
  };
}

// Método de mayores restos para repartir unidades indivisibles sin perder céntimos.
export function apportion(total,weights) {
  const sum=weights.reduce((a,b)=>a+b,0);
  if (!sum) return weights.map(()=>0);
  const raw=weights.map(w=>total*w/sum);
  const amounts=raw.map(Math.floor);
  const left=total-amounts.reduce((a,b)=>a+b,0);
  const order=raw.map((v,i)=>({i,fraction:v%1})).sort((a,b)=>b.fraction-a.fraction);
  for (const {i} of order.slice(0,left)) amounts[i]++;
  return amounts;
}

export function computeTargetWeightsForFunds(funds, sliders, modeConfig) {
  const tiers = computeTierWeightsFromSliders(sliders.sliderAltoPct, sliders.sliderMedioVsBajoPct);
  const byTier = { ALTO: [], MEDIO: [], BAJO: [] };
  funds.forEach((f) => {
    const t = Object.hasOwn(byTier, f.riskTier) ? f.riskTier : 'ALTO';
    byTier[t].push(f);
  });

  const manual = modeConfig.targetWeights;
  if (manual) {
    if (funds.some(f=>!Number.isFinite(manual[f.id]) || manual[f.id]<0) ||
        Math.abs(funds.reduce((v,f)=>v+manual[f.id],0)-100)>1e-8) throw Error('Los pesos deben sumar el 100 %.');
    return new Map(funds.map(f=>[f.id,manual[f.id]]));
  }
  const weights = new Map(funds.map(f=>[f.id,0]));
  const limits = {ALTO:modeConfig.targetAltoCount??5, MEDIO:modeConfig.targetMedioCount??2, BAJO:Infinity};
  for (const [tier, list] of Object.entries(byTier)) {
    const selected=list.map(f=>({id:f.id,score:Math.max(10,computeCompositeQualityMomentumScore(f))}))
      .sort((a,b)=>b.score-a.score).slice(0,limits[tier]);
    const bps=apportion(tiers[tier]*100,selected.map(f=>f.score));
    selected.forEach((f,i)=>weights.set(f.id,bps[i]/100));
  }
  return weights;
}

export function analyzePortfolioPositions(funds, sliders, modeConfig) {
  const totalPortfolioEur = funds.reduce((s, f) => s + Number(f.currentValueEur || 0), 0);
  const liquidEur = modeConfig.mode === 'FONDO_MAS_LIQUIDO' ? Math.max(0, Number(modeConfig.liquidCapitalEur || 0)) : 0;
  const targetCapitalEur = totalPortfolioEur + (modeConfig.periodCash ?? liquidEur);
  const targetWeights = computeTargetWeightsForFunds(funds, sliders, modeConfig);
  const topByTier = (t) => {
    const p = funds.filter((f) => (f.riskTier || 'ALTO') === t && !f.cagrPending).sort((a, b) => b.cagr3yPct - a.cagr3yPct).slice(0, 3);
    return p.length ? p.reduce((s, f) => s + Number(f.cagr3yPct || 0), 0) / p.length : 0;
  };
  const tierTopAvg = { ALTO: topByTier('ALTO'), MEDIO: topByTier('MEDIO'), BAJO: topByTier('BAJO') };
  const threshold = Number(sliders.driftThresholdPct || 3.0);

  return funds.map((position) => {
    const rawWeightPct = (Math.max(0, Number(position.currentValueEur) || 0) / (totalPortfolioEur || 1)) * 100;
    const currentWeightPct = Math.round(rawWeightPct * 10) / 10;
    const targetWeightPct = targetWeights.get(position.id) ?? 0;
    const rawDriftPct = rawWeightPct - targetWeightPct;
    const driftPct = Math.round(rawDriftPct * 10) / 10;
    const targetEur = (targetWeightPct / 100) * targetCapitalEur;
    const driftEur = Math.round((targetEur - position.currentValueEur) * 100) / 100;
    const pnlEur = Math.round((position.currentValueEur - position.investedEur) * 100) / 100;
    const pnlPct = position.investedEur > 0 ? Math.round((pnlEur / position.investedEur) * 1000) / 10 : 0;
    const fees = calculateFeeProjection(position.currentValueEur, position.terPct, position.broker, position.cagr3yPct, position.trackingDifferencePct, position.benchmarkCagr3yPct);
    const qmScore = computeCompositeQualityMomentumScore(position);
    const isExcessSlot = targetWeightPct === 0 && position.currentValueEur > 0;
    const useSwedroe = modeConfig.rebalanceBandMode !== 'FIXED';
    const swedroe = evaluateSwedroe525Band(rawWeightPct, targetWeightPct);
    const needsRebalance = isExcessSlot || (useSwedroe ? swedroe.triggered : Math.abs(rawDriftPct) >= threshold);

    const feeRate = fees.totalAnnualRatePct ?? 0.2;
    const bogScore = Math.round(clamp(74 + (!fees.feePending && feeRate <= 0.15 ? 6 : 0) + clamp(position.sharpe3y * 16, 0, 18) - Math.min(35, Math.abs(driftPct) * 5.5), 18, 97));
    const bogLabel = isExcessSlot ? 'Objetivo 0 % en el reparto actual' : !needsRebalance ? 'Mantener' : driftPct > 0 ? '⚖️ Reequilibrar Exceso' : '🚀 Aportar / Recibir';

    const cagrGap = Math.round(((tierTopAvg[position.riskTier || 'ALTO'] ?? 0) - position.cagr3yPct) * 100) / 100;
    const momScore = Math.round(clamp(qmScore - (isExcessSlot ? 18 : 0) - Math.max(0, cagrGap * 1.4), 15, 98));
    const momLabel = isExcessSlot ? 'Objetivo 0 % en el reparto actual' : position.riskTier === 'ALTO' && cagrGap >= 4.0 && position.cagr3yPct < 10.5 ? '🔄 Traspaso Parcial' : position.riskTier === 'ALTO' && position.cagr3yPct >= 13.0 && driftEur > 250 ? '🚀 Líder Momentum' : '🛡️ Mantener';
    const diff = momScore - bogScore;
    const bogDir = needsRebalance ? -Math.sign(rawDriftPct) : 0;
    const momDir = isExcessSlot || momLabel.includes('Traspaso') ? -1 : momLabel.includes('Líder') ? 1 : 0;
    const consensusLevel = bogDir * momDir < 0 || Math.abs(diff) >= 18 ? 'DIVERGENTE' : bogDir === momDir && Math.abs(diff) <= 12 ? 'ALTO' : 'MEDIO';

    return {
      position,
      currentWeightPct,
      targetWeightPct,
      driftPct,
      driftEur,
      pnlEur,
      pnlPct,
      fees,
      qmScore,
      isExcessSlot,
      needsRebalance,
      scoreAhora: Math.round((bogScore + momScore) / 2),
      original: { score: bogScore, actionLabel: bogLabel },
      tactica: { score: momScore, actionLabel: momLabel },
      comparativa: { consensusLevel, scoreDiffText: diff > 0 ? '+' + diff : String(diff) },
    };
  });
}

export function calculateGlobalSummary(analyzed, sliders, modeConfig) {
  const totalCurrentValueEur = Math.round(analyzed.reduce((s, a) => s + a.position.currentValueEur, 0) * 100) / 100;
  const totalInvestedEur = Math.round(analyzed.reduce((s, a) => s + a.position.investedEur, 0) * 100) / 100;
  const liquidCapitalEur = modeConfig.mode === 'FONDO_MAS_LIQUIDO' ? Math.max(0, Number(modeConfig.liquidCapitalEur || 0)) : 0;
  const totalCapitalWithLiquidEur = Math.round((totalCurrentValueEur + liquidCapitalEur) * 100) / 100;
  const totalPnlEur = Math.round((totalCurrentValueEur - totalInvestedEur) * 100) / 100;
  const totalPnlPct = totalInvestedEur > 0 ? Math.round((totalPnlEur / totalInvestedEur) * 10000) / 100 : 0;
  const denom = Math.max(1, totalCurrentValueEur);

  let weightedCagr3yPct = 0;
  let weightedTerPct = 0;
  let cagrCapital = 0;
  let feeCapital = 0;
  let totalFees1yEur = 0;
  let totalFees3yEur = 0;
  let totalFees10yEur = 0;
  let totalCompoundFeeDrag10yEur = 0;
  let knownFeeFundCount = 0;
  let rebalanceAlertCount = 0;
  let maxAbsDriftPct = 0;
  const tierEur = { ALTO: 0, MEDIO: 0, BAJO: 0 };
  const actualFundCounts = { ALTO: 0, MEDIO: 0, BAJO: 0 };

  analyzed.forEach((a) => {
    const p = a.position;
    const w = p.currentValueEur / denom;
    if (!p.cagrPending) {
      weightedCagr3yPct += p.cagr3yPct * w;
      cagrCapital += w;
    }
    if (!a.fees.feePending) {
      weightedTerPct += a.fees.totalAnnualRatePct * w;
      feeCapital += w;
      totalFees1yEur += a.fees.fee1yEur;
      totalFees3yEur += a.fees.fee3yEur;
      totalFees10yEur += a.fees.fee10yEur;
      totalCompoundFeeDrag10yEur += a.fees.compoundLoss10yEur;
      knownFeeFundCount++;
    }
    if (a.needsRebalance) rebalanceAlertCount++;
    if (Math.abs(a.driftPct) > maxAbsDriftPct) maxAbsDriftPct = Math.abs(a.driftPct);
    tierEur[p.riskTier] = (tierEur[p.riskTier] || 0) + p.currentValueEur;
    if (p.currentValueEur > 1) actualFundCounts[p.riskTier] = (actualFundCounts[p.riskTier] || 0) + 1;
  });

  const feesIncomplete = analyzed.some(({ position }) => position.terPct == null);
  return {
    totalCurrentValueEur,
    totalInvestedEur,
    liquidCapitalEur,
    totalCapitalWithLiquidEur,
    totalPnlEur,
    totalPnlPct,

    cagrFundCount: analyzed.filter(a => a.position.currentValueEur > 0 && !a.position.cagrPending).length,
    weightedCagr3yPct: Math.round((weightedCagr3yPct / (cagrCapital || 1)) * 100) / 100,
    weightedTerPct: feeCapital > 0 ? Math.round((weightedTerPct / feeCapital) * 100) / 100 : null,
    feesIncomplete,
    knownFeeFundCount,
    totalFeeFundCount: analyzed.length,
    totalFees1yEur: knownFeeFundCount > 0 ? Math.round(totalFees1yEur) : null,
    totalFees3yEur: knownFeeFundCount > 0 ? Math.round(totalFees3yEur) : null,
    totalFees10yEur: knownFeeFundCount > 0 ? Math.round(totalFees10yEur) : null,
    totalCompoundFeeDrag10yEur: knownFeeFundCount > 0 ? Math.round(totalCompoundFeeDrag10yEur) : null,
    rebalanceAlertCount,
    maxAbsDriftPct: Math.round(maxAbsDriftPct * 10) / 10,
    actualFundCounts,
    actualTierWeights: (() => {
      const a = Math.round((tierEur.ALTO / denom) * 100), m = Math.round((tierEur.MEDIO / denom) * 100);
      return totalCurrentValueEur > 0 ? { ALTO: a, MEDIO: m, BAJO: Math.max(0, 100 - a - m) } : { ALTO: 0, MEDIO: 0, BAJO: 0 };
    })(),
    targetTierWeights: computeTierWeightsFromSliders(sliders.sliderAltoPct, sliders.sliderMedioVsBajoPct),
  };
}

export function computeRegionalExposureXRay(analyzed) {
  const total = Math.max(1, analyzed.reduce((s, a) => s + Math.max(0, a.position.currentValueEur), 0));
  const b = { us: 0, eu: 0, jp: 0, em: 0, pac: 0, rf: 0 };
  for (const a of analyzed) {
    const v = Math.max(0, a.position.currentValueEur);
    const txt = (a.position.name + ' ' + a.position.region).toLowerCase();
    if (a.position.riskTier === 'BAJO' || txt.includes('monetario') || txt.includes('bond')) b.rf += v;
    else if (txt.includes('small')) { b.us += v * 0.62; b.eu += v * 0.15; b.jp += v * 0.12; b.pac += v * 0.11; }
    else if (txt.includes('world')) { b.us += v * 0.70; b.eu += v * 0.16; b.jp += v * 0.06; b.pac += v * 0.08; }
    else if (txt.includes('500') || txt.includes('u.s.') || txt.includes('nasdaq')) b.us += v;
    else if (txt.includes('emerg')) b.em += v;
    else if (txt.includes('pacific')) b.pac += v;
    else if (txt.includes('japan')) b.jp += v;
    else if (txt.includes('europ')) b.eu += v;
    else { b.us += v * 0.65; b.eu += v * 0.2; b.jp += v * 0.15; }
  }
  const row = (region, eur, cap) => {
    const pct = Math.round((eur / total) * 1000) / 10;
    return { region, pct, eur: Math.round(eur), cap, status: pct > cap + 12 ? 'EXCESO' : pct > cap ? 'ALTO' : 'OK' };
  };
  return [
    row('EE.UU.', b.us, 55), row('Europa', b.eu, 25), row('Japón', b.jp, 12),
    row('Emergentes', b.em, 15), row('Pacífico', b.pac, 12), row('RF / Monetario', b.rf, 40),
  ];
}

export function computeWithdrawalPlan4Pct(totalEur, ratePct, analyzed) {
  const annualEur = Math.round((totalEur * ratePct) / 100);
  const order = [...analyzed].sort((a, b) => (b.driftPct * 2 - b.pnlPct * 0.25) - (a.driftPct * 2 - a.pnlPct * 0.25)).slice(0, 3);
  return {
    annualEur,
    monthlyEur: Math.round(annualEur / 12),
    order: order.map((a) => ({
      name: a.position.shortName,
      irpfEstPct: Math.round(Math.max(0, a.pnlEur / Math.max(1, a.position.currentValueEur)) * 190) / 10,
    })),
  };
}

export function generateIpsMarkdown(summary, analyzed, mc, sl) {
  return `# IPS Bogleheads España (${new Date().toISOString().slice(0, 10)})
- Capital Total: ${summary.totalCapitalWithLiquidEur} € · Modo: ${mc.mode} · DCA: ${mc.dcaMonths || 1}m
- Asignación: Alto ${summary.targetTierWeights.ALTO}% (máx ${mc.targetAltoCount}) · Medio ${summary.targetTierWeights.MEDIO}% (máx ${mc.targetMedioCount}) · Bajo ${summary.targetTierWeights.BAJO}%
- Banda Reequilibrio: ${mc.rebalanceBandMode || 'SWEDROE_5_25'} · Sliders: ${sl.sliderAltoPct}/${sl.sliderMedioVsBajoPct}
- Regla Divisa: RV EUR sin cubrir · RF siempre EUR Hedged · Comprobar el plazo de traspaso con el bróker
${analyzed.map((a) => `- ${a.position.shortName} (${a.position.isin}): Obj ${a.targetWeightPct}% · TER ${a.position.terPct}%`).join('\n')}`;
}


