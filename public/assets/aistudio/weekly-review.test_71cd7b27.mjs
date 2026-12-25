import test from 'node:test';
import assert from 'node:assert/strict';
import { DAY, WEEK, makeReview, reviewProposal } from './weekly-review.mjs';
import { DEFAULT_MODE_CONFIG, DEFAULT_SLIDERS } from './config-seed.mjs';

const start = Date.UTC(2026, 11, 1);
const src = {id:'src', isin:'IE0032126645', riskTier:'ALTO', shortName:'S&P origen', broker:'MyInvestor', gestora:'Vanguard', investedEur:1000,currentValueEur:1200,valuationSource:'manual'};
function fixture() {
  return {funds:[{...src}],modeConfig:{...DEFAULT_MODE_CONFIG,targetAltoCount:1,liquidCapitalEur:0},sliders:{...DEFAULT_SLIDERS},rotationDates:{}};
}
function market(now, stall=false) {
  return async isin=>{
    if (![src.isin,'IE00BYX5MX67','IE00B18GC888'].includes(isin)) throw Error('Sin ficha');
    const base=stall ? start : now;
    const rows = Array.from({length:1120},(_,i)=>{
      const ms=base-(1119-i)*DAY;
      return {ms,date:new Date(ms).toISOString().slice(0,10),nav:100*(isin===src.isin?1.02:1.04)**(i/365.25)};
    });
    return {rows,category:isin==='IE00B18GC888'?'Global Bond':'US Equity',terPct:0.1,name:isin};
  };
}

test('dos revisiones con datos distintos, cupo completo, vigencia y bloqueo tras registrar',async ()=>{
  const s=fixture();
  const first=await makeReview(s,null,start,market(start));
  assert.equal(first.streak,1);
  assert.equal(first.signal.partial,false);
  s.weeklyReview=first;
  assert.equal(reviewProposal(s,start),null);
  const old=await makeReview(s,first,start+WEEK,market(start+WEEK,true));
  assert.equal(old.streak,1);
  const second=await makeReview(s,first,start+WEEK,market(start+WEEK));
  s.weeklyReview=second;
  const proposal=reviewProposal(s,start+WEEK);
  assert.equal(proposal.operationType,'TRASPASO_TOTAL');
  assert.equal(proposal.amountEur,1200);
  assert.equal(reviewProposal(s,start+2*WEEK),null);
  s.rotationDates[src.isin]=start+WEEK;
  assert.equal(reviewProposal(s,start+WEEK+DAY),null);
  const after=await makeReview(s,second,start+2*WEEK,market(start+2*WEEK));
  assert.equal(after.signal,undefined);
  assert(after.blocked>0);
});
test('plaza libre permite medio saldo y una revisión omitida rompe la racha',async ()=>{
  const s=fixture();s.modeConfig.targetAltoCount=2;
  const first=await makeReview(s,null,start,market(start));
  assert(first.signal.partial);
  assert.equal(first.signal.observedAmountEur,600);
  const missed=await makeReview(s,first,start+2*WEEK,market(start+2*WEEK));
  assert.equal(missed.streak,1);
});
test('liquidez para plaza media, cupo total y datos incompletos',async ()=>{
  const s=fixture();Object.assign(s.modeConfig,{mode:'FONDO_MAS_LIQUIDO',liquidCapitalEur:900});
  const first=await makeReview(s,null,start,market(start));
  assert.equal(first.signal.tier,'MEDIO');
  assert.equal(first.signal.observedAmountEur,420);
  s.funds[0].valuationPending=true;
  const pending=await makeReview(s,null,start,market(start));
  assert(!pending.signal);
  const noData=await makeReview(fixture(),null,start,async()=>{throw Error('Sin red')});
  assert.equal(noData.coverage,0);
  assert(!noData.signal);
});

test('Lote 1: revisión semanal distingue mismo ISIN en dos entidades y rechaza fuentes con ISIN/clase distinta',async()=>{
  const s=fixture();
  s.modeConfig.targetAltoCount=3;
  s.funds.push({...src,id:'src-xtb',broker:'XTB',currentValueEur:2000});
  s.funds.push({...src,id:'dst-xtb',isin:'IE00BYX5MX67',broker:'XTB',currentValueEur:500});
  const rev=await makeReview(s,null,start,market(start));
  assert.equal(rev.signal.fromFundId,'src');
  assert.equal(rev.signal.fromBroker,'MyInvestor');
  assert.equal(rev.signal.toFundId,'cand_IE00BYX5MX67');
  assert.equal(rev.signal.toBroker,'MyInvestor');
  assert.equal(rev.signal.observedAmountEur,1200);
  const badFeed=async isin=>{
    const m=await market(start)(isin);
    if (isin==='IE00BYX5MX67') return {...m,isin:'IE0000000001'};
    return m;
  };
  const revBad=await makeReview(fixture(),null,start,badFeed);
  assert(!revBad.signal);
  assert.ok(revBad.missing.some(m=>m.includes('ISIN devuelto distinto')));
});

test('Lote 5: clases con distinta cobertura, datos futuros, señal repetida y desglose de filtros',async()=>{
  // Cobertura distinta (hedged vs unhedged) no se cruza
  const hedgedFeed=async isin=>{
    const m=await market(start)(isin);
    return isin==='IE00BYX5MX67' ? {...m,name:'Fidelity S&P 500 EUR Hedged Acc'} : m;
  };
  const revHedge=await makeReview(fixture(),null,start,hedgedFeed);
  assert.equal(revHedge.comparisons.length,0);
  assert(!revHedge.signal);

  // Datos futuros son rechazados
  const futureFeed=async isin=>{
    const m=await market(start+10*DAY)(isin);
    return m;
  };
  const revFuture=await makeReview(fixture(),null,start,futureFeed);
  assert(!revFuture.signal);
  assert.ok(revFuture.missing.some(m=>m.includes('fechas futuras')));

  // Desglose de filtros en comparación + señal repetida con mismo asOf no incrementa racha
  const first=await makeReview(fixture(),null,start,market(start));
  assert.ok(Array.isArray(first.comparisons[0].filterChecks));
  assert.ok(first.comparisons[0].filterChecks.every(fc=>fc.passed));
  const repeated=await makeReview(fixture(),first,start+WEEK,market(start));
  assert.equal(repeated.streak,1);
});
