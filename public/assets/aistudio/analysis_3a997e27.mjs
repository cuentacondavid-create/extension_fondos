import { analyzePortfolioPositions, calculateGlobalSummary } from './math-engine.mjs';
import { DAY_MS, diagnostics, evaluateTransferEligibility, isValidIsoDate, madridDate } from './quant.mjs';
import { catalogFor } from './public-catalog.mjs';
import { rebalance, periodBudget, resolvePlanStateLabel } from './proposals-engine.mjs';
import { portfolioKey, reviewProposal, WEEK } from './weekly-review.mjs';
import { runStrategyComparisonStudy } from './study.mjs';
import { evaluateCoreSatellite } from './satellite-engine.mjs';
import { loadSatelliteCache } from './market-feeds.mjs';

export function validateFundValuation(fund, now = Date.now()) {
  if (fund.valuationSource === 'manual') {
    const validManual = Number.isFinite(fund.currentValueEur) && fund.currentValueEur >= 0;
    return {
      ...fund,
      valuationPending: !validManual,
      valuationReason: validManual ? `Confirmada manualmente${fund.valuationConfirmedAt ? ' (' + madridDate(new Date(fund.valuationConfirmedAt)) + ')' : ''}` : 'Valoración manual inválida',
      navAgeDays: null,
    };
  }
  if (fund.valuationPending === true) {
    return {
      ...fund,
      valuationPending: true,
      valuationReason: fund.valuationReason || ((fund.purchaseCurrency ?? 'EUR') !== 'EUR' ? 'Compra en otra divisa sin valoración en EUR confirmada' : 'Valoración automática pendiente'),
      navAgeDays: null,
    };
  }
  if (!fund.navDate) {
    return { ...fund, valuationPending: true, valuationReason: 'Falta fecha de valoración (navDate)', navAgeDays: null };
  }
  if (!isValidIsoDate(fund.navDate)) {
    return { ...fund, valuationPending: true, valuationReason: `Fecha de valoración inválida (${fund.navDate})`, navAgeDays: null };
  }
  const todayStr = madridDate(new Date(now));
  const todayDayMs = Date.parse(`${todayStr}T00:00:00Z`);
  const navDayMs = Date.parse(`${fund.navDate}T00:00:00Z`);
  const ageDays = Math.round((todayDayMs - navDayMs) / DAY_MS);
  if (ageDays < 0) {
    return { ...fund, valuationPending: true, valuationReason: `Fecha de valoración futura (${fund.navDate})`, navAgeDays: ageDays };
  }
  if (ageDays > 8) {
    return { ...fund, valuationPending: true, valuationReason: `Cotización con ${ageDays} días (> 8 días)`, navAgeDays: ageDays };
  }
  return {
    ...fund,
    valuationPending: false,
    valuationReason: `Cotización vigente (${fund.navDate}, ${ageDays} d)`,
    navAgeDays: ageDays,
  };
}

