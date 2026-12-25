import { CANDIDATE_FUNDS, getBrokerMeta } from './config-seed.mjs';
import { calculateSpanishIrpfTax, computeTierWeightsFromSliders, estimateOutOfMarketDragEur } from './math-engine.mjs';
import { periodBudget } from './proposals-engine.mjs';
import { reviewMarketData, mapWithConcurrency } from './market-feeds.mjs';
import { evaluateTransferEligibility, isEtfProduct, isHedgedText, madridDate } from './quant.mjs';

export const DAY = 86400000;
export const WEEK = 7 * DAY;
const num = n => Number(n.toFixed(2));
const format = n => num(n).toLocaleString('es-ES');
const reference = {
  IE00BYX5N771: 'MSCI Japan NR EUR',
  IE0031786696: 'MSCI Emerging Markets NR EUR',
  IE0032126645: 'S&P 500 Net TR EUR',
  IE00BYX5MX67: 'S&P 500 Net TR EUR',
};
const benchmark = f => reference[f.isin] || f.benchmarkName || CANDIDATE_FUNDS.find(c=>c.isin===f.isin)?.benchmarkName;
const tierLimit = (cfg, tier) => tier === 'ALTO' ? cfg.targetAltoCount : tier === 'MEDIO' ? cfg.targetMedioCount : Infinity;
const held = state => state.funds.filter(f => f.currentValueEur > 0 || f.valuationPending);
export function portfolioKey(state) {
  const { targetAltoCount, targetMedioCount, confirmationWeeks, cooldownDays, mode, dcaMonths } = state.modeConfig;
  return JSON.stringify([CANDIDATE_FUNDS.map(f=>f.isin),held(state).map(f => [f.id, f.isin, f.riskTier, f.broker, !!f.valuationPending, f.benchmarkName]).sort(),
    targetAltoCount, targetMedioCount, confirmationWeeks, cooldownDays, mode, dcaMonths, state.sliders]);
}

// Common valuation dates at each quarter boundary. Oldest eight quarters select
// candidates. The four later quarters test the same direction independently.
export function compareSeries(a, b, now=Date.now()) {
  const prices = new Map(b.rows.map(r => [r.date, r.nav]));
  const common = a.rows.filter(r => prices.has(r.date));
  if (common.length < 640) return null;
  const end = common.at(-1);
  if (end.ms > now + DAY || now - end.ms > 8 * DAY || common.some((r,i) => i && r.ms-common[i-1].ms > 15*DAY)) return null;
  const points = [];
  for (let q = 12; q >= 0; q--) {
    const cutoff = end.ms - q * 365.25 / 4 * DAY;
    const row = common.findLast(r => r.ms <= cutoff);
    if (!row || cutoff-row.ms > 7*DAY) return null;
    points.push(row);
  }
  const advantage = (first,last,years) => 100 * (
    (prices.get(last.date)/prices.get(first.date))**(1/years) - (last.nav/first.nav)**(1/years));
  const quarters = points.slice(1).map((p,i) => advantage(points[i],p,1));
  const drawdown = values => {
    let peak = 0, loss = 0;
    for (const v of values) { peak = Math.max(peak,v); loss = Math.max(loss,1-v/peak); }
    return 100*loss;
  };
  return {
    train: advantage(points[0],points[8],2), test: advantage(points[8],end,1),
    trainWins: quarters.slice(0,8).filter(v=>v>0).length,
    testWins: quarters.slice(8).filter(v=>v>0).length,
    srcLoss: drawdown(common.map(r=>r.nav)), dstLoss: drawdown(common.map(r=>prices.get(r.date))),
    asOf: end.date,
  };
}

function metrics(f) {
  const last = f.rows.at(-1), first = f.rows.findLast(r => r.ms <= last.ms-3*365*DAY);
  if (!first || last.ms-first.ms > 3*365*DAY+8*DAY) return null;
  return { cagr: num(100*((last.nav/first.nav)**(365.25*DAY/(last.ms-first.ms))-1)), date:last.date, nav:last.nav };
}

function positionBySignal(positions, signal, side) {
  if (side === 'from') {
    if (signal.fromFundId && signal.fromFundId !== 'LIQUIDEZ_EFECTIVO') {
      return positions.find(f => f.id === signal.fromFundId);
    }
    return positions.find(f => f.isin === signal.fromIsin && (!signal.fromBroker || f.broker === signal.fromBroker));
  }
  if (signal.toFundId && !String(signal.toFundId).startsWith('cand_')) {
    return positions.find(f => f.id === signal.toFundId);
  }
  return positions.find(f => f.isin === signal.toIsin && f.broker === (signal.toBroker || 'MyInvestor'));
}

