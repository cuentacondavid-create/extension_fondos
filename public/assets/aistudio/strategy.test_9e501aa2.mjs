import test from 'node:test';
import assert from 'node:assert/strict';
import {diagnostics,indexId,product,rankCatalog,tracking} from './quant.mjs';
import {rebalance,periodBudget,deductCash} from './proposals-engine.mjs';
import {evaluateSwedroe525Band} from './math-engine.mjs';
import {telegramReport,dueSlot} from './telegram.mjs';
import {analyze} from './analysis.mjs';
import {evaluateDividendHealth,computeMomentumAndTrend} from './satellite-engine.mjs';
import {DEFAULT_MODE_CONFIG,DEFAULT_SLIDERS} from './config-seed.mjs';
import {validateList} from './public-catalog.mjs';

const ids=['IE0032126645','IE00BYX5MX67','IE0031786696','IE00B18GC888'];
const entity=(i=0)=>({
  isin:ids[i],nombre:'Fondo '+i,
  myinvestor_meta:{disponible:true,traspasable_es:true,tipo_producto:'FONDO_INDEXADO',inversion_minima_eur:0.01},
  clasificacion:{indice_referencia_id:'MSCI World Index NR',clase_activo:'RV_DESARROLLADA',variante_indice:'NET_RETURN'},
  estructura:{aum_eur:2000,antiguedad_meses:36,politica_dividendos:'ACUMULACION',divisa_cotizacion:'EUR',divisa_cubierta:false},
  costes_y_replica:{ter:0.1,costes_transaccion_kid:0.01,metodo_replica:'FISICA_COMPLETA',prestamo_valores:false,td_3y:0,te_3y:0.05,frecuencia_te:'MENSUAL_36'}
});
const now=Date.UTC(2026,11,16);
const fixture=(values,weights,cash=0)=>{
  const modeConfig={...DEFAULT_MODE_CONFIG,mode:'FONDO_MAS_LIQUIDO',liquidCapitalEur:cash,
    targetWeights:Object.fromEntries(weights.map((w,i)=>[i,w]))};
  const funds=values.map((v,i)=>({name:'Fondo '+i,id:String(i),isin:ids[i],currentValueEur:v,investedEur:v,
    riskTier:'ALTO',broker:'MyInvestor',cagr3yPct:0,terPct:0.1,sharpe3y:0,navDate:'2026-12-16'}));
  return {funds,sliders:DEFAULT_SLIDERS,modeConfig};
};
const run=(s,entities=ids.map((_,i)=>entity(i)),ts=now)=>analyze(s,ts,{catalog:rankCatalog(entities,undefined,ts)});
const monthly=(fn,n=37)=>Array.from({length:n},(_,i)=>({date:new Date(Date.UTC(2026,11-n+i,26)).toISOString().slice(0,10),nav:fn(i)}));

test('límites de la regla 5/25, objetivos pequeños y cero',()=>{
  for (const [w,t,result] of [[65,60,false],[65.001,60,true],[7.5,10,false],[1.26,1,true],[0,0,false],[0.001,0,true]])
    assert.equal(evaluateSwedroe525Band(w,t).triggered,result);
});
test('el efectivo cubre el déficit sin traspasos. El DCA descuenta la cuota una sola vez',()=>{
  const s=fixture([600,400],[50,50],600);s.modeConfig.dcaMonths=3;
  const {proposals}=run(s);
  assert.deepEqual(proposals.map(p=>[p.toIsin,p.amountEur]),[[ids[1],200]]);
  deductCash(s.modeConfig,200,'2026-12');
  assert.equal(periodBudget(s.modeConfig,'2026-12'),0);
  assert.equal(periodBudget(s.modeConfig,'2027-01'),200);
});
test('reparto exacto, incluso dentro de banda, y reasignación de mínimos',()=>{
  const s=fixture([500,300,200],[50,30,20],10.01);
  assert.deepEqual(run(s).proposals.map(p=>p.amountEur),[5.01,3,2]);
  const list=[entity(),entity(1),entity(2)];
  list[2].myinvestor_meta.inversion_minima_posterior_eur=3;
  const result=run(s,list).analysis.rebalancing_plan;
  assert.equal(result.unallocated_eur,2);
  assert.equal(result.cash_flow_allocation[2].suggested_contribution_eur,0);
  const a=fixture([800,150,50],[40,30,30],10);
  list[1].myinvestor_meta.inversion_minima_eur=5;
  assert.equal(run(a,list).proposals[0].amountEur,10);
});
test('registrar una aportación parcial conserva el reparto de las demás',()=>{
  const s=fixture([800,150,50],[40,30,30],100);
  const [first,second]=run(s).proposals;
  deductCash(s.modeConfig,first.amountEur,undefined,first.toFundId);
  s.funds[1].currentValueEur+=first.amountEur;
  const remaining=run(s).proposals.filter(p=>p.fromIsin==='CASH-EUR');
  assert.deepEqual(remaining.map(p=>p.amountEur),[second.amountEur]);
});
test('mayor excedente contra mayor déficit, porcentaje sobre saldo inicial y límites',()=>{
  const snap=run(fixture([700,200,100],[40,30,30]));
  const moves=snap.analysis.rebalancing_plan.tax_free_transfers;
  assert.deepEqual(moves.map(p=>[p.amount_eur,p.source_pct]),[[200,28.57],[100,14.29]]);
  const msg=telegramReport(snap);
  assert.match(msg,/^Gestor de Fondos\n\nTraspasar|^Gestor de Fondos\n\nTotal en traspasos/);
  assert.ok(msg.indexOf(ids[0])<msg.indexOf('Motivos'));
  assert.ok(msg.includes(ids[2]) && msg.includes('28,57 %') && msg.includes('200,00 €'));
});
test('bloqueos de ETF, otro bróker, mínimo y valoración sin confirmar',()=>{
  for (const patch of [{isETF:true},{broker:'XTB'},{traspasable_es:false},{valuationPending:true}]) {
    const s=fixture([750,250],[50,50]);Object.assign(s.funds[0],patch);
    assert.equal(run(s).proposals.length,0);
  }
  const b=entity(1);b.myinvestor_meta.inversion_minima_eur=500;
  assert.equal(run(fixture([750,250],[50,50]),[entity(),b]).proposals.length,0);
  const s=fixture([750,250],[50,50],200);s.funds[1].valuationPending=true;
  assert.equal(run(s).proposals.length,0);
});
test('filtros duros y comparación relativa dentro del mismo índice',()=>{
  const a=entity(),b=entity(1);
  assert.equal(indexId('MSCI World Net Total Return EUR'),'MSCI_WORLD_NR');
  assert.equal(indexId('S&P 500 Net TR EUR'),'SP_500_NR');
  b.costes_y_replica.ter=0.18;
  const list=rankCatalog([a,b]);
  assert.equal(list.get(ids[0]).score,100);
  assert.equal(list.get(ids[1]).score,96.25);
  for (const [field,key,val] of [['estructura','aum_eur',99],['estructura','antiguedad_meses',11],
    ['costes_y_replica','ter',0.46],['myinvestor_meta','disponible',false],['myinvestor_meta','inversion_minima_eur',1001],
    ['myinvestor_meta','tipo_producto','ETF'],['estructura','politica_dividendos','REPARTO']]) {
    const f=entity();f[field][key]=val;assert.equal(product(f).eligible,false);
  }
  delete a.costes_y_replica.frecuencia_te;
  assert.equal(rankCatalog([a]).get(ids[0]).score,null);
  assert.throws(()=>validateList([b,b]));
});
test('TD y TE con 36 rentabilidades, sin inventar cierres ni datos de riesgo',()=>{
  const a=monthly(i=>100*1.01**(i/12)),b=monthly(i=>100*1.011**(i/12));
  assert.deepEqual(tracking(a,b,now),{td_1y:-0.1,td_3y:-0.1,td_5y:null,te_3y:0});
  b.splice(5,1);
  assert.equal(tracking(a,b,now).td_3y,null);
  const s=fixture([500,500],[50,50]);
  s.funds[0].nav_history_daily=monthly(i=>1.01**Math.ceil(i/2)*0.99**Math.floor(i/2));
  s.funds[1].nav_history_daily=monthly(i=>0.99**Math.ceil(i/2)*1.01**Math.floor(i/2));
  const stats=diagnostics(s.funds,new Map(),{},now).portfolio_summary.risk_metrics;
  assert.equal(stats.volatility_annual_pct,0);
  assert.equal(stats.sharpe_ratio,null);
});
test('alternativas, divisa, solapamiento y venta de ETF con umbral de recuperación',()=>{
  const a=entity(),b=entity(1),c=entity(2);
  a.costes_y_replica.td_3y=-0.08;c.estructura.divisa_cubierta=true;
  a.exposicion_geografica=c.exposicion_geografica={US:65};
  const s=fixture([800,200],[80,20]);s.funds[1].isin=c.isin;
  const report=run(s,[a,b,c]).analysis;
  assert.equal(report.myinvestor_swaps[0].type,'DIRECT_SWAP_TAX_FREE');
  assert.ok(report.myinvestor_swaps[0].projected_savings_15y_eur>0);
  assert.deepEqual(report.portfolio_alerts.map(a=>a.code),['OVERLAP','UNNECESSARY_HEDGE_COST']);
  a.myinvestor_meta.tipo_producto='ETF';
  assert.equal(run(s,[a,b,c]).analysis.myinvestor_swaps[0].type,'TAXABLE_ETF_SALE');
  s.funds[0].investedEur=100;
  assert.equal(run(s,[a,b,c]).analysis.myinvestor_swaps.length,0);
});
test('franjas de Madrid en invierno y verano, reinicio y desactivación',()=>{
  const cfg={enabled:true,autoSendOnDrift:true,botToken:'test',chatId:'test',dailyReports:2};
  const due=(stamp,lastSlot)=>dueSlot(cfg,{lastSlot},new Date(stamp));
  assert.equal(due('2026-12-16T08:59Z'),null);
  assert.equal(due('2026-12-16T09:00Z'),'2026-12-16/10');
  assert.equal(due('2026-12-16T17:59Z','2026-12-16/10'),null);
  assert.equal(due('2026-07-01T17:00Z','2026-07-01/10'),'2026-07-01/19');
  cfg.dailyReports=1;
  assert.equal(due('2026-07-01T18:00Z','2026-07-01/19'),null);
  cfg.enabled=false;
  assert.equal(due('2026-12-16T09:01Z'),null);
});

