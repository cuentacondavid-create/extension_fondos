import { madridDate } from './proposals-engine.mjs';

const eur=n=>n.toLocaleString('es-ES',{minimumFractionDigits:2,maximumFractionDigits:2})+' €';
const pct=n=>n.toLocaleString('es-ES')+' %';
const fund=(name,isin)=>String(name).replace(/\s+/g,' ').slice(0,200)+' ('+isin+')';
const sum=moves=>moves.reduce((s,p)=>s+p.amountEur,0);
const isCash=p=>p.fromIsin==='CASH-EUR';

export function telegramReport(snap,individual) {
  const {summary,analysis:{rebalancing_plan:plan,portfolio_alerts:alerts}}=snap;
  const list=individual?[individual]:snap.proposals;
  const transfers=list.filter(p=>!isCash(p)),cash=list.filter(isCash);
  const lines=['Gestor de Fondos'], reasons=[];
  const pending=plan.pending_candidate;
  const blocked=plan.status==='PENDING_VALUATION';
  const actions=[];
  const originCounts=new Map();
  for (const p of transfers) originCounts.set(p.fromFundId,(originCounts.get(p.fromFundId)||0)+1);
  for (const p of [...transfers,...cash]) {
    const label=isCash(p)?'Aportar':plan.monthly_contribution_eur>0?'Tras aportar, traspasar':'Traspasar';
    const multiSameSrc=!isCash(p) && (originCounts.get(p.fromFundId)||0)>1;
    const src=isCash(p)?'del efectivo del mes':multiSameSrc && p.fromInitialBalanceEur!=null
      ? 'del saldo inicial de origen ('+eur(p.fromInitialBalanceEur)+')'
      : 'del saldo inicial de origen';
    const move=[label+' '+eur(p.amountEur)+' · '+pct(p.sourcePct)+' '+src];
    if (!isCash(p)) move.push('De '+fund(p.fromFundName,p.fromIsin));
    move.push('A '+fund(p.toFundName,p.toIsin));
    actions.push((list.length>1 ? (actions.length+1)+'. ' : '')+move.join('\n'));
    reasons.push(p.reason);
  }
  if (!individual && !transfers.length) lines.push(blocked?'Traspasos pendientes de valoración.':'Sin traspasos propuestos.');
  if (actions.length>1) lines.push('Total en traspasos '+eur(sum(transfers))+' · Aportaciones '+eur(sum(cash)));
  lines.push(...actions);
  if (!individual) {
    if (plan?.state_label) reasons.unshift('Estado del plan: '+plan.state_label+'.');
    if (plan.unallocated_eur) {
      const rb=plan.reserved_breakdown||{};
      const detail=[rb.missing_target_eur>0 && eur(rb.missing_target_eur)+' por bloque sin asignar',
        rb.pending_valuation_eur>0 && eur(rb.pending_valuation_eur)+' por valoración pendiente',
        rb.min_or_eligibility_eur>0 && eur(rb.min_or_eligibility_eur)+' por mínimos o elegibilidad'].filter(Boolean).join(', ');
      lines.push('Reservar '+eur(plan.unallocated_eur)+' del mes.'+(detail?' ('+detail+')':''));
    } else if (!cash.length) lines.push('Sin efectivo para invertir este mes.');
    if (pending) {
      lines.push('Posible destino de la reserva · pendiente de confirmar\n'+eur(pending.amount_eur)+' en '+fund(pending.name,pending.isin));
      reasons.push(pending.reason);
    }
    const future=summary.liquidCapitalEur-plan.monthly_contribution_eur;
    if (future>0.005) lines.push('Para próximos meses quedan '+eur(future)+'.');
    if (blocked) reasons.push('Completa las valoraciones pendientes antes de operar.');
    else if (plan.status==='IN_BAND' && !transfers.length) reasons.push('Los pesos están dentro de sus bandas de tolerancia.');
    else if (plan.status==='CASH_FLOW') reasons.push('Con la aportación los pesos quedan dentro de las bandas.');
    if (plan.unallocated_eur && !pending && !blocked) reasons.push('No hay destino validado con déficit y mínimo suficiente para toda la aportación.');
    if (!pending && alerts.some(a=>a.code==='MISSING_TARGET')) reasons.push('Hay un objetivo de riesgo sin fondo asignado.');
    if (alerts.some(a=>a.code==='STALE_CATALOG')) reasons.push('El catálogo importado necesita actualizarse.');
    const locks=alerts.filter(a=>a.code==='LOCKED_TAX_FRICTION').length;
    if (locks) reasons.push(locks===1?'Se excluye una posición sin diferimiento confirmado.':'Se excluyen de los traspasos '+locks+' posiciones sin diferimiento confirmado.');
    if (alerts.some(a=>a.code==='CURRENCY_RISK_BONDS')) reasons.push('Hay renta fija sin cobertura con más del 20 % en otras divisas.');
    if (alerts.some(a=>a.code==='UNNECESSARY_HEDGE_COST')) reasons.push('Revisa el coste de cobertura de la renta variable.');
    if (alerts.some(a=>a.code==='OVERLAP')) reasons.push('Revisa los solapamientos en el panel.');
    if (summary.feesIncomplete) reasons.push('Costes parciales: faltan gastos (TER) en uno o más fondos.');
    const sat=snap.analysis?.satellite;
    if (sat?.sellAlertsCount>0) reasons.push('Vigilancia cartera: '+sat.sellAlertsCount+(sat.sellAlertsCount===1?' posición rompe SMA200 o deteriora valor.':' posiciones rompen SMA200 o deterioran valor.'));
    if (sat?.dividendAlertsCount>0) reasons.push('Alerta dividendos: '+sat.dividendAlertsCount+(sat.dividendAlertsCount===1?' posición con recorte o retraso de reparto.':' posiciones con recorte o retraso de reparto.'));
    if (plan.status==='PARTIAL_OR_BLOCKED' && !plan.unallocated_eur && !alerts.some(a=>a.code==='MISSING_TARGET'))
      reasons.push('Queda desviación por mínimos o por posiciones que no se pueden traspasar.');
    if (!pending && !list.some(p=>p.weekly)) reasons.push(summary.reviewStatus);
  }
  if (transfers.length && plan.monthly_contribution_eur>0) reasons.push('Registra primero las aportaciones y comprueba los importes recalculados.');
  if (transfers.length) reasons.push('Usa el traspaso directo entre fondos. Confirma los requisitos de diferimiento con el bróker.');
  lines.push('Motivos\n'+reasons.map((r,i)=>actions.length>1 && i<actions.length ? (i+1)+'. '+r:r).join('\n'));
  if (!individual) lines.push((blocked?'Valoración incompleta':'Cartera '+eur(summary.totalCurrentValueEur))+' · Efectivo '+eur(summary.liquidCapitalEur)+
    (actions.length?'\nPlan pendiente de registrar. No repitas operaciones ya realizadas.':''));
  const report=lines.join('\n\n');
  if (report.length<=4000) return report;
  // Un único aviso. Nunca cortar un ISIN ni una operación por la mitad.
  const short=['Gestor de Fondos','Plan parcial · consulta el plan completo antes de operar.',
    'Traspasos '+eur(sum(transfers))+' · Aportaciones '+eur(sum(cash))];
  for (const action of actions) {
    if (short.join('\n\n').length+action.length>3300) break;
    short.push(action);
  }
  short.push('Motivos\n'+reasons[0].slice(0,500)+'\nMás detalles en la aplicación.');
  return short.join('\n\n');
}

const madridHour=date=>Number(date.toLocaleString('en-GB',{timeZone:'Europe/Madrid',hour:'2-digit',hourCycle:'h23'}));

export function dueSlot(cfg,meta,now=new Date()) {
  if (!cfg.enabled || !cfg.autoSendOnDrift || !cfg.botToken || !cfg.chatId || now.getTime()<meta.retryUntilMs) return null;
  const hour=madridHour(now);
  const slot=hour>=19 && cfg.dailyReports===2?19:hour>=10?10:null;
  if (!slot) return null;
  const key=madridDate(now)+'/'+slot;
  if (meta.lastSlot>=key) return null;
  if (!meta.lastSlot && meta.lastSentAt) {
    const last=new Date(meta.lastSentAt);
    if (madridDate(last)===madridDate(now) && (slot===10 || madridHour(last)>=19)) return null;
  }
  return key;
}
