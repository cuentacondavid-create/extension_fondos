import { calculateSpanishIrpfTax, clamp, estimateOutOfMarketDragEur } from './math-engine.mjs';
import { getBrokerMeta } from './config-seed.mjs';
import './fund-onboarding.js';

export const DAY_MS = 86400000;
const finite = Number.isFinite;
const round = x => finite(x) ? +x.toFixed(4) : null;
const round2 = x => finite(x) ? Math.round(x * 100) / 100 : null;
const sum = list => list.reduce((s,n)=>s+n,0);
const mean = a => sum(a)/a.length;
const sd = a => {
  const m = mean(a);
  return Math.sqrt(sum(a.map(v=>(v-m)**2))/(a.length-1));
};
export const madridDate = (date = new Date()) => date.toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });
export const isValidIsoDate = (date) => typeof date === 'string' && /^\d{4}-\d\d-\d\d$/.test(date) &&
  finite(Date.parse(`${date}T00:00:00Z`)) && new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date;
export const isHedgedText = (text) => /\b(?:hedged|hdg|cubiert[oa])\b/i.test(String(text || ''));
export const isEtfProduct = (fund = {}, productMeta = {}) =>
  Boolean(fund.isETF) ||
  /ETF|COTIZAD/i.test(String(productMeta.tipo_producto || '')) ||
  /\bETF\b/i.test(String(fund.name || '')) ||
  /ETF/i.test(String(fund.productType || ''));

export const indexId = name => String(name || '').toUpperCase()
  .replace(/S&P/g,'SP').replace(/[^A-Z0-9]+/g,' ')
  .replace(/\bNET (TOTAL RETURN|RETURN|TR)\b/g,'NR').replace(/\bINDEX\b/g,'')
  .trim().replace(/ EUR$/,'').trim().replace(/ +/g,'_');

// Comprobación centralizada de elegibilidad fiscal (art. 94 LIRPF) y técnica
// para fondos en cartera y destinos candidatos.
export function evaluateTransferEligibility({ fund = {}, product = null, isDestination = false, now = Date.now(), modeConfig = {} } = {}) {
  const reasons = [];
  const meta = product?.m || {};
  const est = product?.s || {};
  const broker = fund.broker || '';
  const brokerMeta = getBrokerMeta(broker);
  const etf = isEtfProduct(fund, meta) || Boolean(product?.etf);

  if (etf) reasons.push('ETF excluido del régimen de traspasos');
  if (broker !== 'MyInvestor' || !brokerMeta.spanishTaxExempt) reasons.push('Entidad sin traspaso automático soportado (solo MyInvestor)');
  if (fund.traspasable_es === false || meta.traspasable_es === false) reasons.push('Fondo marcado como no traspasable');
  if (meta.disponible === false) reasons.push('Fondo no disponible según catálogo');
  if (product && meta.tipo_producto !== 'FONDO_INDEXADO') reasons.push('Producto no clasificado como FONDO_INDEXADO');
  if (product && est.politica_dividendos && est.politica_dividendos !== 'ACUMULACION') reasons.push('Clase no de acumulación');
  if (fund.income && fund.income !== 'Accumulation' && fund.income !== 'ACUMULACION') reasons.push('Clase de reparto o no verificada');

  const purchaseCur = fund.purchaseCurrency ?? 'EUR';
  const quoteCur = est.divisa_cotizacion ?? 'EUR';
  if (purchaseCur !== 'EUR' || quoteCur !== 'EUR') reasons.push('Divisa distinta de EUR');

  const fiscalEligible = !etf && broker === 'MyInvestor' && Boolean(brokerMeta.spanishTaxExempt) &&
    fund.traspasable_es !== false && meta.traspasable_es !== false &&
    (!product || (meta.tipo_producto === 'FONDO_INDEXADO' && est.politica_dividendos === 'ACUMULACION'));

  const verified = modeConfig?.verifiedFunds?.[fund.isin];
  const manualActive = Boolean(verified && finite(verified.at) && verified.at <= now && now - verified.at < 7 * DAY_MS && finite(verified.minimum) && verified.minimum >= 0);

  if (product) {
    if (!product.transferable) reasons.push('Traspasabilidad sin acreditar en catálogo o confirmación');
    if (isDestination && !product.eligible) reasons.push(...(product.failed || []).map(f => `Filtro catálogo: ${f}`));
  } else {
    reasons.push('Sin ficha ni confirmación vigente en el catálogo');
  }

  const allowedSource = Boolean(
    fiscalEligible && product?.transferable && meta.disponible === true && purchaseCur === 'EUR' && quoteCur === 'EUR'
  );
  const allowedDestination = Boolean(allowedSource && product?.eligible && est.divisa_cotizacion === 'EUR');

  return {
    fiscalEligible,
    allowedSource,
    allowedDestination,
    etf,
    manualActive,
    manualExpired: Boolean(verified && !manualActive),
    evidenceSource: meta.evidenceSource || (manualActive ? 'Confirmación manual MyInvestor' : null),
    reasons: [...new Set(reasons)],
  };
}