test('1.000 carteras deterministas conservan el presupuesto y no agotan un origen dos veces',()=>{
  let seed=427;
  const random=n=>{seed=seed*16807%2147483647;return seed%n;};
  const catalog=rankCatalog(ids.map((_,i)=>entity(i)));
  for (let k=0;k<1000;k++) {
    const cash=random(100000);
    const s=fixture(ids.map(()=>random(500000)/100),[55,30,10,5],cash/100);
    const rows=s.funds.map(position=>({position,targetWeightPct:s.modeConfig.targetWeights[position.id],currentWeightPct:0}));
    const {plan,proposals}=rebalance(rows,s.modeConfig,s.sliders,catalog);
    const amounts=s.funds.map(f=>Math.round(f.currentValueEur*100));
    const total=amounts.reduce((a,b)=>a+b,0)+cash;
    let used=0;
    for (const p of proposals) {
      const n=Math.round(100*p.amountEur);
      assert.ok(n>0 && p.sourcePct<=100);
      if (p.fromIsin==='CASH-EUR') used+=n;
      else amounts[p.fromFundId]-=n;
      amounts[p.toFundId]+=n;
    }
    assert.equal(used,cash);
    assert.ok(amounts.every(n=>n>=0));
    assert.equal(amounts.reduce((a,b)=>a+b,0),total);
    if (plan.tax_free_transfers.length) amounts.forEach((v,i)=>assert.ok(Math.abs(v-total*rows[i].targetWeightPct/100)<1.001));
  }
});

test('la versión corta del aviso conserva identificadores completos',()=>{
  const snap=run(fixture([750,250],[50,50]));
  const p=snap.proposals[0];
  snap.proposals=Array(40).fill({...p,fromFundName:'A & B '.repeat(30),toFundName:'C'.repeat(200)});
  const msg=telegramReport(snap);
  assert.ok(msg.length<=4000 && msg.includes('Plan parcial') && msg.includes('Motivos'));
  assert.equal(msg.split(ids[0]).length,msg.split(ids[1]).length);
});

test('revisión de un nivel vacío exige confirmaciones y catálogo vigente',async()=>{
  const {portfolioKey}=await import('./weekly-review.mjs');
  const s=fixture([1000],[100],200);
  delete s.modeConfig.targetWeights;
  const target=entity(3),r=s.weeklyReview={key:portfolioKey(s),at:now,streak:1,
    signal:{tier:'MEDIO',cash:true,fromIsin:'CASH-EUR',toIsin:ids[3],toFundName:target.nombre,nav:100}};
  assert.equal(run(s,[entity(),target]).analysis.rebalancing_plan.pending_candidate.amount_eur,200);
  r.streak=2;
  assert.equal(run(s,[entity(),target]).proposals[0].toIsin,ids[3]);
  target.myinvestor_meta.disponible=false;
  assert.equal(run(s,[entity(),target]).proposals.length,0);
  assert.equal(run(s,[entity(),target]).analysis.rebalancing_plan.pending_candidate,undefined);
});

test('cotizaciones vencidas, ficha sin puntuación y riesgo de divisa',()=>{
  const s=fixture([700,300],[50,50]);
  s.funds[0].navDate='2001-01-01';
  const a=entity();
  a.clasificacion.clase_activo='RF_GLOBAL';a.exposicion_no_eur_pct=21;
  delete a.costes_y_replica.costes_transaccion_kid;
  const result=run(s,[a,entity(1)]);
  assert.equal(result.proposals.length,0);
  assert.equal(result.analysis.portfolio_summary.portfolio_score,null);
  assert.ok(result.analysis.portfolio_alerts.some(a=>a.code==='CURRENCY_RISK_BONDS'));
  assert.ok(result.analysis.portfolio_alerts.some(a=>a.code==='PENDING_VALUATION'));
});

test('la presencia en el buscador por sí sola no acredita un traspaso',()=>{
  const [f]=validateList([{codigoIsin:ids[0],nombre:'Fondo',tipoProductoEnum:'FONDOS_INDEXADOS',
    impMinPrimeraSubs:1,ter:0.1,fondoDistribucion:false}]);
  assert.equal(f.myinvestor_meta.disponible,true);
  assert.equal(product(f).transferable,false);
});

test('Lote 1: mismo ISIN en dos entidades identifica posición y entidad exactas',()=>{
  const s=fixture([400,400,200],[20,30,50]);
  s.funds[1].isin=ids[0];
  s.funds[1].broker='XTB';
  s.funds[1].id='xtb-dup';
  s.modeConfig.targetWeights={'0':20,'xtb-dup':30,'2':50};
  const snap=run(s);
  assert.equal(snap.proposals.length,1);
  assert.equal(snap.proposals[0].fromFundId,'0');
  assert.equal(snap.proposals[0].fromBroker,'MyInvestor');
  assert.equal(snap.proposals[0].toFundId,'2');
  assert.ok(snap.analysis.portfolio_alerts.some(a=>a.code==='LOCKED_TAX_FRICTION' && a.fundId==='xtb-dup'));
});

test('Lote 1: fechas navDate ausente, imposible, futura, 8 días válida y 9 días bloqueada',()=>{
  const base=fixture([700,300],[50,50]);
  for (const bad of [undefined,'','2026-02-30','2026-12-17','2026-12-07']) {
    const s=structuredClone(base);
    if (bad===undefined) delete s.funds[0].navDate;
    else s.funds[0].navDate=bad;
    const snap=run(s);
    assert.equal(snap.analyzed[0].position.valuationPending,true,`Debe bloquear navDate=${bad}`);
    assert.equal(snap.proposals.length,0);
    assert.ok(snap.analysis.portfolio_alerts.some(a=>a.code==='PENDING_VALUATION_DETAIL'));
  }
  const eightDays=structuredClone(base);
  eightDays.funds[0].navDate='2026-12-08';
  const snap8=run(eightDays);
  assert.equal(snap8.analyzed[0].position.valuationPending,false);
  assert.equal(snap8.proposals.length,1);

  const manual=structuredClone(base);
  manual.funds[0].navDate='2001-01-01';
  manual.funds[0].valuationSource='manual';
  manual.funds[0].valuationConfirmedAt='2026-12-16T10:00:00Z';
  assert.equal(run(manual).analyzed[0].position.valuationPending,false);
});

