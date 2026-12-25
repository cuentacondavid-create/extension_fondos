import { apportion, evaluateSwedroe525Band } from './math-engine.mjs';
import { evaluateTransferEligibility, madridDate } from './quant.mjs';

const cents = (n) => Math.round(n * 100);
const pct = (n) => Number(n.toFixed(2));
const fmt = (n) => pct(n).toLocaleString('es-ES') + ' %';
const sum = (list, fn) => list.reduce((v, x) => v + fn(x), 0);
export { madridDate };

export function periodBudget(cfg, month = madridDate().slice(0, 7)) {
  if (cfg.mode !== 'FONDO_MAS_LIQUIDO') return 0;
  const cash = cents(cfg.liquidCapitalEur);
  if (cfg.period?.month === month) return Math.min(cash, cfg.period.remaining) / 100;
  const months = cfg.period?.monthsLeft ?? cfg.dcaMonths;
  return Math.ceil(cash / Math.max(1, months)) / 100;
}

export function deductCash(cfg, amount, month = madridDate().slice(0, 7), fundId) {
  const remaining = cents(periodBudget(cfg, month)) - cents(amount);
  if (remaining < 0) throw Error('La aportación excede el presupuesto mensual.');
  const months = cfg.period?.monthsLeft ?? cfg.dcaMonths;
  const paid = cfg.period?.month === month ? { ...cfg.period.paid } : {};
  if (fundId) paid[fundId] = (paid[fundId] ?? 0) + cents(amount);
  cfg.period = { month, remaining, paid, monthsLeft: cfg.period?.month === month ? months : Math.max(1, months - 1) };
  cfg.liquidCapitalEur = (cents(cfg.liquidCapitalEur) - cents(amount)) / 100;
}

// El mínimo se comprueba sobre la orden redondeada. Las fracciones rechazadas
// pasan al mayor déficit relativo con capacidad disponible.
function allocate(rows, budget) {
  const gaps = rows.map((r) => (r.dest ? r.gap : 0));
  const amounts = apportion(Math.min(budget, sum(gaps, (x) => x)), gaps);
  let left = budget;
  rows.forEach((r, i) => {
    r.cash = amounts[i] >= r.min ? amounts[i] : 0;
    left -= r.cash;
  });
  const priority = rows.filter((r) => r.dest && r.gap).sort((a, b) => (b.gap - b.cash) / b.goal - (a.gap - a.cash) / a.goal);
  for (const r of priority) {
    const extra = Math.min(left, r.gap - r.cash);
    if (extra + r.cash >= r.min) {
      r.cash += extra;
      left -= extra;
    }
  }
  return left;
}

function greedyTransfers(sources, dests) {
  const sCopy = sources.map((s) => ({ ...s }));
  const dCopy = dests.map((d) => ({ ...d }));
  const moves = [];
  while (sCopy.length && dCopy.length) {
    sCopy.sort((a, b) => b.balance - a.balance);
    dCopy.sort((a, b) => a.balance - b.balance);
    const src = sCopy[0];
    const dst = dCopy.find((d) => Math.min(src.balance, -d.balance) >= d.min && src.f.id !== d.f.id && src.f.isin !== d.f.isin);
    if (!dst) {
      sCopy.shift();
      continue;
    }
    const amount = Math.min(src.balance, -dst.balance);
    moves.push({ srcIdx: src.idx, dstIdx: dst.idx, amount });
    src.balance -= amount;
    dst.balance += amount;
    if (!src.balance) sCopy.shift();
    if (!dst.balance) dCopy.splice(dCopy.indexOf(dst), 1);
  }
  return moves;
}

/**
 * Resuelve traspasos minimizando primero el desequilibrio restante, luego el
 * número de operaciones y por último el importe total trasladado.
 */