function series(rows=[]) {
  const prices = new Map();
  for (const {date,nav,close} of rows) {
    if (!isValidIsoDate(date) || !(finite(nav??close) && (nav??close)>0)) continue;
    prices.set(date,nav??close);
  }
  return prices;
}

// Último cierre común de cada mes completo. Nunca se empalman meses con huecos.
function returns(maps, now) {
  const month = date => Number(date.slice(0,4))*12+Number(date.slice(5,7))-1;
  const end = month(new Date(now).toISOString())-1, dates = new Map();
  for (const d of [...maps[0].keys()].sort()) {
    if (Number(d.slice(8))>=21 && maps.every(m=>m.has(d))) dates.set(month(d),d);
  }
  const common=[];
  for (let i=end; dates.has(i) && common.length<=60; i--) common.unshift(dates.get(i));
  return maps.map(m=>common.slice(1).map((d,i)=>m.get(d)/m.get(common[i])-1));
}

export function tracking(nav, benchmark, now=Date.now()) {
  const [a,b]=returns([series(nav),series(benchmark)],now);
  const cagr = (r,y)=>r.slice(-12*y).reduce((p,x)=>p*(1+x),1)**(1/y);
  const td = y => a.length>=12*y ? round(100*(cagr(a,y)-cagr(b,y))) : null;
  return {td_1y:td(1),td_3y:td(3),td_5y:td(5),
    te_3y:a.length>=36 ? round(100*Math.sqrt(12)*sd(a.map((x,i)=>x-b[i]).slice(-36))) : null};
}

function pearsonCorrelation(a, b) {
  if (!a || !b || a.length < 36 || a.length !== b.length) return null;
  const ma = mean(a), mb = mean(b);
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < a.length; i++) {
    const xa = a[i] - ma, xb = b[i] - mb;
    num += xa * xb;
    da += xa * xa;
    db += xb * xb;
  }
  if (da <= 1e-18 || db <= 1e-18) return null;
  return round(clamp(num / Math.sqrt(da * db), -1, 1));
}

function risk(held,total,rf,now) {
  if (!total || held.some(p=>!p.series?.length)) return null;
  const rows=returns(held.map(p=>series(p.series)),now);
  if (rows[0].length<36) return null;
  // La varianza de la serie ponderada equivale a wᵀΣw con pesos constantes.
  const monthly=rows[0].map((_,t)=>sum(held.map((p,i)=>rows[i][t]*p.value/total)));
  const sigma=sd(monthly);
  let v=1, peak=1, dd=0;
  for (const r of monthly) {
    v*=1+r;
    peak=Math.max(peak,v);
    dd=Math.min(dd,v/peak-1);
  }
  return {
    months:monthly.length,
    volatility_annual_pct:round(100*Math.sqrt(12)*sigma),
    sharpe_ratio:sigma>1e-12 ? round(Math.sqrt(12)*(mean(monthly)-((1+rf/100)**(1/12)-1))/sigma) : null,
    max_drawdown_pct:round(dd*100),
    methodology:'Estimación histórica aplicando pesos actuales constantes sobre cierres mensuales comunes (no refleja trayectorias con cambios de peso).',
  };
}