test('Lote 1: confirmación manual caducada, veto negativo, mínimo desconocido y quotePatch seguro',async()=>{
  await import('./fund-onboarding.js');
  const {catalogFor}=await import('./public-catalog.mjs');
  const s=fixture([800,200],[50,50]);
  s.modeConfig.verifiedFunds={
    [ids[0]]:{minimum:1,at:now-8*86400000},
    [ids[1]]:{minimum:1,at:now-86400000},
  };
  const e0=entity(0),e1=entity(1);
  e1.myinvestor_meta.disponible=false;
  const snap=analyze(s,now,{catalog:rankCatalog([e0,e1],undefined,now)});
  const v0=snap.verification.find(v=>v.isin===ids[0]);
  const v1=snap.verification.find(v=>v.isin===ids[1]);
  assert.equal(v0.verified,false);
  assert.equal(v0.manualExpired,true);
  assert.equal(v1.verified,false);
  assert.equal(v1.negativeVeto,true);

  const e2=entity(0);e2.myinvestor_meta.inversion_minima_eur=null;
  assert.equal(product(e2).eligible,false);
  const e3=entity(0);e3.estructura.politica_dividendos='REPARTO';
  assert.equal(product(e3).eligible,false);

  const negCatalog=catalogFor({
    funds:[s.funds[0]],
    modeConfig:{...s.modeConfig,verifiedFunds:{[ids[0]]:{minimum:1,at:now-1000}}},
  },now).catalog;
  assert.ok(negCatalog.has(ids[0]));

  const fund={isin:'IE0032126645',name:'Vanguard U.S. 500 EUR Acc',units:10,navCurrent:100,navDate:'2026-12-15',currentValueEur:1000,purchaseCurrency:'EUR'};
  const pBadIsin=globalThis.GFFundOnboarding.quotePatch(fund,{isin:'IE0000000000',navCurrent:999,navDate:'2026-12-16',navCurrency:'EUR'},now);
  assert.equal(pBadIsin.navCurrent,undefined);
  assert.match(pBadIsin.quoteWarning,/ISIN distinto/);
  const pHedged=globalThis.GFFundOnboarding.quotePatch(fund,{isin:'IE0032126645',name:'Vanguard U.S. 500 EUR Hedged Acc',navCurrent:50,navDate:'2026-12-16',navCurrency:'EUR'},now);
  assert.equal(pHedged.navCurrent,undefined);
  assert.match(pHedged.quoteWarning,/Cobertura distinta/);
  const pFuture=globalThis.GFFundOnboarding.quotePatch(fund,{isin:'IE0032126645',name:'Vanguard U.S. 500 EUR Acc',navCurrent:105,navDate:'2026-12-20',navCurrency:'EUR'},now);
  assert.equal(pFuture.navCurrent,undefined);
  assert.match(pFuture.quoteWarning,/inválida o futura/);
});

test('Lote 2: FIFO exacto (10 a 10 € + 10 a 15 €, traspaso de 12 arrastra 130 € y deja 120 €), fracciones, gastos y legado',async()=>{
  const {applyOperationInMemory,consumeLotsFifo}=await import('./operations.mjs');
  const lots=[
    {lotId:'l1',date:'2025-01-10',units:10,buyNav:10,costEur:100},
    {lotId:'l2',date:'2025-06-10',units:10,buyNav:15,costEur:150},
  ];
  const fifo=consumeLotsFifo(lots,12,20,250,'2026-12-16',{fromBroker:'MyInvestor',toBroker:'MyInvestor',feesEur:2.5});
  assert.equal(fifo.carriedCostEur,130);
  assert.equal(fifo.remainingCostEur,120);
  assert.equal(fifo.carriedCostEur+fifo.remainingCostEur,250);
  assert.equal(fifo.incomplete,false);
  assert.equal(fifo.movedLots[0].fiscalDate,'2025-01-10');
  assert.equal(fifo.movedLots[0].entryDate,'2026-12-16');
  assert.equal(fifo.movedLots[0].feesEur,2.5);
  assert.equal(fifo.remainingLots.length,1);
  assert.equal(fifo.remainingLots[0].units,8);

  // Fracciones y traspaso total
  const frac=consumeLotsFifo([{lotId:'lf',date:'2025-03-01',units:3,buyNav:10,costEur:30}],1.125,3,30,'2026-12-16',{});
  assert.equal(frac.carriedCostEur+frac.remainingCostEur,30);
  const full=consumeLotsFifo(lots,20,20,250,'2026-12-16',{});
  assert.equal(full.carriedCostEur,250);
  assert.equal(full.remainingLots.length,0);

  // Cartera antigua sin lotes conserva saldos y marca historial incompleto sin inventar fecha
  const legacyState=fixture([500,500],[50,50]);
  legacyState.funds[0].units=5;
  const legacyRes=applyOperationInMemory(legacyState,[],{
    proposal:{id:'p1',operationType:'TRASPASO_PARCIAL',fromFundId:'0',fromIsin:ids[0],fromFundName:'F0',fromBroker:'MyInvestor',toBroker:'MyInvestor',toFundId:'1',toIsin:ids[1],toFundName:'F1',amountEur:250},
    mode:'ESTIMATE',
  },now);
  assert.equal(legacyRes.state.funds[0].investedEur,250);
  assert.equal(legacyRes.state.funds[1].investedEur,750);
  assert.equal(legacyRes.counterfactuals[0].lotHistoryIncomplete,true);
  assert.equal(legacyRes.state.funds[1].lots[0].fiscalDate,null);
});

test('Lote 2: sustitución de estimación por liquidación real sin duplicar, idempotencia, deshacer, validación y recuperación',async()=>{
  const os=await import('node:os');
  const fs=await import('node:fs');
  const path=await import('node:path');
  const {applyOperationInMemory,undoOperationInMemory,validateFundsArray}=await import('./operations.mjs');
  const {commitOperationBundle,recoverPendingJournal}=await import('./storage-notify.mjs');

  const s=fixture([250,100],[50,50]);
  s.funds[0].units=20;s.funds[0].navCurrent=12.5;
  s.funds[0].lots=[
    {lotId:'l1',date:'2025-01-10',units:10,buyNav:10,costEur:100},
    {lotId:'l2',date:'2025-06-10',units:10,buyNav:15,costEur:150},
  ];
  s.funds[1].units=10;s.funds[1].navCurrent=10;
  s.funds[1].lots=[{lotId:'d1',date:'2025-02-01',units:10,buyNav:10,costEur:100}];
  const prop={id:'p2',operationType:'TRASPASO_PARCIAL',fromFundId:'0',fromIsin:ids[0],fromFundName:'F0',fromBroker:'MyInvestor',toBroker:'MyInvestor',toFundId:'1',toIsin:ids[1],toFundName:'F1',amountEur:150};

  // Estimación con clave idempotente
  const est=applyOperationInMemory(s,[],{proposal:prop,mode:'ESTIMATE',clientRequestId:'req-1'},now);
  assert.equal(est.state.operationsLedger.length,1);
  assert.equal(est.counterfactuals.length,1);

  // Reenvío por doble clic o pérdida de respuesta -> no duplica
  const replay=applyOperationInMemory(est.state,est.counterfactuals,{proposal:prop,mode:'ESTIMATE',clientRequestId:'req-1'},now);
  assert.equal(replay.idempotentReplay,true);
  assert.equal(replay.state.operationsLedger.length,1);

  // Confirmar liquidación real sustituye la estimación con el mismo opId (sin duplicar)
  const settled=applyOperationInMemory(est.state,est.counterfactuals,{
    replaceOpId:est.opId,
    mode:'CONFIRMED_SETTLEMENT',
    clientRequestId:'req-2',
    settlement:{fromEffectiveDate:'2026-12-14',toEffectiveDate:'2026-12-16',fromAmountEur:150,fromUnits:12,fromNav:12.5,toAmountEur:148,toUnits:14.8,toNav:10,feesEur:2},
  },now);
  assert.equal(settled.opId,est.opId);
  assert.equal(settled.state.operationsLedger.length,1);
  assert.equal(settled.counterfactuals.length,1);
  assert.equal(settled.counterfactuals[0].mode,'CONFIRMED_SETTLEMENT');
  assert.equal(settled.state.funds[0].investedEur,120);
  assert.equal(settled.state.funds[1].investedEur,230);
  assert.equal(settled.state.funds[1].currentValueEur,248);

  // Deshacer registro conserva trazabilidad y restaura saldos locales
  const undone=undoOperationInMemory(settled.state,settled.counterfactuals,settled.opId,now);
  assert.equal(undone.state.funds[0].investedEur,250);
  assert.equal(undone.state.funds[1].currentValueEur,100);
  assert.equal(undone.counterfactuals.length,0);
  assert.equal(undone.state.operationsLedger[0].status,'UNDONE');

  // Validación estricta de array de fondos
  assert.throws(()=>validateFundsArray([s.funds[0],s.funds[0]]));
  assert.throws(()=>validateFundsArray([{...s.funds[0],isin:'BADISIN'}]));
  assert.throws(()=>validateFundsArray([{...s.funds[0],currentValueEur:-1}]));

  // Recuperación ante caída entre portfolio-state.json y counterfactual-history.json
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'gf-journal-'));
  try {
    const sf=path.join(dir,'state.json'), cf=path.join(dir,'cf.json'), jf=path.join(dir,'journal.json');
    fs.writeFileSync(sf,JSON.stringify(s));
    fs.writeFileSync(cf,JSON.stringify([]));
    // Caso 1: caída tras preparar journal y escribir state, antes de escribir cf -> completa cf
    fs.writeFileSync(jf,JSON.stringify({status:'PREPARED',opId:est.opId,beforeState:s,beforeCounterfactuals:[],nextState:est.state,nextCounterfactuals:est.counterfactuals}));
    fs.writeFileSync(sf,JSON.stringify(est.state));
    const rec1=recoverPendingJournal({stateFile:sf,cfFile:cf,journalFile:jf});
    assert.equal(rec1.action,'completed_cf');
    assert.equal(JSON.parse(fs.readFileSync(cf,'utf8')).length,1);

    // Caso 2: caída tras preparar journal sin completar state -> rollback limpio
    fs.writeFileSync(sf,JSON.stringify(s));
    fs.writeFileSync(cf,JSON.stringify(est.counterfactuals));
    fs.writeFileSync(jf,JSON.stringify({status:'PREPARED',opId:est.opId,beforeState:s,beforeCounterfactuals:[],nextState:est.state,nextCounterfactuals:est.counterfactuals}));
    const rec2=recoverPendingJournal({stateFile:sf,cfFile:cf,journalFile:jf});
    assert.equal(rec2.action,'rolled_back');
    assert.equal(JSON.parse(fs.readFileSync(cf,'utf8')).length,0);

    commitOperationBundle({stateFile:sf,cfFile:cf,journalFile:jf,opId:est.opId,beforeState:s,beforeCounterfactuals:[],nextState:est.state,nextCounterfactuals:est.counterfactuals});
    assert.equal(JSON.parse(fs.readFileSync(jf,'utf8')).status,'COMMITTED');
  } finally {
    fs.rmSync(dir,{recursive:true,force:true});
  }
});

