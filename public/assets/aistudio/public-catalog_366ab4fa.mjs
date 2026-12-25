import fs from 'node:fs';
import { atomicWriteJson } from './storage-notify.mjs';
import { rankCatalog } from './quant.mjs';
import { INITIAL_FUNDS, CANDIDATE_FUNDS } from './config-seed.mjs';

const file=new URL('./catalog-cache.json',import.meta.url);
const DAY=86400000;
let cached,mtime;
function read() {
  const stat=fs.statSync(file,{throwIfNoEntry:false});
  if (!stat) return {};
  if (mtime!==stat.mtimeMs) {
    try {
      cached=JSON.parse(fs.readFileSync(file,'utf8'));
    } catch (err) {
      console.warn('catalog-cache.json corrupto, se ignora:', err.message);
      cached={};
    }
    mtime=stat.mtimeMs;
  }
  return cached;
}
const sources={catalog:7,master:30,kid:90,series:1,exposure:30};
const sections=['myinvestor_meta','clasificacion','estructura','costes_y_replica'];
function merge(a,b) {
  const result={...a,...b};
  for (const k of sections) result[k]={...a?.[k],...b[k]};
  return result;
}

// El listado de la comercializadora acredita presencia en el buscador, no el régimen fiscal.
function listing(f) {
  if (!f?.codigoIsin) return f;
  const indexed=f.tipoProductoEnum==='FONDOS_INDEXADOS';
  const meta={disponible:true,tipo_producto:indexed?'FONDO_INDEXADO':f.tipoProductoEnum,
    inversion_minima_eur:f.impMinPrimeraSubs,es_clase_limpia:f.sinRetrocesion};
  const estructura={divisa_cotizacion:f.divisasDto?.codigo};
  if (typeof f.fondoDistribucion==='boolean') estructura.politica_dividendos=f.fondoDistribucion?'REPARTO':'ACUMULACION';
  return {isin:f.codigoIsin,nombre:f.nombre,gestora:f.datosFondo?.entidadGestora,
    myinvestor_meta:meta,estructura,costes_y_replica:{ter:f.ter}};
}

export function validateList(input) {
  if (!Array.isArray(input) || !input.length) throw Error('Se necesita una lista JSON de fichas por ISIN.');
  input=input.map(listing);
  const seen=new Set();
  for (const f of input) {
    if (!f?.isin || f.isin!==globalThis.GFFundOnboarding.normalizeIsin(f.isin) || seen.has(f.isin))
      throw Error('ISIN inválido o duplicado en el catálogo.');
    seen.add(f.isin);
    if ((f.nombre!=null && typeof f.nombre!=='string') || sections.some(k=>f[k]!=null && (typeof f[k]!=='object' || Array.isArray(f[k]))) ||
        (f.clasificacion?.clase_activo!=null && typeof f.clasificacion.clase_activo!=='string'))
      throw Error('Estructura de ficha inválida en '+f.isin);
    const later=f.myinvestor_meta?.inversion_minima_posterior_eur;
    if (later!=null && (!Number.isFinite(later)||later<0)) throw Error('Mínimo posterior incorrecto.');
    if (f.estructura?.aum_eur!=null) {
      if (!Number.isFinite(f.estructura.aum_eur) || f.estructura.aum_eur<0) throw Error('Patrimonio inválido en '+f.isin);
      const unit=f.estructura.aum_unidad;
      if (unit!=null && !['MEUR','EUR'].includes(unit)) throw Error('Unidad de patrimonio no admitida en '+f.isin);
      if (unit==='EUR') f.estructura={...f.estructura,aum_eur:f.estructura.aum_eur/1e6,aum_unidad:'MEUR'};
    }
    for (const key of ['nav_history_daily','benchmark_history_daily']) {
      if (f[key]!=null && (!Array.isArray(f[key]) || f[key].some(r=>!r || !Number.isFinite(r.nav??r.close)))) throw Error('Serie incorrecta en '+f.isin);
    }
    for (const key of ['exposicion_geografica','exposicion_sectorial']) {
      if (f[key] && Object.values(f[key]).some(n=>!Number.isFinite(n)||n<0||n>100)) throw Error('Exposición incorrecta en '+f.isin);
    }
  }
  return input;
}

export function importCatalog(input) {
  atomicWriteJson(file,{...read(),catalog:{at:Date.now(),rows:validateList(input)}});
}