function solveXirr(flows) {
  if (flows.length < 2) return null;
  const t0 = Date.parse(`${flows[0].date}T00:00:00Z`);
  const tEnd = Date.parse(`${flows.at(-1).date}T00:00:00Z`);
  const spanDays = (tEnd - t0) / DAY_MS;
  if (!(spanDays > 0)) return null;
  const netSum = flows.reduce((s, f) => s + f.amount, 0);
  if (Math.abs(netSum) < 0.005) return 0;
  if (spanDays < 30) return null;

  const npv = (rate) => {
    const base = 1 + rate;
    if (!(base > 0)) return Infinity;
    let total = 0;
    for (const f of flows) {
      const yrs = (Date.parse(`${f.date}T00:00:00Z`) - t0) / (365.25 * DAY_MS);
      total += f.amount * Math.pow(base, -yrs);
    }
    return total;
  };

  let lo = -0.99, hi = 10.0;
  let fLo = npv(lo), fHi = npv(hi);
  while (finite(fLo) && finite(fHi) && fLo * fHi > 0 && hi < 10000) {
    hi *= 2;
    fHi = npv(hi);
  }
  if (!finite(fLo) || !finite(fHi) || fLo * fHi > 0) return null;
  for (let i = 0; i < 80; i++) {
    const mid = (lo + hi) / 2;
    const fMid = npv(mid);
    if (!finite(fMid)) return null;
    if (Math.abs(fMid) < 1e-7) return round2(mid * 100);
    if (fLo * fMid <= 0) {
      hi = mid;
      fHi = fMid;
    } else {
      lo = mid;
      fLo = fMid;
    }
  }
  return round2(((lo + hi) / 2) * 100);
}

/**
 * Calcula rentabilidad personal TWR y XIRR con fechas, tratando traspasos internos
 * como movimientos sin aportación externa.
 */