function solveTransfers(sources, dests) {
  const greedy = greedyTransfers(sources, dests);
  if (sources.length + dests.length > 8 || sources.length * dests.length > 16) return greedy;

  const sRem = sources.map((s) => s.balance);
  const dNeed = dests.map((d) => -d.balance);
  const greedyMatched = sum(greedy, (m) => m.amount);
  const greedyMoves = greedy.length;

  let best = { matched: greedyMatched, count: greedyMoves, amount: greedyMatched, moves: greedy };
  let steps = 0;
  const MAX_STEPS = 2500;

  const isBetter = (matched, count, amount) => {
    if (matched !== best.matched) return matched > best.matched;
    if (count !== best.count) return count < best.count;
    return amount < best.amount;
  };

  function search(matched, currentMoves) {
    if (++steps > MAX_STEPS) return;
    const remSource = sRem.reduce((a, b) => a + b, 0);
    const remDest = dNeed.reduce((a, b) => a + b, 0);
    const upperBound = matched + Math.min(remSource, remDest);
    if (upperBound < best.matched) return;
    if (upperBound === best.matched && currentMoves.length >= best.count) return;

    // Elegir origen con mayor saldo pendiente para ramificar de forma acotada
    let si = -1;
    for (let i = 0; i < sRem.length; i++) {
      if (sRem[i] > 0 && (si === -1 || sRem[i] > sRem[si])) si = i;
    }
    if (si === -1) {
      if (isBetter(matched, currentMoves.length, matched)) {
        best = { matched, count: currentMoves.length, amount: matched, moves: [...currentMoves] };
      }
      return;
    }

    // Priorizar coincidencias exactas o destinos con mayor déficit
    const candidates = [];
    for (let j = 0; j < dNeed.length; j++) {
      if (dNeed[j] <= 0) continue;
      if (sources[si].f.id === dests[j].f.id || sources[si].f.isin === dests[j].f.isin) continue;
      const amt = Math.min(sRem[si], dNeed[j]);
      if (amt >= dests[j].min) candidates.push({ j, amt, exact: sRem[si] === dNeed[j] });
    }

    if (!candidates.length) {
      const saved = sRem[si];
      sRem[si] = 0;
      search(matched, currentMoves);
      sRem[si] = saved;
      return;
    }

    candidates.sort((a, b) => Number(b.exact) - Number(a.exact) || b.amt - a.amt);
    for (const c of candidates) {
      sRem[si] -= c.amt;
      dNeed[c.j] -= c.amt;
      currentMoves.push({ srcIdx: sources[si].idx, dstIdx: dests[c.j].idx, amount: c.amt });
      search(matched + c.amt, currentMoves);
      currentMoves.pop();
      sRem[si] += c.amt;
      dNeed[c.j] += c.amt;
    }
  }

  search(0, []);
  return best.moves;
}

export function resolvePlanStateLabel(plan, proposalsCount, alerts = []) {
  const hasMissing = alerts.some((a) => a.code === 'MISSING_TARGET');
  const hasLocks = alerts.some((a) => a.code === 'LOCKED_TAX_FRICTION');
  if (plan.status === 'PENDING_VALUATION' || (plan.fund_table && !plan.fund_table.length) || (hasMissing && !proposalsCount && !plan.unallocated_eur)) return 'Faltan datos';
  if (proposalsCount > 0) return 'Propuesta disponible';
  if (plan.unallocated_eur > 0 || plan.pending_candidate) return 'Hay efectivo pendiente';
  if (plan.status === 'PARTIAL_OR_BLOCKED' || hasMissing || hasLocks) {
    return plan.status === 'IN_BAND' ? 'Dentro de banda' : 'Faltan datos';
  }
  return 'Dentro de banda';
}