export async function refreshCatalog() {
  for (const [source,days] of Object.entries(sources)) {
    const url=process.env['GF_'+source.toUpperCase()+'_URL'];
    if (!url || Date.now()-read()[source]?.at < days*DAY) continue;
    try {
      if (new URL(url).protocol!=='https:') throw Error('Usa HTTPS');
      const last=read()[source]?.at;
      const response=await fetch(url,{signal:AbortSignal.timeout(25000),redirect:'error'});
      if (!response.ok) throw Error('HTTP '+response.status);
      const rows=validateList(await response.json());
      if (read()[source]?.at!==last) continue;
      atomicWriteJson(file,{...read(),[source]:{at:Date.now(),rows}});
    } catch { console.warn('Sin actualización del catálogo',source); }
  }
}

// Patrimonio de la clase en millones de euros. La ficha de la gestora no
// acredita disponibilidad ni traspasabilidad en la cuenta del usuario.
const facts=[
  ['IE00B18GC888','RF_GLOBAL',1560,154,0.15,true],
  ['IE0032126645','RV_DESARROLLADA',4190,290,0.10,false],
  ['IE0031786696','RV_EMERGENTE',2020,154,0.23,false],
  ['IE00BYX5N771','RV_DESARROLLADA',344.4273,104,0.10,false],
];
export function catalogFor(state,now=Date.now()) {
  const cache=read(), entities=new Map();
  for (const [isin,asset,aum,months,ter,hedge] of facts) {
    const f=[...INITIAL_FUNDS,...CANDIDATE_FUNDS].find(f=>f.isin===isin);
    entities.set(isin,{isin,nombre:f.name,gestora:f.gestora,as_of:'2026-12-16',
      myinvestor_meta:{tipo_producto:'FONDO_INDEXADO',inversion_minima_eur:1},
      clasificacion:{clase_activo:asset,indice_referencia_id:f.benchmarkName},
      estructura:{aum_eur:aum,antiguedad_meses:months,divisa_cubierta:hedge,divisa_cotizacion:'EUR',politica_dividendos:'ACUMULACION'},
      costes_y_replica:{ter}});
  }
  const expired=cache.catalog && now-cache.catalog.at>7*DAY;
  for (const source of Object.keys(sources)) {
    const entry=cache[source];
    if (!entry || now-entry.at>sources[source]*DAY) continue;
    for (const row of entry.rows) {
      const item={...row};
      if (source!=='catalog') delete item.myinvestor_meta;
      entities.set(row.isin,merge(entities.get(row.isin),item));
    }
  }
  if (now-state.weeklyReview?.at<7*DAY) {
    for (const [isin,history] of Object.entries(state.weeklyReview.histories??{})) {
      if (!entities.has(isin)) entities.set(isin,merge({},{isin}));
      const item=entities.get(isin);
      item.nav_history_daily??=history;
    }
  }
  for (const fund of state.funds) {
    const item=entities.get(fund.isin);
    if (!item) continue;
    if (Number.isFinite(fund.terPct) && (fund.feeSource==='Manual' || item.costes_y_replica.ter==null || !cache.catalog))
      item.costes_y_replica.ter=fund.terPct;
  }
  for (const e of entities.values()) {
    const verified=state.modeConfig.verifiedFunds?.[e.isin];
    const catalogNegative = e.myinvestor_meta.disponible===false || e.myinvestor_meta.traspasable_es===false;
    if (e.myinvestor_meta.disponible===true && e.myinvestor_meta.traspasable_es===true) {
      e.myinvestor_meta.evidenceSource ??= cache.catalog ? 'Catálogo importado' : 'Ficha semilla';
      e.myinvestor_meta.verifiedAt ??= cache.catalog?.at || null;
    }
    if (!catalogNegative && verified && Number.isFinite(verified.at) && verified.at <= now && now-verified.at<7*DAY && Number.isFinite(verified.minimum) && verified.minimum >= 0) {
      Object.assign(e.myinvestor_meta,{
        disponible:true,traspasable_es:true,inversion_minima_eur:verified.minimum,
        evidenceSource:'Confirmación manual MyInvestor',verifiedAt:verified.at,expiresAt:verified.at+7*DAY,
      });
    }
  }
  return {catalog:rankCatalog([...entities.values()],state.modeConfig.capitalLimitEur??1000,now),expired:!!expired};
}