export function computePersonalPerformance(funds = [], operationsLedger = [], now = Date.now(), valuationPending = false) {
  const todayStr = madridDate(new Date(now));
  const totalCostEur = round2(sum(funds.map((f) => Math.max(0, Number(f.investedEur) || 0))));
  const endingValueEur = round2(sum(funds.map((f) => Math.max(0, Number(f.currentValueEur) || 0))));
  const gainEur = round2(endingValueEur - totalCostEur);
  const periodReturnPct = totalCostEur > 0 ? round2((100 * gainEur) / totalCostEur) : null;

  if (valuationPending) {
    return {
      gain_eur: gainEur,
      total_invested_eur: totalCostEur,
      ending_value_eur: endingValueEur,
      period_return_pct: null,
      twr_period_pct: null,
      twr_annualized_pct: null,
      xirr_pct: null,
      status_reason: 'Indeterminada: valoración pendiente o caducada en cartera.',
    };
  }

  let missingFlowDates = false;
  const flowsByDate = new Map();
  const addFlow = (date, amount) => {
    if (!(amount > 0)) return;
    if (!isValidIsoDate(date) || date > todayStr) {
      missingFlowDates = true;
      return;
    }
    flowsByDate.set(date, (flowsByDate.get(date) || 0) + amount);
  };

  for (const f of funds) {
    if (Array.isArray(f.lots) && f.lots.length) {
      for (const l of f.lots) {
        const c = Number(l.costEur ?? l.investedEur ?? 0);
        const dt = l.fiscalDate || l.date;
        if (l.incompleteHistory || !dt) missingFlowDates = true;
        else addFlow(dt, c);
      }
    } else if ((f.investedEur || 0) > 0) {
      if (isValidIsoDate(f.purchaseDate)) addFlow(f.purchaseDate, f.investedEur);
      else missingFlowDates = true;
    }
  }

  if (missingFlowDates || !flowsByDate.size || !(totalCostEur > 0)) {
    const zeroCase = Math.abs(gainEur) < 0.005 && totalCostEur > 0 && !missingFlowDates;
    return {
      gain_eur: gainEur,
      total_invested_eur: totalCostEur,
      ending_value_eur: endingValueEur,
      period_return_pct: periodReturnPct,
      twr_period_pct: zeroCase ? 0 : null,
      twr_annualized_pct: zeroCase ? 0 : null,
      xirr_pct: zeroCase ? 0 : null,
      status_reason: zeroCase ? 'Sin variación de precios (0 %).' : 'Indeterminada: faltan fechas válidas en los lotes de compra.',
    };
  }

  const dates = [...flowsByDate.keys()].sort();
  const xirrFlows = [
    ...dates.map((date) => ({ date, amount: -flowsByDate.get(date) })),
    { date: todayStr, amount: endingValueEur },
  ];
  const spanDays = (Date.parse(`${todayStr}T00:00:00Z`) - Date.parse(`${dates[0]}T00:00:00Z`)) / DAY_MS;
  let xirrPct = solveXirr(xirrFlows);
  let xirrReason = xirrPct == null ? (spanDays < 30 ? 'Plazo < 30 días (pendiente de anualizar).' : 'Sin solución convergente.') : null;

  // TWR: si ganancia neta es 0 y no hubo precios variables registrados, es exactamente 0 %
  let twrPeriodPct = null;
  let twrAnnualizedPct = null;
  let twrReason = null;

  if (dates.length === 1) {
    if (Math.abs(gainEur) < 0.005) {
      twrPeriodPct = 0;
      twrAnnualizedPct = 0;
      xirrPct = 0;
      xirrReason = null;
    } else {
      twrPeriodPct = periodReturnPct;
      if (spanDays >= 30 && twrPeriodPct != null && 1 + twrPeriodPct / 100 > 0) {
        twrAnnualizedPct = round2((Math.pow(1 + twrPeriodPct / 100, 365.25 / spanDays) - 1) * 100);
      } else {
        twrReason = 'Plazo < 30 días (rentabilidad del periodo calculada, sin anualizar).';
      }
    }
  } else {
    // Reconstruir valor previo a cada flujo intermedio si hay snapshots en operationsLedger o series diarias
    const activeCashOps = (operationsLedger || []).filter(
      (o) => o.status === 'ACTIVE' && (o.proposal?.fromIsin === 'CASH-EUR' || o.proposal?.operationType === 'APORTACION_LIQUIDO') && o.beforeSlice?.funds
    );
    const valBeforeByDate = new Map();
    for (const op of activeCashOps) {
      if (isValidIsoDate(op.toDate)) {
        const prevTotal = sum(op.beforeSlice.funds.map((f) => Math.max(0, Number(f.currentValueEur) || 0)));
        if (!valBeforeByDate.has(op.toDate)) valBeforeByDate.set(op.toDate, prevTotal);
      }
    }

    let factor = 1;
    let prevEndVal = flowsByDate.get(dates[0]);
    let canChain = true;
    for (let i = 1; i < dates.length; i++) {
      const d = dates[i];
      const flowAmt = flowsByDate.get(d);
      const valBefore = valBeforeByDate.get(d);
      if (valBefore == null || !(prevEndVal > 0)) {
        canChain = false;
        break;
      }
      factor *= valBefore / prevEndVal;
      prevEndVal = valBefore + flowAmt;
    }
    if (canChain && prevEndVal > 0) {
      factor *= endingValueEur / prevEndVal;
      twrPeriodPct = round2((factor - 1) * 100);
      if (spanDays >= 30 && factor > 0) {
        twrAnnualizedPct = round2((Math.pow(factor, 365.25 / spanDays) - 1) * 100);
      } else {
        twrReason = 'Plazo < 30 días (TWR del periodo calculada, sin anualizar).';
      }
    } else {
      twrReason = 'TWR indeterminada: faltan valoraciones previas en fechas intermedias de flujo.';
    }
  }

  return {
    gain_eur: gainEur,
    total_invested_eur: totalCostEur,
    ending_value_eur: endingValueEur,
    period_return_pct: periodReturnPct,
    twr_period_pct: twrPeriodPct,
    twr_annualized_pct: twrAnnualizedPct,
    xirr_pct: xirrPct,
    span_days: Math.max(0, Math.round(spanDays)),
    status_reason: twrReason || xirrReason || 'Calculada sobre fechas de flujo externas (sin contar traspasos internos).',
  };
}