export function rebalance(analyzed, cfg, sliders, catalog, now = Date.now()) {
  const month = madridDate(new Date(now)).slice(0, 7);
  const budget = cents(periodBudget(cfg, month));
  const total = sum(analyzed, (a) => cents(a.position.currentValueEur));
  const blocked = analyzed.some((a) => a.position.valuationPending || !Number.isFinite(a.position.currentValueEur) || a.position.currentValueEur < 0);
  const missing = Math.max(0, 100 - sum(analyzed, (a) => a.targetWeightPct));
  const goals = apportion(total + budget, [...analyzed.map((a) => a.targetWeightPct), missing]);
  const alerts = [];
  const proposals = [];

  const rows = analyzed.map((a, idx) => {
    const f = a.position;
    const p = catalog.get(f.isin);
    const value = cents(f.currentValueEur);
    const elig = evaluateTransferEligibility({ fund: f, product: p, isDestination: true, now, modeConfig: cfg });
    const allowed = elig.allowedSource;
    const dest = elig.allowedDestination;
    if (!allowed) alerts.push({ code: 'LOCKED_TAX_FRICTION', isin: f.isin, fundId: f.id, reasons: elig.reasons });
    const rawMin = value ? p?.m?.inversion_minima_posterior_eur ?? p?.min : p?.min;
    const validMin = Number.isFinite(rawMin) && rawMin >= 0;
    const min = dest && validMin ? Math.max(1, Math.ceil(100 * rawMin - 1e-8)) : Infinity;
    return { idx, f, a, value, goal: goals[idx], gap: Math.max(0, goals[idx] - value), cash: 0, transferNet: 0, min, allowed, dest: dest && validMin, eligReasons: elig.reasons };
  });

  const issue = blocked || !rows.length || missing > 1e-7;
  const paid = cfg.period?.month === month ? cfg.period.paid : null;
  let left = budget;
  if (!issue && budget) {
    if (paid) {
      const prior = rows.map((r) => Math.min(r.value, paid[r.f.id] ?? 0));
      const initial = rows.map((r, i) => ({ ...r, gap: Math.max(0, r.goal - r.value + prior[i]) }));
      allocate(initial, budget + sum(prior, (x) => x));
      for (const [i, r] of rows.entries()) {
        const amount = Math.min(left, r.gap, initial[i].cash - prior[i]);
        if (amount >= r.min) {
          r.cash = amount;
          left -= amount;
        }
      }
    } else left = allocate(rows, budget);
  }
  if (blocked) alerts.push({ code: 'PENDING_VALUATION' });
  if (missing > 1e-7) alerts.push({ code: 'MISSING_TARGET', weight_pct: pct(missing) });

  function add(src, dst, amount, reason) {
    const from = src?.f;
    const to = dst.f;
    proposals.push({
      id: ['plan', from?.id ?? 'cash', to.id, amount, src?.value ?? budget].join('-'),
      operationType: !src ? 'APORTACION_LIQUIDO' : amount === src.value ? 'TRASPASO_TOTAL' : 'TRASPASO_PARCIAL',
      fromFundId: from?.id ?? 'LIQUIDEZ_EFECTIVO',
      fromIsin: from?.isin ?? 'CASH-EUR',
      fromFundName: from?.name ?? 'Líquido del mes',
      fromBroker: from?.broker ?? to.broker,
      fromInitialBalanceEur: from ? src.value / 100 : budget / 100,
      toBroker: to.broker,
      toIsin: to.isin,
      toFundId: to.id,
      toFundName: to.name,
      amountEur: amount / 100,
      sourcePct: pct(100 * amount / (src?.value ?? budget)),
      reason,
      candidate: to.candidate,
      nav: to.navCurrent,
      asOf: to.navDate,
      toCagr3yPct: to.cagr3yPct,
      terPct: to.terPct,
    });
  }

  const after = total + budget - left;
  const targets = apportion(after, [...rows.map((r) => r.a.targetWeightPct), missing]);
  for (const [i, r] of rows.entries()) {
    const { a } = r;
    if (r.cash) add(null, r, r.cash, `Pesa un ${fmt(a.currentWeightPct)} y su objetivo es el ${fmt(a.targetWeightPct)}. La aportación reduce el déficit sin vender.`);
    const value = r.value + r.cash;
    r.weight = after ? 100 * value / after : 0;
    r.balance = value - targets[i];
    r.breach = after > 0 && (cfg.rebalanceBandMode === 'FIXED'
      ? Math.abs(r.weight - a.targetWeightPct) >= sliders.driftThresholdPct
      : evaluateSwedroe525Band(r.weight, a.targetWeightPct).triggered);
  }

  const breach = rows.some((r) => r.breach);
  if (!issue && !left && breach) {
    const sources = rows.filter((r) => r.allowed && r.balance > 0);
    const dests = rows.filter((r) => r.dest && r.balance < 0);
    const moves = solveTransfers(sources, dests);
    for (const m of moves) {
      const src = rows[m.srcIdx];
      const dst = rows[m.dstIdx];
      src.transferNet -= m.amount;
      dst.transferNet += m.amount;
      add(src, dst, m.amount, `${budget ? 'Tras aportar, el' : 'El'} origen pesa un ${fmt(src.weight)} frente al ${fmt(src.a.targetWeightPct)} objetivo. El destino pesa un ${fmt(dst.weight)} frente al ${fmt(dst.a.targetWeightPct)}.`);
      src.balance -= m.amount;
      dst.balance += m.amount;
    }
  }

  const incomplete = issue || left > 0 || (breach && rows.some((r) => r.balance !== 0));
  const reservedMissingEur = missing > 1e-7 && left > 0 ? Math.min(left, Math.round(goals.at(-1) || 0)) / 100 : 0;
  const reservedPendingValEur = blocked && budget > 0 ? budget / 100 : 0;
  const reservedMinOrLockEur = !blocked && left > 0 ? Math.max(0, Number((left / 100 - reservedMissingEur).toFixed(2))) : 0;

  const status = blocked ? 'PENDING_VALUATION' : incomplete ? 'PARTIAL_OR_BLOCKED' : breach ? 'ACTION_REQUIRED_BAND_BREACH' : budget ? 'CASH_FLOW' : 'IN_BAND';
  const plan = {
    status,
    state_label: 'Dentro de banda',
    analysis_month: month,
    monthly_contribution_eur: budget / 100,
    unallocated_eur: left / 100,
    reserved_breakdown: {
      missing_target_eur: reservedMissingEur,
      pending_valuation_eur: reservedPendingValEur,
      min_or_eligibility_eur: reservedMinOrLockEur,
    },
    cash_flow_allocation: rows.map(({ f, a, cash, weight, breach: rowBreach, dest }) => ({
      fund_id: f.id,
      isin: f.isin,
      name: f.name,
      current_weight_pct: a.currentWeightPct,
      target_weight_pct: a.targetWeightPct,
      after_cash_weight_pct: pct(weight),
      outside_band: rowBreach,
      suggested_contribution_eur: cash / 100,
      note: !dest ? 'Destino sin validar o excluido' : cash ? 'Déficit de peso' : 'Sin aportación',
    })),
    fund_table: rows.map((r, i) => {
      const projectedCents = r.value + r.cash + r.transferNet;
      return {
        fund_id: r.f.id,
        isin: r.f.isin,
        name: r.f.shortName || r.f.name,
        broker: r.f.broker,
        current_eur: r.value / 100,
        target_eur: targets[i] / 100,
        target_weight_pct: r.a.targetWeightPct,
        contribution_eur: r.cash / 100,
        transfer_net_eur: r.transferNet / 100,
        projected_eur: projectedCents / 100,
        projected_weight_pct: after > 0 ? pct((100 * projectedCents) / after) : 0,
        outside_band: r.breach,
      };
    }),
    tax_free_transfers: proposals.filter((p) => p.fromIsin !== 'CASH-EUR').map((p) => ({
      from_fund_id: p.fromFundId,
      from_isin: p.fromIsin,
      from_name: p.fromFundName,
      from_initial_balance_eur: p.fromInitialBalanceEur,
      to_fund_id: p.toFundId,
      to_isin: p.toIsin,
      to_name: p.toFundName,
      amount_eur: p.amountEur,
      source_pct: p.sourcePct,
      tax_impact_eur: 0,
    })),
  };

  plan.state_label = resolvePlanStateLabel(plan, proposals.length, alerts);
  return { plan, proposals, alerts };
}