test('Lote 3: fecha única de análisis (diciembre/enero y DST), reparto exacto de 100 € y orden distinto de aportaciones',()=>{
  // 100 € repartidos entre 3 déficits iguales sin mínimos conserva 100 € exactos
  const eqZero=fixture([0,0,0],[33.34,33.33,33.33],100);
  const snapEqZero=run(eqZero);
  assert.equal(snapEqZero.proposals.reduce((s,p)=>s+p.amountEur,0),100);
  assert.deepEqual(snapEqZero.proposals.map(p=>p.amountEur),[33.34,33.33,33.33]);
  const eq=fixture([200,200,200],[33.34,33.33,33.33],100);
  const snapEq=run(eq);
  assert.equal(snapEq.proposals.reduce((s,p)=>s+p.amountEur,0),100);
  assert.deepEqual(snapEq.proposals.map(p=>p.amountEur),[33.38,33.31,33.31]);

  // Con mínimo alto en un destino y otro bloqueado, reasigna sin perder céntimos
  const list=[entity(0),entity(1),entity(2)];
  list[1].myinvestor_meta.disponible=false;
  list[2].myinvestor_meta.inversion_minima_posterior_eur=40;
  const blocked=run(fixture([200,200,200],[34,33,33],100),list);
  assert.equal(blocked.proposals.reduce((s,p)=>s+p.amountEur,0)+blocked.analysis.rebalancing_plan.unallocated_eur,100);

  // Registro de aportaciones parciales en distinto orden conserva la cuota del mes fijado (diciembre -> enero)
  const decNow=Date.UTC(2026,11,31,23,30); // 2027-01-01 00:30 en Madrid!
  assert.equal(run(fixture([800,150,50],[40,30,30],100)).analysis.rebalancing_plan.analysis_month,'2026-12');
  const sJan=fixture([800,150,50],[40,30,30],100);
  sJan.funds.forEach(f=>{f.navDate='2026-12-30';});
  const janSnap=run(sJan,undefined,decNow);
  assert.equal(janSnap.analysis.rebalancing_plan.analysis_month,'2027-01');
  const [pA,pB]=janSnap.proposals;
  // Registrar pB primero en lugar de pA mantiene pA intacto
  deductCash(sJan.modeConfig,pB.amountEur,'2027-01',pB.toFundId);
  sJan.funds[2].currentValueEur+=pB.amountEur;
  const leftProps=run(sJan,undefined,decNow).proposals.filter(p=>p.fromIsin==='CASH-EUR');
  assert.equal(leftProps.length,1);
  assert.equal(leftProps[0].toFundId,pA.toFundId);
  assert.equal(leftProps[0].amountEur,pA.amountEur);
});

test('Lote 3: solver prefiere menos operaciones, cartera vacía, objetivo cero, DST Madrid y estados unificados',()=>{
  // Caso 2 orígenes (+200, +150) y 3 destinos (-150, -100, -100): óptimo = 3 ops (greedy haría 4 ops)
  const sOpt=fixture([400,350,50,100,100],[20,20,20,20,20]);
  const entities=[0,1,2,3].map(i=>entity(i));
  entities.push({...entity(0),isin:'IE00BYX5N771'});
  sOpt.funds[4].isin='IE00BYX5N771';
  const snapOpt=run(sOpt,entities);
  assert.equal(snapOpt.proposals.length,3);

  // Cartera vacía
  const emptyState=fixture([],[],500);
  delete emptyState.modeConfig.targetWeights;
  const empty=run(emptyState,[]);
  assert.equal(empty.proposals.length,0);
  assert.equal(empty.analysis.rebalancing_plan.state_label,'Faltan datos');

  // Objetivo cero en un fondo
  const zeroTarget=run(fixture([700,300],[100,0]));
  assert.equal(zeroTarget.analyzed[1].isExcessSlot,true);
  assert.equal(zeroTarget.proposals[0].operationType,'TRASPASO_TOTAL');

  // Cambio de hora Madrid (último domingo marzo/octubre) y fronteras exactas banda fija vs 5/25
  const dstSpring=Date.UTC(2026,2,29,1,30); // 03:30 CEST -> 2026-03
  assert.equal(run(fixture([500,500],[50,50],100),undefined,dstSpring).analysis.rebalancing_plan.analysis_month,'2026-03');
  const fixed=fixture([530,470],[50,50]);
  fixed.modeConfig.rebalanceBandMode='FIXED';
  fixed.sliders={...DEFAULT_SLIDERS,driftThresholdPct:3};
  assert.equal(run(fixed).analyzed[0].needsRebalance,true);
  assert.equal(run(fixed).analysis.rebalancing_plan.state_label,'Propuesta disponible');
  const fixedBelow=fixture([529,471],[50,50]);
  fixedBelow.modeConfig.rebalanceBandMode='FIXED';
  fixedBelow.sliders={...DEFAULT_SLIDERS,driftThresholdPct:3};
  assert.equal(run(fixedBelow).analyzed[0].needsRebalance,false);
  assert.equal(run(fixedBelow).analysis.rebalancing_plan.state_label,'Dentro de banda');

  // Coherencia entre API, tabla y Telegram
  const msg=telegramReport(snapOpt);
  assert.ok(msg.includes('Estado del plan: Propuesta disponible'));
});