export function product(entity, limit=1000, now=Date.now()) {
  const {isin,nombre:name,myinvestor_meta:m={},clasificacion:c={},estructura:s={},costes_y_replica:k={}}=entity;
  const asset=c.clase_activo || '', index=indexId(c.indice_referencia_id);
  const small=/SMALL|PEQUEN/.test(asset+' '+index), min=m.inversion_minima_eur;
  const etf=/ETF|COTIZAD/i.test(m.tipo_producto) || /\bETF\b/i.test(name);
  const transferable=m.traspasable_es===true && !etf && /^FONDO/.test(m.tipo_producto);
  const cap=small || /EMERG/.test(asset) ? 0.65 : 0.45;
  const checks={
    identificacion:!!globalThis.GFFundOnboarding.normalizeIsin(isin) && !!name && !!index && !!asset,
    disponibilidad:m.disponible===true, minimo:finite(min) && min>=0 && min<=limit,
    indexado:m.tipo_producto==='FONDO_INDEXADO', traspasable:transferable,
    acumulacion:s.politica_dividendos==='ACUMULACION',
    TER:finite(k.ter) && k.ter>=0 && k.ter<=cap,
    patrimonio:finite(s.aum_eur) && s.aum_eur>=(small || c.nicho===true ? 50 : 100),
    antiguedad:finite(s.antiguedad_meses) && s.antiguedad_meses>=12,
  };
  const failed=Object.keys(checks).filter(key=>!checks[key]);
  const indexCompatible = (!c.divisa_indice || c.divisa_indice === s.divisa_cotizacion) &&
    (c.indice_cubierto == null || c.indice_cubierto === s.divisa_cubierta);
  const comparable=(c.variante_indice ? c.variante_indice==='NET_RETURN' : /_NR$/.test(index)) && indexCompatible;
  const measured=entity.nav_history_daily && entity.benchmark_history_daily && comparable
    ? tracking(entity.nav_history_daily,entity.benchmark_history_daily,now) : {};
  const data={...k,...measured};
  if (!comparable) data.td_1y=data.td_3y=data.td_5y=data.te_3y=null;
  // El TE importado solo se admite si consta la frecuencia de cálculo.
  if (!finite(measured.te_3y) && k.frecuencia_te!=='MENSUAL_36') data.te_3y=null;
  const cost=finite(k.ter) && finite(k.costes_transaccion_kid) ? k.ter+k.costes_transaccion_kid : null;
  return {isin,name,asset,index,group:[index,s.divisa_cotizacion,s.divisa_cubierta].join('/'),
    min,transferable,etf,failed,eligible:!failed.length,cost,data,c,s,m,score:null,entity};
}

function score(p,minimum) {
  const {data:k,s,c,cost}=p;
  const short=!finite(k.td_3y), td=short ? k.td_1y : k.td_3y;
  const replica={FISICA_COMPLETA:70,FISICA_MUESTREO:c.numero_valores>1500 ? 70 : 60,SINTETICA:35}[k.metodo_replica];
  if (![td,k.te_3y,cost,minimum,replica,s.aum_eur,s.antiguedad_meses].every(finite) ||
      k.te_3y<0 || typeof k.prestamo_valores!=='boolean' || (k.prestamo_valores && !finite(k.ingreso_prestamo_pct))) return;
  const points={
    td:Math.max(0,clamp(100+td*250,0,100)-(short?10:0)),
    ter:clamp(100-300*(cost-minimum-0.03),0,100),
    te:clamp(100-400*(k.te_3y-0.05),0,100),
    aum:clamp(40+60*Math.log10(s.aum_eur/100)/Math.log10(20),0,100),
    estructura:replica+(s.antiguedad_meses>=36 ? 20 : 10)+(!k.prestamo_valores || k.ingreso_prestamo_pct>=70 ? 10 : 0),
  };
  p.components=points;
  p.score=round(0.4*points.td+0.25*points.ter+0.15*points.te+0.1*points.aum+0.1*points.estructura);
}