export function analyze(state,now=Date.now(),source=catalogFor(state,now),satelliteFeed=loadSatelliteCache()) {
  const {sliders,modeConfig:cfg,weeklyReview:r}=state;
  const funds=state.funds.map(f=>validateFundValuation(f,now));
  const {catalog,expired}=source;
  const valid=r && r.key===portfolioKey(state) && now-r.at<WEEK;
  const signal=valid && r.signal, weekly=valid && reviewProposal(state,now,catalog);
  const candidate=signal?.cash && catalog.get(signal.toIsin);
  const month=madridDate(new Date(now)).slice(0,7);
  const periodCash=periodBudget(cfg,month);
  const options={...cfg,periodCash};
  const analyzed=analyzePortfolioPositions(funds,sliders,options);
  const summary=calculateGlobalSummary(analyzed,sliders,options);
  const extra=diagnostics(funds,catalog,cfg,now,state.operationsLedger||[]);
  extra.strategy_study=runStrategyComparisonStudy(state,analyzed,catalog,r?.histories,now);
  extra.satellite=evaluateCoreSatellite(state,analyzed,catalog,satelliteFeed,now);
  summary.personalPerformance=extra.portfolio_summary.personal_performance;
  summary.satelliteAlerts={sellCount:extra.satellite.sellAlertsCount,dividendCount:extra.satellite.dividendAlertsCount,topCandidate:extra.satellite.acquisitionCandidates[0]?.name||null};
  const review=signal && !weekly && r.streak<cfg.confirmationWeeks;
  if (cfg.targetWeights) {
    for (const tier of Object.keys(summary.targetTierWeights))
      summary.targetTierWeights[tier]=+analyzed.reduce((v,a)=>v+(a.position.riskTier===tier?a.targetWeightPct:0),0).toFixed(2);
  }
  summary.reviewStatus=!valid?'Revisión pendiente.':r.valuationPending?'Faltan valoraciones.':
    weekly?'Señal semanal confirmada. Se aplican también los filtros del catálogo.':
    review?`En observación · ${signal.toFundName} (${r.streak}/${cfg.confirmationWeeks} revisiones).`:
    r.signal || r.blocked?'Operación en espera.':'Sin cambio semanal confirmado.';
  const gap=candidate && !cfg.targetWeights && !funds.some(f=>f.riskTier===signal.tier) && summary.targetTierWeights[signal.tier];
  const rows=[...analyzed];
  if (gap && weekly && candidate.eligible && periodCash>0) {
    rows.push({position:{id:weekly.toFundId,isin:signal.toIsin,name:signal.toFundName,broker:'MyInvestor',
      riskTier:signal.tier,currentValueEur:0,investedEur:0,candidate:true,navCurrent:signal.nav,navDate:signal.asOf,
      cagr3yPct:signal.toCagr3yPct,terPct:signal.terPct},targetWeightPct:gap,currentWeightPct:0});
  }
  const {plan,proposals,alerts}=rebalance(rows,cfg,sliders,catalog,now);
  for (const f of funds) {
    if (f.valuationPending) alerts.push({code:'PENDING_VALUATION_DETAIL',fundId:f.id,isin:f.isin,reason:f.valuationReason});
    if (f.quoteWarning) alerts.push({code:'QUOTE_MISMATCH',fundId:f.id,isin:f.isin,reason:f.quoteWarning});
  }
  if (gap && plan.unallocated_eur && summary.totalCurrentValueEur>0 &&
      !funds.some(f=>f.valuationPending) && (review || weekly) && candidate.m.disponible!==false && candidate.m.traspasable_es!==false && candidate.failed.every(k=>['disponibilidad','traspasable'].includes(k))) {
    const amount=Math.min(plan.unallocated_eur,Math.round((summary.totalCurrentValueEur+periodCash)*gap)/100);
    if (amount>=candidate.min && (!candidate.eligible || review)) plan.pending_candidate={name:signal.toFundName,isin:signal.toIsin,amount_eur:amount,
      reason:`Falta cubrir el ${gap} % de riesgo ${signal.tier.toLowerCase()}.`+
        (review?` Revisión ${r.streak} de ${cfg.confirmationWeeks}.`:'')+
        (!candidate.eligible?' Confirma disponibilidad, mínimo y traspasabilidad en MyInvestor.':'')};
  }
  if (expired) alerts.push({code:'STALE_CATALOG'});
  extra.portfolio_alerts.push(...alerts);
  extra.rebalancing_plan=plan;
  // La rotación semanal solo se ofrece si coincide con la comparación v3 y no compite por saldo.
  if (!proposals.length && !periodCash && !cfg.targetWeights && weekly && !signal.cash &&
      plan.status==='IN_BAND' && extra.myinvestor_swaps.some(s=>s.type==='DIRECT_SWAP_TAX_FREE' &&
        s.current_fund_id===weekly.fromFundId && s.current_isin===weekly.fromIsin && s.recommended_isin===weekly.toIsin) &&
      weekly.amountEur>=catalog.get(weekly.toIsin).min) proposals.push(weekly);
  plan.state_label=resolvePlanStateLabel(plan,proposals.length,extra.portfolio_alerts);
  summary.planStateLabel=plan.state_label;
  summary.rebalanceSimulation=proposals.filter(p=>!p.weekly).map(p=>({...p,from:p.fromFundName,to:p.toFundName}));
  const verification=[...catalog.values()].filter(p=>p.m.tipo_producto==='FONDO_INDEXADO' &&
    (funds.some(f=>f.isin===p.isin) || p.isin===signal?.toIsin)).map(p=>{
      const v=cfg.verifiedFunds?.[p.isin];
      const manualActive=Boolean(v && Number.isFinite(v.at) && v.at<=now && now-v.at<7*DAY_MS && Number.isFinite(v.minimum) && v.minimum>=0);
      const manualExpired=Boolean(v && !manualActive);
      const negative=p.m.disponible===false || p.m.traspasable_es===false;
      return {
        isin:p.isin,name:p.name,minimum:Number.isFinite(p.min)?p.min:null,
        verified:!negative && manualActive && p.transferable && p.m.disponible===true,
        manualActive,manualExpired,negativeVeto:negative,
        verifiedAt:v?.at ?? p.m?.verifiedAt ?? null,
        expiresAt:manualActive ? v.at+7*DAY_MS : p.m?.expiresAt ?? null,
        evidenceSource:p.m?.evidenceSource ?? null,
        failed:p.failed,
      };
    });
  return {summary,analyzed,proposals,analysis:extra,verification};
}