test('Lote 4: rentabilidad personal TWR/XIRR (aportación 1.000 + 1.000 a precios constantes = 0 % y traspaso interno = 0 %)',async()=>{
  const {computePersonalPerformance}=await import('./quant.mjs');
  const {applyOperationInMemory}=await import('./operations.mjs');
  const base={
    funds:[
      {id:'f0',isin:ids[0],name:'F0',broker:'MyInvestor',riskTier:'ALTO',investedEur:1000,currentValueEur:1000,units:100,navCurrent:10,navDate:'2026-12-16',purchaseCurrency:'EUR',purchaseDate:'2026-01-01',lots:[{lotId:'l1',date:'2026-01-01',units:100,buyNav:10,costEur:1000}]},
      {id:'f1',isin:ids[1],name:'F1',broker:'MyInvestor',riskTier:'ALTO',investedEur:0,currentValueEur:0,units:0,navCurrent:10,navDate:'2026-12-16',purchaseCurrency:'EUR'},
    ],
    sliders:DEFAULT_SLIDERS,
    modeConfig:{...DEFAULT_MODE_CONFIG,mode:'FONDO_MAS_LIQUIDO',liquidCapitalEur:1000,dcaMonths:1},
  };
  const contrib=applyOperationInMemory(base,[],{
    proposal:{id:'c1',operationType:'APORTACION_LIQUIDO',fromIsin:'CASH-EUR',fromFundId:'LIQUIDEZ_EFECTIVO',fromFundName:'Líquido',fromBroker:'MyInvestor',toBroker:'MyInvestor',toFundId:'f0',toIsin:ids[0],toFundName:'F0',amountEur:1000},
    mode:'CONFIRMED_SETTLEMENT',
    settlement:{fromEffectiveDate:'2026-07-01',toEffectiveDate:'2026-07-01',fromAmountEur:1000,toAmountEur:1000,toUnits:100,toNav:10,feesEur:0},
  },now);
  const p1=computePersonalPerformance(contrib.state.funds,contrib.state.operationsLedger,now,false);
  assert.equal(p1.gain_eur,0);
  assert.equal(p1.period_return_pct,0);
  assert.equal(p1.twr_period_pct,0);
  assert.equal(p1.xirr_pct,0);

  // Traspaso interno sin gastos tampoco genera ganancia
  const xfer=applyOperationInMemory(contrib.state,contrib.counterfactuals,{
    proposal:{id:'x1',operationType:'TRASPASO_PARCIAL',fromIsin:ids[0],fromFundId:'f0',fromFundName:'F0',fromBroker:'MyInvestor',toBroker:'MyInvestor',toFundId:'f1',toIsin:ids[1],toFundName:'F1',amountEur:500},
    mode:'CONFIRMED_SETTLEMENT',
    settlement:{fromEffectiveDate:'2026-09-01',toEffectiveDate:'2026-09-01',fromAmountEur:500,fromUnits:50,fromNav:10,toAmountEur:500,toUnits:50,toNav:10,feesEur:0},
  },now);
  const p2=computePersonalPerformance(xfer.state.funds,xfer.state.operationsLedger,now,false);
  assert.equal(p2.gain_eur,0);
  assert.equal(p2.period_return_pct,0);
  assert.equal(p2.xirr_pct,0);
});

test('Lote 4: TER cero vs pendiente, sin doble descuento, 35 vs 36 retornos, huecos, series constantes y correlación idéntica',async()=>{
  const {calculateFeeProjection,calculateGlobalSummary,analyzePortfolioPositions}=await import('./math-engine.mjs');
  const {renderChartsHtml}=await import('./app-charts.js');

  // TER 0 es válido; TER null queda pendiente y se propaga
  const fZero=calculateFeeProjection(1000,0,'MyInvestor',8,null);
  assert.equal(fZero.feePending,false);
  assert.equal(fZero.fee1yEur,0);
  const fNull=calculateFeeProjection(1000,null,'MyInvestor',8,null);
  assert.equal(fNull.feePending,true);
  assert.equal(fNull.fee1yEur,null);

  // Evitar doble descuento de TER incorporado al NAV CAGR
  const fNoDouble=calculateFeeProjection(1000,0.5,'MyInvestor',10,null,null);
  const fGross=calculateFeeProjection(1000,0.5,'MyInvestor',10,null,10);
  assert.ok(fNoDouble.compoundLoss10yEur > fGross.compoundLoss10yEur * 0.9);

  const sFees=fixture([500,500],[50,50]);
  sFees.funds[0].terPct=0;
  sFees.funds[1].terPct=null;
  const snapFees=run(sFees);
  assert.equal(snapFees.summary.feesIncomplete,true);
  assert.equal(snapFees.summary.knownFeeFundCount,1);
  assert.equal(snapFees.analysis.portfolio_summary.fees_incomplete,true);
  assert.equal(snapFees.analysis.portfolio_summary.weighted_ter_pct,null);
  assert.ok(telegramReport(snapFees).includes('Costes parciales'));
  const chartHtml=renderChartsHtml(snapFees.analyzed,snapFees.counterfactuals,snapFees.analyzed[1].position.id,snapFees.analysis);
  assert.ok(chartHtml.includes('Pendiente'));

  // 35 retornos (36 precios) -> null; 36 retornos (37 precios) -> válido; hueco intermedio -> null
  const s35=fixture([500,500],[50,50]);
  s35.funds[0].nav_history_daily=monthly(i=>100*1.01**(i/12),36);
  s35.funds[1].nav_history_daily=monthly(i=>100*1.015**(i/12),36);
  assert.equal(diagnostics(s35.funds,new Map(),{},now).portfolio_summary.risk_metrics,null);

  const s36=fixture([500,500],[50,50]);
  s36.funds[0].nav_history_daily=monthly(i=>100*(i%2?1.02:0.99)*(1.005**i),37);
  s36.funds[1].nav_history_daily=monthly(i=>100*(i%2?1.02:0.99)*(1.005**i),37);
  const diag36=diagnostics(s36.funds,new Map(ids.map((_,i)=>[ids[i],product(entity(i))])),{},now);
  assert.ok(diag36.portfolio_summary.risk_metrics.months===36);
  // Dos fondos con la misma serie tienen correlación 1
  assert.equal(diag36.diversification.correlations[0].correlation,1);

  // Hueco intermedio invalida el tramo de 36 retornos
  const sGap=structuredClone(s36);
  sGap.funds[0].nav_history_daily.splice(20,1);
  assert.equal(diagnostics(sGap.funds,new Map(),{},now).portfolio_summary.risk_metrics,null);

  // Series constantes: volatilidad 0, Sharpe null, correlación null
  const sConst=fixture([500,500],[50,50]);
  sConst.funds[0].nav_history_daily=monthly(()=>100,37);
  sConst.funds[1].nav_history_daily=monthly(()=>100,37);
  const diagConst=diagnostics(sConst.funds,new Map(),{},now);
  assert.equal(diagConst.portfolio_summary.risk_metrics.sharpe_ratio,null);
  assert.equal(diagConst.diversification.correlations[0].correlation,null);

  // Incompatibilidad divisa/cobertura en benchmark y validación unidad aum_unidad='EUR'
  const badBench=entity(0);
  badBench.clasificacion.divisa_indice='USD';
  assert.equal(product(badBench).data.td_3y,null);
  const [normAum]=validateList([{...entity(0),estructura:{...entity(0).estructura,aum_eur:500000000,aum_unidad:'EUR'}}]);
  assert.equal(normAum.estructura.aum_eur,500);
});

test('Lote 5: alternativa barata con peor réplica, sin ahorro neto, horizonte 3/6/12m negativo y estudio fuera de muestra',async()=>{
  const {evaluateCounterfactualHorizons,runStrategyComparisonStudy}=await import('./study.mjs');

  // Alternativa más barata (TER 0.05%) pero con peor réplica (TD -0.30% vs -0.05%) debe rechazarse
  const srcA=entity(0);srcA.costes_y_replica={...srcA.costes_y_replica,ter:0.2,td_3y:-0.05};
  const worseTd=entity(1);worseTd.costes_y_replica={...worseTd.costes_y_replica,ter:0.05,td_3y:-0.30};
  const sOnlyA=fixture([1000],[100]);
  const diagWorse=run(sOnlyA,[srcA,worseTd]).analysis;
  assert.equal(diagWorse.myinvestor_swaps.length,0);
  assert.ok(diagWorse.rejected_alternatives.some(r=>r.reason.includes('Sin mejora de réplica')));

  // Clases del mismo índice con distinta cobertura no son equivalentes
  const hedgedAlt=entity(1);hedgedAlt.estructura.divisa_cubierta=true;
  hedgedAlt.costes_y_replica={...hedgedAlt.costes_y_replica,ter:0.05,td_3y:0.2};
  assert.equal(run(sOnlyA,[srcA,hedgedAlt]).analysis.myinvestor_swaps.length,0);
  const s=fixture([800,200],[80,20]);

  // Medición 3/6/12m admitiendo resultado negativo tras gastos y casos pendientes
  const seriesA=Array.from({length:400},(_,i)=>({date:new Date(Date.UTC(2025,10,1)+i*86400000).toISOString().slice(0,10),nav:100*(1.10**(i/365))}));
  const seriesB=Array.from({length:400},(_,i)=>({date:new Date(Date.UTC(2025,10,1)+i*86400000).toISOString().slice(0,10),nav:100*(1.02**(i/365))}));
  const fundsStudy=[
    {...s.funds[0],isin:ids[0],nav_history_daily:seriesA},
    {...s.funds[1],isin:ids[1],nav_history_daily:seriesB},
  ];
  const cfs=[{id:'cf_neg',dateExecuted:'2025-12-01',toEffectiveDate:'2025-12-01',fromIsin:ids[0],toIsin:ids[1],fromAmountEur:1000,toAmountEur:995,feesEur:5,fromEntryNav:100*(1.10**(30/365)),toEntryNav:100*(1.02**(30/365))}];
  const hRes=evaluateCounterfactualHorizons(cfs,fundsStudy,{},new Map(),Date.UTC(2026,11,20));
  assert.equal(hRes[0].status,'COMPLETA');
  assert.ok(hRes[0].horizons.m3.net_diff_eur < 0);
  assert.ok(hRes[0].horizons.m6.net_diff_eur < 0);
  assert.ok(hRes[0].horizons.m12.net_diff_eur < 0);

  // Muestra insuficiente -> explícitamente insufficient
  const insuff=runStrategyComparisonStudy(s,run(s).analyzed,new Map(),{},now);
  assert.equal(insuff.sufficient,false);

  // Muestra >= 24 meses -> estudio fuera de muestra reproducible sin tocar pesos
  const sStudy=fixture([500,500],[50,50]);
  sStudy.funds[0].nav_history_daily=monthly(i=>100*(1.008**i)*(i%2?1.02:0.99),30);
  sStudy.funds[1].nav_history_daily=monthly(i=>100*(1.004**i)*(i%2?0.99:1.02),30);
  const fullStudy=runStrategyComparisonStudy(sStudy,run(sStudy).analyzed,new Map(),{},now);
  assert.equal(fullStudy.sufficient,true);
  assert.equal(fullStudy.simulation_only,true);
  assert.equal(fullStudy.non_overlapping_windows,1);
  assert.ok(fullStudy.strategies.buy_and_hold && fullStudy.strategies.cash_only_rebalance && fullStudy.strategies.band_rebalance);
});