function amountFor(state, signal, now=Date.now()) {
  const cfg = state.modeConfig, positions = held(state);
  const sameTier = positions.filter(f=>f.riskTier===signal.tier);
  const count = sameTier.length, cap = tierLimit(cfg,signal.tier);
  const dstPos = positionBySignal(positions, signal, 'to');
  const dstHeld = Boolean(dstPos);
  const month = madridDate(new Date(now)).slice(0, 7);
  if (signal.cash) {
    if (positions.length>=cfg.targetAltoCount+cfg.targetMedioCount || cfg.mode!=='FONDO_MAS_LIQUIDO' || dstHeld || count>=cap) return 0;
    const weights = computeTierWeightsFromSliders(state.sliders.sliderAltoPct,state.sliders.sliderMedioVsBajoPct);
    const budget = periodBudget(cfg, month);
    const total = positions.reduce((v,f)=>v+f.currentValueEur,0)+budget;
    const deficit = total*weights[signal.tier]/100-sameTier.reduce((v,f)=>v+f.currentValueEur,0);
    const cash = Math.min(budget,deficit);
    return cash>0 ? num(cash) : 0;
  }
  const src = positionBySignal(positions, signal, 'from');
  if (!src || src.riskTier!==signal.tier || src.valuationPending || count>cap || (!dstHeld && signal.partial && (count>=cap || positions.length>=cfg.targetAltoCount+cfg.targetMedioCount))) return 0;
  return num(src.currentValueEur*(signal.partial ? 0.5 : 1));
}

function cooling(state,s,now) {
  return [s.fromIsin,s.toIsin].some(id=>now-(state.rotationDates?.[id] || 0)<state.modeConfig.cooldownDays*DAY);
}

function isTransferCandidateAllowed(fund, product, catalog) {
  if (isEtfProduct(fund, product?.m)) return false;
  if (fund.broker !== 'MyInvestor' || !getBrokerMeta(fund.broker).spanishTaxExempt) return false;
  if ((fund.purchaseCurrency ?? 'EUR') !== 'EUR') return false;
  if (fund.traspasable_es === false || product?.m?.traspasable_es === false || product?.m?.disponible === false) return false;
  if (product && product.m?.tipo_producto && product.m.tipo_producto !== 'FONDO_INDEXADO') return false;
  if (product && product.s?.politica_dividendos && product.s.politica_dividendos !== 'ACUMULACION') return false;
  if (product && product.s?.divisa_cotizacion && product.s.divisa_cotizacion !== 'EUR') return false;
  return true;
}