export function rankCatalog(entities,limit,now) {
  const products=entities.map(e=>product(e,limit,now)), floors=new Map();
  for (const p of products) if (p.eligible && finite(p.cost)) floors.set(p.group,Math.min(floors.get(p.group)??Infinity,p.cost));
  for (const p of products) if (p.eligible || p.etf) score(p,floors.get(p.group));
  return new Map(products.map(p=>[p.isin,p]));
}

function alternative(a,products,cfg,catalog,now,rejected=[]) {
  if (!a.index || !a.s?.divisa_cotizacion || typeof a.s?.divisa_cubierta!=='boolean') return;
  const elig = evaluateTransferEligibility({ fund: a.fund, product: catalog.get(a.isin), now, modeConfig: cfg });
  if (!a.etf && !elig.allowedSource) return;
  const b=products.find(p=>p.group===a.group && p.isin!==a.isin && p.eligible && finite(p.score) && p.min<=a.value);
  if (!b || (!finite(a.score) && !finite(a.data?.td_3y))) return;
  const delta=finite(a.score)?round(b.score-a.score):null;
  const gain=[b.data.td_3y,a.data.td_3y].every(finite)?round(b.data.td_3y-a.data.td_3y):null;
  if (gain != null && gain <= 0) {
    rejected.push({ current_isin: a.isin, recommended_isin: b.isin, reason: `Sin mejora de réplica neta (${gain} pp/año)` });
    return;
  }
  if (delta<8 && gain<0.08) return;
  const base=1+(cfg.expectedReturnPct??0)/100;
  const old=base+a.data.td_3y/100, next=base+b.data.td_3y/100;
  const gFrom = String(a.entity?.gestora || a.fund?.gestora || '').toLowerCase();
  const gTo = String(b.entity?.gestora || '').toLowerCase();
  const daysOutEst = gFrom && gTo && gFrom === gTo ? 1 : 4.5;
  const isharesLegs = (gFrom === 'ishares' ? 1 : 0) + (gTo === 'ishares' ? 1 : 0);
  const swingEstEur = round2(a.value * 0.0012 * isharesLegs);
  const switchDragEur = estimateOutOfMarketDragEur(a.value, gFrom, gTo, (next - 1) * 100, false);
  const expectedAnnualGainEur = gain != null ? round2(a.value * (gain / 100)) : null;
  const paybackYears = expectedAnnualGainEur > 0 ? round(switchDragEur / expectedAnnualGainEur) : null;
  const adverseSwitchDragEur = estimateOutOfMarketDragEur(a.value, gFrom, gTo, 20, false);
  const costBreakdown = {
    expected_annual_gain_eur: expectedAnnualGainEur,
    estimated_switch_cost_eur: switchDragEur,
    swing_estimate_eur: swingEstEur,
    swing_verified_by_product: false,
    days_out_estimated: daysOutEst,
    days_out_note: 'Estimación orientativa; plazo máximo CNMV 5–8 días hábiles.',
    payback_years: paybackYears,
    adverse_scenario_cost_eur: adverseSwitchDragEur,
  };
  const swap={current_fund_id:a.fund.id,current_broker:a.fund.broker,current_isin:a.isin,current_name:a.name,recommended_isin:b.isin,recommended_name:b.name,
    amount_eur:a.value,score_delta:delta,td_improvement_pct:gain,cost_breakdown:costBreakdown,
    reason:[delta!=null && 'Diferencia de puntuación de '+delta+' puntos (solo comparativa de catálogo)',gain!=null && 'Diferencia estimada de réplica de '+gain+' pp anuales (no garantizada)'].filter(Boolean).join('. ')};
  if (!a.etf) {
    const net15 = gain == null ? null : round2(a.value * (next**15 - old**15) - switchDragEur);
    if (net15 != null && net15 <= 0) {
      rejected.push({ current_isin: a.isin, recommended_isin: b.isin, reason: 'Sin ahorro neto estimado tras costes de cambio' });
      return;
    }
    return {...swap,type:'DIRECT_SWAP_TAX_FREE',projected_savings_15y_eur:net15};
  }
  if (!(gain>0 && old>0 && finite(a.fund.investedEur))) return;
  const tax=calculateSpanishIrpfTax(Math.max(0,a.value-a.fund.investedEur),cfg.priorBaseEur);
  const totalCost = tax + switchDragEur;
  const years = totalCost < a.value ? Math.log(a.value / (a.value - totalCost)) / Math.log(next / old) : Infinity;
  if (years < (cfg.horizonYears ?? 15)) {
    return { ...swap, type: 'TAXABLE_ETF_SALE', tax_estimate_eur: tax, breakeven_years: round(years) };
  }
  rejected.push({ current_isin: a.isin, recommended_isin: b.isin, reason: 'Venta ETF sin recuperación neta en el horizonte configurado' });
}