test('Lote 6: concurrencia acotada, deduplicación, espera 429, conservación ante caída y estados Telegram',async()=>{
  const os=await import('node:os');
  const fs=await import('node:fs');
  const path=await import('node:path');
  const {syncAllFundsWithYahoo,mergeMarketUpdates,clearFeedRuntimeCaches}=await import('./market-feeds.mjs');
  const {sendReport,getTelegramStatus}=await import('./storage-notify.mjs');

  clearFeedRuntimeCaches();
  const origFetch=globalThis.fetch;
  let calls=0, active=0, maxActive=0;
  globalThis.fetch=async (url)=>{
    calls++; active++; if (active>maxActive) maxActive=active;
    await new Promise(r=>setTimeout(r,10));
    active--;
    if (String(url).includes('IE0031786696')) {
      return new Response('Too many requests',{status:429,headers:{'retry-after':'20'}});
    }
    return new Response('<html><tr id="KeyStatsIsin"><td>IE0032126645</td></tr></html>',{status:200});
  };
  try {
    const dupFunds=Array.from({length:20},(_,i)=>({
      id:'d'+i,isin:ids[0],name:'US 500',shortName:'US500',broker:'MyInvestor',riskTier:'ALTO',
      investedEur:100,currentValueEur:100,units:1,navCurrent:100,navDate:'2026-12-15',quoteSource:'Morningstar',purchaseCurrency:'EUR',
    }));
    const syncRes=await syncAllFundsWithYahoo(dupFunds);
    // 20 fondos con el mismo ISIN comparten una única consulta Morningstar+FT
    assert.ok(calls<=3 && maxActive<=6, `calls=${calls}, maxActive=${maxActive}`);
    assert.equal(syncRes.updates.size,20);

    // Fuente caída / 429 conserva la última lectura con su fecha
    const fallen=[{id:'f-err',isin:ids[2],name:'EM',shortName:'EM',broker:'MyInvestor',riskTier:'ALTO',investedEur:100,currentValueEur:120,units:1,navCurrent:120,navDate:'2026-12-14',quoteSource:'Financial Times',purchaseCurrency:'EUR'}];
    const fallSync=await syncAllFundsWithYahoo(fallen);
    const merged=mergeMarketUpdates(fallen,fallSync.updates);
    assert.equal(merged.funds[0].navCurrent,120);
    assert.equal(merged.funds[0].navDate,'2026-12-14');
    assert.ok(merged.funds[0].lastSyncError);
  } finally {
    globalThis.fetch=origFetch;
    clearFeedRuntimeCaches();
  }

  // Telegram: diferencia Pendiente, Fallido (429/red) y Enviado sin marcar entrega si falla
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'gf-tg-'));
  try {
    const mf=path.join(dir,'tg-meta.json');
    const cfg={enabled:true,autoSendOnDrift:true,botToken:'bot',chatId:'chat',dailyReports:2};
    assert.equal(getTelegramStatus(cfg,mf,Date.UTC(2026,11,16,9,1)).status,'PENDING');

    const sendTime=new Date(Date.UTC(2026,11,16,9,5));
    const failRes=await sendReport(cfg,'hola','2026-12-16/10',async()=>new Response(JSON.stringify({ok:false,parameters:{retry_after:45}}),{status:429}),mf,sendTime);
    assert.equal(failRes.ok,false);
    assert.equal(failRes.status,'FAILED');
    assert.equal(getTelegramStatus(cfg,mf,sendTime.getTime()).status,'FAILED');
    assert.equal(JSON.parse(fs.readFileSync(mf,'utf8')).lastSlot,undefined);

    // Reset retryUntilMs para simular envío exitoso
    fs.writeFileSync(mf,JSON.stringify({retryUntilMs:0}));
    const okRes=await sendReport(cfg,'hola','2026-12-16/10',async()=>new Response(JSON.stringify({ok:true}),{status:200}),mf,sendTime);
    assert.equal(okRes.ok,true);
    assert.equal(okRes.status,'SENT');
    assert.equal(getTelegramStatus(cfg,mf,sendTime.getTime()).status,'SENT');
    assert.equal(JSON.parse(fs.readFileSync(mf,'utf8')).lastSlot,'2026-12-16/10');
  } finally {
    fs.rmSync(dir,{recursive:true,force:true});
  }
});