export async function makeReview(state, previous, now=Date.now(), fetchData=reviewMarketData, catalog=null) {
  const positions = held(state), key = portfolioKey(state);
  const universe = [...new Map([...CANDIDATE_FUNDS,...positions].map(f=>[f.isin,f])).values()];
  const observations = new Map(), missing = [];
  await mapWithConcurrency(universe, 6, async f=>{
    try {
      const data = await fetchData(f.isin);
      if (data.isin && data.isin !== f.isin) throw Error('ISIN devuelto distinto (' + data.isin + ')');
      if (data.navCurrency && data.navCurrency !== 'EUR') throw Error('Divisa distinta de EUR (' + data.navCurrency + ')');
      if (data.income && data.income !== 'Accumulation') throw Error('Clase no de acumulación (' + data.income + ')');
      if (Array.isArray(data.rows) && data.rows.some((r) => r.ms > now + DAY)) throw Error('Serie con fechas futuras rechazada');
      const m = metrics(data);
      if (!m) throw Error('Cobertura insuficiente');
      observations.set(f.isin,{...data,...m});
    } catch (e) { missing.push(f.shortName + ' · ' + e.message); }
  });
  const signals = [], comparisons = [];
  if (!positions.some(f=>f.valuationPending)) for (const dst of universe) {
    const b = observations.get(dst.isin);
    if (!b) continue;
    const bond = /bond|money market/i.test(b.category);
    if ((dst.riskTier==='ALTO' && bond) || (dst.riskTier!=='ALTO' && !bond && !/allocation/i.test(b.category))) continue;
    const dstProd = catalog?.get(dst.isin) || null;
    if (dstProd && (dstProd.m?.disponible === false || dstProd.m?.traspasable_es === false || dstProd.m?.tipo_producto !== 'FONDO_INDEXADO')) continue;
    const existingDst = positions.find(f => f.isin === dst.isin && f.broker === 'MyInvestor');
    const base = {
      toIsin:dst.isin, toFundName:b.name || dst.shortName,
      toFundId: existingDst?.id || ('cand_' + dst.isin), toBroker: 'MyInvestor',
      tier:dst.riskTier, toCagr3yPct:b.cagr, terPct:b.terPct, nav:b.nav, asOf:b.date,
    };
    const external = !existingDst;
    const cash = {...base,cash:true,fromIsin:'CASH-EUR',fromFundId:'LIQUIDEZ_EFECTIVO',fromBroker:'MyInvestor',rank:0};
    if (external && amountFor(state,cash,now)>0 && !positions.some(f=>benchmark(f) && benchmark(f)===benchmark(dst))) {
      cash.reason = `Plaza libre y déficit en riesgo ${dst.riskTier}. Categoría: ${b.category}. ${b.bondStyle ? b.bondStyle + '. ' : ''}Gastos anuales: ${format(b.terPct)} %. Verifica disponibilidad y mínimo en tu comercializadora.`;
      signals.push(cash);
    }
    for (const src of positions) {
      if (src.id === existingDst?.id || src.isin===dst.isin || src.riskTier!==dst.riskTier || !benchmark(src) || benchmark(src)!==benchmark(dst)) continue;
      const srcProd = catalog?.get(src.isin) || null;
      if (!isTransferCandidateAllowed(src, srcProd, catalog)) continue;
      if (catalog && (!evaluateTransferEligibility({ fund: src, product: srcProd, now, modeConfig: state.modeConfig }).allowedSource ||
          !evaluateTransferEligibility({ fund: { ...dst, broker: 'MyInvestor', purchaseCurrency: 'EUR' }, product: dstProd, isDestination: true, now, modeConfig: state.modeConfig }).allowedDestination)) continue;
      const a = observations.get(src.isin);
      if (!a || a.category!==b.category) continue;
      if (bond && (!a.bondStyle || a.bondStyle!==b.bondStyle)) continue;
      if (isHedgedText(a.name)!==isHedgedText(b.name) || isHedgedText(src.name)!==isHedgedText(dst.name)) continue;
      const stats = compareSeries(a,b,now);
      if (!stats) continue;
      const partial = !external || positions.length<state.modeConfig.targetAltoCount+state.modeConfig.targetMedioCount && positions.filter(f=>f.riskTier===src.riskTier).length<tierLimit(state.modeConfig,src.riskTier);
      const signal = {...base,fromFundId:src.id,fromBroker:src.broker,fromIsin:src.isin,partial,asOf:stats.asOf};
      const amount = amountFor(state,signal,now);
      if (!amount) continue;
      const friction = estimateOutOfMarketDragEur(amount,src.gestora,dst.gestora,b.cagr,false);
      const tax = getBrokerMeta(src.broker).spanishTaxExempt ? 0 : calculateSpanishIrpfTax(amount*Math.max(0,1-src.investedEur/src.currentValueEur));
      const advantage = Math.min(stats.train,stats.test) - 100*(friction+tax)/amount;
      const filterChecks = [
        { filter: 'ventaja_2a_y_1a_neta', passed: advantage >= 0.25, value: `${format(advantage)} pp/año (mín. 0,25)` },
        { filter: 'trimestres_iniciales_8', passed: stats.trainWins >= 6, value: `${stats.trainWins}/8 (mín. 6)` },
        { filter: 'trimestres_recientes_4', passed: stats.testWins >= 3, value: `${stats.testWins}/4 (mín. 3)` },
        { filter: 'caida_maxima', passed: stats.dstLoss <= stats.srcLoss + 1, value: `${format(stats.dstLoss)}% vs ${format(stats.srcLoss)}% (máx +1 pp)` },
        { filter: 'gastos_corrientes', passed: b.terPct <= a.terPct, value: `${format(b.terPct)}% vs ${format(a.terPct)}%` },
      ];
      const passes = filterChecks.every((c) => c.passed);
      const details = `${benchmark(src)}. ${b.bondStyle ? b.bondStyle + '. ' : ''}Ventaja anual en los primeros 2 años: ${format(stats.train)} pp; en el año reservado: ${format(stats.test)} pp. Trimestres favorables: ${stats.trainWins}/8 y ${stats.testWins}/4. Caída máxima: ${format(stats.srcLoss)} % en origen y ${format(stats.dstLoss)} % en destino. Gastos anuales: ${format(a.terPct)} % y ${format(b.terPct)} %. Coste estimado del cambio: ${format(friction+tax)} EUR.`;
      comparisons.push({fromFundId:src.id,fromBroker:src.broker,fromIsin:src.isin,from:src.shortName,to:base.toFundName,toIsin:base.toIsin,details,filterChecks,passes});
      if (passes) signals.push({...signal,reviewValue:src.currentValueEur,reviewCost:src.investedEur,rank:advantage,reason:details,friction,tax,fromCagr3yPct:a.cagr});
    }
  }
  const eligible = signals.filter(s=>!cooling(state,s,now));
  eligible.sort((a,b)=>Number(!!b.cash)-Number(!!a.cash) || (a.cash && b.cash ? amountFor(state,b,now)-amountFor(state,a,now) || a.terPct-b.terPct : b.rank-a.rank) || a.toIsin.localeCompare(b.toIsin) || String(a.fromFundId).localeCompare(String(b.fromFundId)));
  const signal = eligible[0];
  if (signal) signal.observedAmountEur = amountFor(state,signal,now);
  const id = signal && [signal.fromFundId || signal.fromIsin,signal.toFundId || signal.toIsin,signal.partial?'partial':'full'].join('/');
  const todayIso = madridDate(new Date(now));
  const consecutive = id && previous?.id===id && previous.key===key && now-previous.at>=WEEK && now-previous.at<WEEK+2*DAY && signal.asOf>previous.signal.asOf && signal.asOf<=todayIso;
  // Conservar cierres reales cercanos al fin de mes. Se correla por fecha en quant.mjs.
  const histories=Object.fromEntries([...observations].map(([isin,f])=>[isin,
    f.rows.filter(r=>Number(r.date.slice(8))>=21).map(({date,nav})=>({date,nav}))]));
  return {histories,at:now,key,id,signal,streak:id ? (consecutive ? previous.streak+1 : 1) : 0,
    coverage:observations.size,total:universe.length,uncompared:positions.filter(f=>!comparisons.some(c=>c.fromFundId===f.id)).map(f=>`${f.shortName} (${f.isin} · ${f.broker})`),missing:missing.sort(),comparisons,
    blocked:signals.length-eligible.length, valuationPending:positions.some(f=>f.valuationPending)};
}