function overlap(a,b) {
  if (!a || !b || !Object.keys(a).length || !Object.keys(b).length) return null;
  return round(sum(Object.entries(a).map(([k,v])=>Math.min(v,b[k]??0))));
}

function aggregateWeightedMap(held, total, getter) {
  const acc = new Map();
  let covered = 0;
  for (const h of held) {
    const map = getter(h);
    if (!map || !Object.keys(map).length) continue;
    covered += h.value;
    for (const [k, v] of Object.entries(map)) {
      if (!finite(v)) continue;
      acc.set(k, (acc.get(k) || 0) + (h.value / total) * v);
    }
  }
  return {
    coverage_pct: total > 0 ? round2((100 * covered) / total) : 0,
    breakdown: [...acc.entries()]
      .map(([name, pct]) => ({ name, pct: round2(pct) }))
      .sort((a, b) => b.pct - a.pct),
  };
}

export function diagnostics(funds,catalog,cfg,now=Date.now(),operationsLedger=[]) {
  const held=funds.filter(f=>f.currentValueEur>0).map(fund=>{
    const p=catalog.get(fund.isin);
    const ter = fund.terPct !== undefined ? fund.terPct : p?.data.ter;
    return {...p,fund,isin:fund.isin,name:fund.name,value:fund.currentValueEur,
      ter,td:p?.data.td_3y,series:p?.entity.nav_history_daily??fund.nav_history_daily};
  });
  const total=sum(held.map(p=>p.value)), alerts=[], overlaps=[], correlations=[];
  const pending=funds.some(f=>f.valuationPending);
  const feesIncomplete=held.some(p=>p.ter==null);
  const weighted=k=>!pending && total && held.every(p=>finite(p[k])) ? round(sum(held.map(p=>p.value*p[k]))/total) : null;

  for (const [i,a] of held.entries()) {
    if (a.asset) {
      if (a.asset.startsWith('RF') && a.s.divisa_cubierta===false && a.entity.exposicion_no_eur_pct>20)
        alerts.push({code:'CURRENCY_RISK_BONDS',isin:a.isin,fundId:a.fund.id});
      if (a.asset.startsWith('RV') && a.s.divisa_cubierta===true) alerts.push({code:'UNNECESSARY_HEDGE_COST',isin:a.isin,fundId:a.fund.id});
    }
    for (const b of held.slice(i+1)) {
      if (a.fund.id===b.fund.id) continue;
      if (a.asset && b.asset) {
        const geo=overlap(a.entity.exposicion_geografica,b.entity.exposicion_geografica);
        const sector=overlap(a.entity.exposicion_sectorial,b.entity.exposicion_sectorial);
        const sameIndex = Boolean(a.index && a.index === b.index);
        const pair={
          isins:[a.isin,b.isin],
          fundIds:[a.fund.id,b.fund.id],
          geographic_pct:geo,
          sector_pct:sector,
          same_index:sameIndex,
          overlap_kind: sameIndex ? 'MISMO_INDICE' : 'SIMILITUD_GEO_SECTOR',
        };
        overlaps.push(pair);
        const ids=[a.index,b.index];
        if ((a.asset===b.asset && Math.max(geo,sector)>60) ||
          sameIndex ||
          (ids.includes('MSCI_WORLD_NR') && ids.includes('SP_500_NR')) ||
          (ids.includes('MSCI_ACWI_NR') && ids.includes('MSCI_EMERGING_MARKETS_NR'))) alerts.push({code:'OVERLAP',...pair});
      }
      if (a.series?.length && b.series?.length) {
        const [ra, rb] = returns([series(a.series), series(b.series)], now);
        const corr = pearsonCorrelation(ra, rb);
        correlations.push({
          fundIds: [a.fund.id, b.fund.id],
          isins: [a.isin, b.isin],
          names: [a.fund.shortName || a.name, b.fund.shortName || b.name],
          months: ra.length,
          correlation: ra.length >= 36 ? corr : null,
          same_index: Boolean(a.index && a.index === b.index),
        });
      }
    }
  }

  const byCountry = aggregateWeightedMap(held, total, (h) => h.entity?.exposicion_geografica);
  const bySector = aggregateWeightedMap(held, total, (h) => h.entity?.exposicion_sectorial);
  const byIndex = aggregateWeightedMap(held, total, (h) => (h.index ? { [h.index]: 100 } : null));
  const byCurrency = aggregateWeightedMap(held, total, (h) => {
    const noEur = h.entity?.exposicion_no_eur_pct;
    const cur = h.s?.divisa_cotizacion || h.fund?.purchaseCurrency;
    if (!cur) return null;
    if (h.s?.divisa_cubierta === true) return { [`${cur} (Cubierto)`]: 100 };
    if (finite(noEur)) return { EUR: round2(100 - noEur), 'No EUR': round2(noEur) };
    return { [cur]: 100 };
  });

  const riskMetrics = pending ? null : risk(held, total, cfg.riskFreePct ?? 2.85, now);
  const personalPerformance = computePersonalPerformance(funds, operationsLedger, now, pending);
  const products=[...catalog.values()].sort((a,b)=>(b.score??-1)-(a.score??-1));
  const rejectedAlternatives = [];
  const swaps = pending ? [] : held.map(a=>alternative(a,products,cfg,catalog,now,rejectedAlternatives)).filter(Boolean);

  return {
    portfolio_summary:{
      total_value_eur:pending?null:+total.toFixed(2),
      weighted_ter_pct:weighted('ter'),
      fees_incomplete: feesIncomplete,
      known_fee_funds: funds.filter(f => f.terPct != null).length,
      total_fee_funds: funds.length,
      annual_cost_eur:weighted('ter')==null ? null : +(sum(held.map(p=>p.ter*p.value))/100).toFixed(2),
      weighted_td_3y_pct:weighted('td'),
      portfolio_score:weighted('score'),
      risk_metrics: riskMetrics,
      risk_unavailable_reason: pending ? 'Valoración pendiente en cartera.' : riskMetrics ? null : 'Se requieren al menos 36 cierres mensuales comunes continuos.',
      personal_performance: personalPerformance,
    },
    diversification: {
      by_country: byCountry,
      by_sector: bySector,
      by_currency: byCurrency,
      by_index: byIndex,
      correlations,
    },
    myinvestor_swaps: swaps,
    rejected_alternatives: rejectedAlternatives,
    portfolio_alerts:alerts,overlaps,
    catalog:products.map(({isin,name,index,score,components,failed,data,min,m})=>({isin,name,index,score,components,failed,td_3y:data.td_3y,te_3y:data.te_3y,min,evidenceSource:m?.evidenceSource||null}))};
}