test('Lote 7: motor Núcleo-Satélite, capa fiscal UCITS, intervalo de compra, Z-Score, Capex/Flujos, veto saturación y vigilancia dividendos/SMA200',()=>{
  const makeDaily=(days,fn,endMs=Date.UTC(2026,11,16))=>Array.from({length:days},(_,i)=>{
    const dt=new Date(endMs-((days-1-i)*86400000)).toISOString().slice(0,10);
    const v=fn(i);
    return {date:dt,close:Number(v.toFixed(4)),adjClose:Number((v*(1+0.00004*i)).toFixed(4))};
  });

  // 1) Momentum alcista sobre SMA200 (LU1681038243 y IE00BM67HT60) vs saturación vetada (IE00BMC38736) vs bajista bajo SMA200
  const upSeries=makeDaily(270,i=>100+0.25*i);
  const etfUpSeries=makeDaily(270,i=>80+0.20*i);
  const satUpSeries=makeDaily(270,i=>60+0.25*i);
  const stabilizedSeries=makeDaily(270,i=>i<200?130-0.2*Math.max(0,i-80):106+0.08*(i-200));
  const downSeries=makeDaily(270,i=>i<200?120:120-0.5*(i-199));

  const satFeed={
    updatedAt:'2026-12-16T10:00:00Z',
    instruments:{
      LU1681038243:{prices:upSeries,source:'Test FT',capexYoYPct:18},
      IE00B53SZB19:{prices:upSeries,priceCurrency:'EUR',source:'Test Yahoo'},
      IE00BM67HT60:{prices:etfUpSeries,priceCurrency:'EUR',source:'Test Yahoo',capexYoYPct:22,sharesHistory:[
        {date:'2026-11-18',shares:1000,nav:125},{date:'2026-11-25',shares:1050,nav:128},
        {date:'2026-12-02',shares:1120,nav:130},{date:'2026-12-09',shares:1190,nav:132},{date:'2026-12-16',shares:1260,nav:134}
      ]},
      IE00BMC38736:{prices:satUpSeries,priceCurrency:'EUR',source:'Test Yahoo',saturation:{newLaunches6_12m:4,mediaZScore:2.6,epsGrowthFwd12mPct:1}},
      IE00BM67HQ30:{prices:stabilizedSeries,priceCurrency:'EUR',source:'Test Yahoo',valuation:{metric:'PE',current:13,histMean:19,histStd:3,epsRevisionsPct:2}},
      IE00BM67HM91:{prices:downSeries,priceCurrency:'EUR',source:'Test Yahoo',valuation:{metric:'PB',current:1.0,histMean:1.8,histStd:0.4,epsRevisionsPct:-6,r3mPct:-8}},
      // En cartera: ETF de reparto con precio estable pero dividendo recortado (-45% TTM YoY)
      IE00B3RBWM25:{
        prices:upSeries,priceCurrency:'EUR',income:'Distribution',
        dividends:[
          {date:'2025-03-15',amount:0.60},{date:'2025-06-15',amount:0.60},{date:'2025-09-15',amount:0.60},{date:'2025-12-15',amount:0.60},
          {date:'2026-03-15',amount:0.35},{date:'2026-06-15',amount:0.35},{date:'2026-09-15',amount:0.30},{date:'2026-12-10',amount:0.30},
        ],
      },
      // En cartera: fondo bajo SMA200 -> traspasar a refugio sin IRPF
      IE0031786696:{prices:downSeries,income:'Accumulation'},
    },
  };

  const state=fixture([4000,3000,1500,1500],[40,30,15,15],500);
  // Sustituir fondo 1 (IE00BYX5MX67) por ETF de reparto IE00B3RBWM25 en broker no traspasable para probar vigilancia fiscal+dividendo
  state.funds[1]={
    ...state.funds[1],id:'1',isin:'IE00B3RBWM25',name:'Vanguard FTSE All-World UCITS ETF Dist',shortName:'VWRL Dist',
    broker:'XTB',investedEur:2000,currentValueEur:3000,navDate:'2026-12-16',portfolioBlock:'NUCLEO',
  };
  // Fondo 2 (IE0031786696) traspasable pero rompiendo SMA200
  state.funds[2]={...state.funds[2],isin:'IE0031786696',broker:'MyInvestor',investedEur:1000,currentValueEur:1500,navDate:'2026-12-16'};

  const snap=analyze(state,now,{catalog:rankCatalog(ids.map((_,i)=>entity(i)),undefined,now)},satFeed);
  const sat=snap.analysis.satellite;
  assert.ok(sat,'Debe incluir bloque satellite en analysis');

  // 2) IE00BMC38736 queda vetado por saturación (>=2 banderas) y no entra en adquisición
  assert.ok(sat.vetoedCandidates.some(v=>v.isin==='IE00BMC38736' && v.flagsCount>=2));
  assert.ok(!sat.acquisitionCandidates.some(c=>c.isin==='IE00BMC38736'));

  // 3) Nasdaq-100 prioriza fondo traspasable LU1681038243 (art. 94 LIRPF) sobre ETF IE00B53SZB19 sin duplicar
  const nasdaqCands=sat.acquisitionCandidates.filter(c=>c.isin==='LU1681038243' || c.isin==='IE00B53SZB19');
  assert.equal(nasdaqCands.length,1);
  assert.equal(nasdaqCands[0].isin,'LU1681038243');
  assert.equal(nasdaqCands[0].taxDeferred,true);
  assert.equal(nasdaqCands[0].actionType,'TRASPASO_FONDO');
  assert.equal(nasdaqCands[0].purchaseInterval.type,'NAV_CIERRE');

  // 4) ETF puro (IE00BM67HT60) produce intervalo de compra con banda limitada y señales Capex/Flujos
  const tech=sat.acquisitionCandidates.find(c=>c.isin==='IE00BM67HT60');
  assert.ok(tech && tech.actionType==='COMPRA_ETF' && tech.purchaseInterval.type==='LIMITE_ETF');
  assert.equal(tech.purchaseInterval.priceRangeEur.length,2);
  assert.ok(tech.purchaseInterval.priceRangeEur[0]<=tech.purchaseInterval.priceRangeEur[1]);
  assert.equal(tech.capexFlows.netFlowWeeksPositive,4);
  assert.ok(tech.capexFlows.latestNetFlowEur>0);

  // 5) Contrarian válido (IE00BM67HQ30, Z< -1 sin trampa) entra; trampa de valor (IE00BM67HM91) queda fuera
  assert.ok(sat.acquisitionCandidates.some(c=>c.isin==='IE00BM67HQ30' && c.contrarian.undervalued));
  assert.ok(!sat.acquisitionCandidates.some(c=>c.isin==='IE00BM67HM91'));

  // 6) Vigilancia en cartera detecta recorte de dividendos en VWRL con fricción IRPF+spread, y rotura SMA200 en IE0031786696 sin IRPF
  const vwrlSurv=sat.surveillance.find(r=>r.isin==='IE00B3RBWM25');
  assert.equal(vwrlSurv.status,'VENDER_O_TRASPASAR');
  assert.equal(vwrlSurv.dividend.alert,true);
  assert.ok(vwrlSurv.dividend.divChangeYoYPct < -10);
  assert.ok(vwrlSurv.estimatedTaxEur > 0 && vwrlSurv.estimatedSpreadEur > 0);

  const emSurv=sat.surveillance.find(r=>r.isin==='IE0031786696');
  assert.equal(emSurv.status,'VENDER_O_TRASPASAR');
  assert.equal(emSurv.trend.passesSma200,false);
  assert.equal(emSurv.estimatedTaxEur,0);

  // 7) Telegram incluye alertas satélite conservando encabezado "Gestor de Fondos"
  const tgText=telegramReport(snap);
  assert.ok(tgText.startsWith('Gestor de Fondos\n'));
  assert.ok(tgText.includes('Vigilancia cartera:') && tgText.includes('Alerta dividendos:'));

  // 8) Modo R_{12m-1m} y dividendo retrasado (overdue)
  const m121=computeMomentumAndTrend(upSeries,{excludeLastMonthInMomentum:true},now);
  assert.equal(m121.momentumPct,m121.r12m1mPct);
  const overdueDiv=evaluateDividendHealth(
    {name:'Dist ETF',income:'Distribution'},
    {income:'Distribution',prices:upSeries,dividends:[
      {date:'2025-03-15',amount:0.5},{date:'2025-06-15',amount:0.5},{date:'2025-09-15',amount:0.5},{date:'2025-12-15',amount:0.5},
      {date:'2026-03-15',amount:0.5},{date:'2026-06-15',amount:0.5}
    ]},
    {dividendDropThresholdPct:10,dividendOverdueFactor:1.6},
    Date.UTC(2026,11,16),
  );
  assert.equal(overdueDiv.status,'ALERTA_DIVIDENDO');
  assert.equal(overdueDiv.alert,true);
});

test('Lote 8: sincronización radar satélite (Yahoo + GDELT + EDGAR), importación JSON y retención ante 429',async()=>{
  const os=await import('node:os');
  const fs=await import('node:fs');
  const path=await import('node:path');
  const {syncSatelliteFeeds,importSatelliteData,clearFeedRuntimeCaches}=await import('./market-feeds.mjs');

  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'gf-sat-'));
  const cacheFile=path.join(dir,'sat-cache.json');
  clearFeedRuntimeCaches();
  const origFetch=globalThis.fetch;

  let active=0, maxActive=0;
  const startSec=Math.floor(Date.UTC(2026,0,1)/1000);
  const ts=Array.from({length:220},(_,i)=>startSec+i*86400);
  const close=ts.map((_,i)=>50+0.1*i);
  globalThis.fetch=async (url)=>{
    active++; if (active>maxActive) maxActive=active;
    await new Promise(r=>setTimeout(r,8));
    active--;
    const u=String(url);
    if (u.includes('query1.finance.yahoo.com/v8/finance/chart/XDWT.DE')) {
      return new Response(JSON.stringify({
        chart:{result:[{meta:{currency:'EUR'},timestamp:ts,indicators:{quote:[{close}],adjclose:[{adjclose:close}]},
          events:{dividends:{d1:{date:startSec+100*86400,amount:0.45}}}}]},
      }),{status:200});
    }
    if (u.includes('api.gdeltproject.org')) {
      const data=Array.from({length:40},(_,i)=>({value:i<33?10+(i%3):35}));
      return new Response(JSON.stringify({timeline:[{data}]}),{status:200});
    }
    if (u.includes('data.sec.gov/api/xbrl/companyfacts/CIK0000789019')) {
      return new Response(JSON.stringify({
        facts:{'us-gaap':{PaymentsToAcquirePropertyPlantAndEquipment:{units:{USD:[
          {start:'2025-07-01',end:'2025-09-30',val:1000,filed:'2025-10-30'},
          {start:'2026-07-01',end:'2026-09-30',val:1300,filed:'2026-10-30'},
        ]}}}},
      }),{status:200});
    }
    if (u.includes('429.ERR')) return new Response('rate limit',{status:429,headers:{'retry-after':'15'}});
    return new Response('',{status:404});
  };

  try {
    const miniUniverse=[{
      isin:'IE00BM67HT60',yahooTicker:'XDWT.DE',shortName:'World Tech ETF',vehicle:'ETF',
      block:'SATELITE',currency:'EUR',gdeltQuery:'"AI capex"',edgarCiks:['0000789019'],
    }];
    const res1=await syncSatelliteFeeds([],{force:true,cacheFile,universe:miniUniverse});
    assert.ok(maxActive<=6);
    assert.equal(res1.syncedCount,1,`errors=${JSON.stringify(res1.errors)}`);
    const entry=res1.instruments.IE00BM67HT60;
    assert.equal(entry.prices.length,220);
    assert.equal(entry.dividends.length,1);
    assert.equal(entry.capexYoYPct,30);
    assert.ok(entry.saturation.mediaZScore > 2.0);

    // Segundo sync con fallo 429 conserva precios previos
    const res2=await syncSatelliteFeeds([],{force:true,cacheFile,universe:[{isin:'IE00BM67HT60',yahooTicker:'429.ERR',shortName:'TechFail',vehicle:'ETF'}]});
    assert.equal(res2.instruments.IE00BM67HT60.prices.length,220);
    assert.ok(res2.instruments.IE00BM67HT60.syncError);

    // Importación manual JSON conserva los precios existentes y agrega valoración
    const imp=importSatelliteData({IE00BM67HT60:{valuation:{metric:'PE',current:22,histMean:28,histStd:3,epsRevisionsPct:5}}},cacheFile);
    assert.equal(imp.importedCount,1);
    assert.equal(imp.instruments.IE00BM67HT60.prices.length,220);
    assert.equal(imp.instruments.IE00BM67HT60.valuation.current,22);
  } finally {
    globalThis.fetch=origFetch;
    clearFeedRuntimeCaches();
    fs.rmSync(dir,{recursive:true,force:true});
  }
});