export function reviewProposal(state,now=Date.now(),catalog=null) {
  const r = state.weeklyReview, s = r?.signal;
  if (!s || r.key!==portfolioKey(state) || now-r.at>=WEEK || r.streak<state.modeConfig.confirmationWeeks || cooling(state,s,now)) return null;
  const amount = amountFor(state,s,now);
  if (!amount) return null;
  const src = s.cash ? null : positionBySignal(state.funds, s, 'from');
  if (!s.cash && !src) return null;
  const dst = positionBySignal(state.funds, s, 'to');
  if (catalog) {
    const dstProd = catalog.get(s.toIsin) || null;
    if (!s.cash) {
      const srcElig = evaluateTransferEligibility({ fund: src, product: catalog.get(src.isin) || null, now, modeConfig: state.modeConfig });
      if (!srcElig.allowedSource) return null;
    }
    const dstElig = evaluateTransferEligibility({
      fund: dst || { isin: s.toIsin, name: s.toFundName, broker: s.toBroker || 'MyInvestor', purchaseCurrency: 'EUR' },
      product: dstProd,
      isDestination: true,
      now,
      modeConfig: state.modeConfig,
    });
    if (!dstElig.allowedDestination) return null;
  } else if (src && !isTransferCandidateAllowed(src, null, null)) {
    return null;
  }
  if (src && s.reviewValue > 0) {
    const currentCostRatio = src.investedEur / src.currentValueEur;
    if (!getBrokerMeta(src.broker).spanishTaxExempt && Math.abs(currentCostRatio - s.reviewCost/s.reviewValue)>0.001) return null;
  }
  const type = s.cash?'APORTACION_LIQUIDO':s.partial?'TRASPASO_PARCIAL':'TRASPASO_TOTAL';
  return {id:'weekly-'+r.at+'-'+r.id,weekly:true,operationType:type,urgency:'REVISADA',
    fromFundId:src?.id || 'LIQUIDEZ_EFECTIVO',fromFundName:src?.shortName || 'Líquido disponible',fromIsin:s.fromIsin,
    fromBroker:src?.broker || s.fromBroker || 'MyInvestor',toBroker:dst?.broker || s.toBroker || 'MyInvestor',
    toIsin:s.toIsin,toFundName:s.toFundName,toFundId:dst?.id || s.toFundId || 'cand_'+s.toIsin,
    amountEur:amount,sourcePct:num(100*amount/(src?.currentValueEur || state.modeConfig.liquidCapitalEur)),
    toCagr3yPct:s.toCagr3yPct,terPct:s.terPct,nav:s.nav,asOf:s.asOf,
    reason:`${r.streak} revisiones semanales consecutivas. ${s.reason}`};
}