test('Lote 9 (auditoría P0/P1): XSS Bogleheads, refugio traspasable, dedup Top-K, Núcleo vs Satélite, dividendos y TWR real', async () => {
  const { renderBogleheadsHtml } = await import('./app-charts.js');
  const { computePersonalPerformance } = await import('./quant.mjs');
  const { fetchSecEdgarCapexYoY, clearFeedRuntimeCaches } = await import('./market-feeds.mjs');

  // 1) XSS bloqueado en enlaces RSS y escape de comillas
  const bhHtml = renderBogleheadsHtml(
    { xray: [], withdrawal4Pct: { annualEur: 0, monthlyEur: 0, order: [] } },
    { forumTopics: [{ title: 'Test "XSS"', link: 'javascript:alert(1)', publishedAt: '2026-12-20' }] },
  );
  assert.ok(!bhHtml.includes('javascript:alert'));
  assert.ok(bhHtml.includes('href="#"'));
  assert.ok(bhHtml.includes('&quot;XSS&quot;'));

  // 2) Dedup Top-K Fondo/ETF Nasdaq-100 + preferredRefuge nunca recomienda traspaso sin IRPF a un ETF + Núcleo bajo SMA200 = VIGILAR
  const makeDaily = (days, fn, endMs = Date.UTC(2026, 11, 16)) => Array.from({ length: days }, (_, i) => {
    const dt = new Date(endMs - ((days - 1 - i) * 86400000)).toISOString().slice(0, 10);
    const v = fn(i);
    return { date: dt, close: Number(v.toFixed(4)), adjClose: Number(v.toFixed(4)) };
  });
  const upStrong = makeDaily(270, (i) => 100 + 0.35 * i);
  const upMed = makeDaily(270, (i) => 100 + 0.25 * i);
  const down = makeDaily(270, (i) => (i < 200 ? 120 : 120 - 0.5 * (i - 199)));

  // Escenario A: ambos Nasdaq (Fondo y ETF) suben igual -> solo ocupan 1 hueco Top-K y entra también Tech ETF
  const feedDedup = {
    updatedAt: '2026-12-16T10:00:00Z',
    instruments: {
      LU1681038243: { prices: upStrong, source: 'FT' },
      IE00B53SZB19: { prices: upStrong, source: 'Yahoo' },
      IE00BM67HT60: { prices: upMed, source: 'Yahoo' },
    },
  };
  const stA = fixture([4000, 1000], [80, 20], 500);
  const satA = analyze(stA, now, { catalog: rankCatalog(ids.map((_, i) => entity(i)), undefined, now) }, feedDedup).analysis.satellite;
  assert.deepEqual(satA.acquisitionCandidates.map((c) => c.isin), ['LU1681038243', 'IE00BM67HT60']);

  // Escenario B: único candidato es ETF puro (IE00BM67HT60) y cartera tiene Núcleo (IE0032126645) + Satélite (IE0031786696) bajo SMA200
  const feedRefuge = {
    updatedAt: '2026-12-16T10:00:00Z',
    instruments: {
      IE00BM67HT60: { prices: upStrong, source: 'Yahoo' },
      IE0032126645: { prices: down, income: 'Accumulation' },
      IE0031786696: { prices: down, income: 'Accumulation' },
    },
  };
  const stB = fixture([4000, 1000], [80, 20]);
  stB.funds[1].isin = 'IE0031786696';
  const satB = analyze(stB, now, { catalog: rankCatalog(ids.map((_, i) => entity(i)), undefined, now) }, feedRefuge).analysis.satellite;
  const coreRow = satB.surveillance.find((r) => r.isin === 'IE0032126645');
  const satRow = satB.surveillance.find((r) => r.isin === 'IE0031786696');
  assert.equal(coreRow.status, 'VIGILAR');
  assert.equal(satRow.status, 'VENDER_O_TRASPASAR');
  assert.ok(satRow.exitAction.includes('FR0000989626'), `Refugio debe ser fondo monetario, no ETF: ${satRow.exitAction}`);

  // 3) Dividendos: desfase de pocos días no dispara recorte falso y "Fixed Income" no se clasifica como reparto
  const stableShift = evaluateDividendHealth(
    { name: 'All World Dist ETF', income: 'Distribution' },
    {
      income: 'Distribution',
      prices: upMed,
      dividends: [
        { date: '2024-12-14', amount: 0.5 }, { date: '2025-03-15', amount: 0.5 }, { date: '2025-06-15', amount: 0.5 }, { date: '2025-09-15', amount: 0.5 },
        { date: '2025-12-14', amount: 0.5 }, { date: '2026-03-15', amount: 0.5 }, { date: '2026-06-15', amount: 0.5 }, { date: '2026-09-15', amount: 0.5 },
      ],
    },
    { dividendDropThresholdPct: 10, dividendOverdueFactor: 1.6 },
    Date.UTC(2026, 11, 16),
  );
  assert.equal(stableShift.alert, false);
  assert.equal(stableShift.divChangeYoYPct, 0);

  const fixedInc = evaluateDividendHealth({ name: 'Global Fixed Income Acc' }, {}, {}, now);
  assert.equal(fixedInc.policy, 'ACUMULACION');

  // 4) TWR real cuando gainEur == 0 pero hubo flujos con precios distintos (+100% y luego -8.33%)
  const fundsTwr = [{
    id: 'f0', isin: ids[0], name: 'F0', broker: 'MyInvestor', riskTier: 'ALTO',
    investedEur: 11000, currentValueEur: 11000, units: 100, navCurrent: 110, navDate: '2026-12-16',
    lots: [
      { lotId: 'l1', date: '2026-01-01', units: 10, buyNav: 100, costEur: 1000 },
      { lotId: 'l2', date: '2026-07-01', units: 90, buyNav: 111.11, costEur: 10000 },
    ],
  }];
  const ledgerTwr = [{
    opId: 'op_c1', status: 'ACTIVE', toDate: '2026-07-01',
    proposal: { fromIsin: 'CASH-EUR', operationType: 'APORTACION_LIQUIDO' },
    beforeSlice: { funds: [{ id: 'f0', currentValueEur: 2000 }] },
  }];
  const perfTwr = computePersonalPerformance(fundsTwr, ledgerTwr, now, false);
  assert.equal(perfTwr.gain_eur, 0);
  assert.equal(perfTwr.twr_period_pct, 83.33);

  // 5) SEC EDGAR soporta periodos acumulados YTD (ej. 9M = 270 días)
  clearFeedRuntimeCaches();
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(JSON.stringify({
    facts: {
      'us-gaap': {
        PaymentsToAcquireProductiveAssets: {
          units: {
            USD: [
              { start: '2025-01-01', end: '2025-09-30', val: 2000, filed: '2025-10-29' },
              { start: '2026-01-01', end: '2026-09-30', val: 2500, filed: '2026-10-28' },
            ],
          },
        },
      },
    },
  }), { status: 200 });
  try {
    const capex = await fetchSecEdgarCapexYoY(['0001652044']);
    assert.equal(capex, 25);
  } finally {
    globalThis.fetch = origFetch;
    clearFeedRuntimeCaches();
  }
});
