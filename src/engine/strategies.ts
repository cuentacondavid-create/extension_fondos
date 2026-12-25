// ============================================================================
// SRC/ENGINE/STRATEGIES.TS · REBALANCEO, OPERACIONES FIFO, REVISIÓN SEMANAL,
// ESTUDIO FUERA DE MUESTRA, NÚCLEO-SATÉLITE, CATÁLOGO Y TELEGRAM
// ============================================================================
import {
  apportion,
  CANDIDATE_FUNDS,
  estimateFifoSaleTax,
  computeTierWeightsFromSliders,
  DAY_MS,
  DEFAULT_SATELLITE_CONFIG,
  estimateOutOfMarketDragEur,
  evaluateSwedroe525Band,
  evaluateTransferEligibility,
  finite,
  getBrokerMeta,
  isEtfProduct,
  isHedgedText,
  isValidIsoDate,
  madridDate,
  normalizeIsin,
  SATELLITE_UNIVERSE,
  type FundRecord,
  type ModeConfig,
  type PortfolioState,
  type PriceRow,
  type SlidersConfig,
} from './core.ts';

const cents = (n: number) => Math.round(n * 100);
const pct = (n: number) => Number(n.toFixed(2));
const round2 = (n: number) => (finite(n) ? Math.round(n * 100) / 100 : 0);
const round2Opt = (n: number) => (finite(n) ? Math.round(n * 100) / 100 : null);
const round4Opt = (n: number) => (finite(n) ? Math.round(n * 10000) / 10000 : null);
const round6 = (n: number) => Math.round((Number(n) || 0) * 1e6) / 1e6;
const fmtPctEs = (n: number) => pct(n).toLocaleString('es-ES') + ' %';
const fmtEurEs = (n: number) => n.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
const sumBy = <T>(list: T[], fn: (item: T) => number) => list.reduce((v, x) => v + fn(x), 0);
const mean = (arr: number[]) => arr.reduce((s, v) => s + v, 0) / arr.length;
const EPS = 1e-8;
export const WEEK_MS = 7 * DAY_MS;

// ----------------------------------------------------------------------------
// 1. REBALANCEO Y OPTIMIZACIÓN DE TRASPASOS (PROPOSALS ENGINE)
// ----------------------------------------------------------------------------
export function periodBudget(cfg: ModeConfig, month: string = madridDate().slice(0, 7)): number {
  if (cfg.mode !== 'FONDO_MAS_LIQUIDO') return 0;
  const cash = cents(cfg.liquidCapitalEur);
  if (cfg.period?.month === month) return Math.min(cash, cfg.period.remaining) / 100;
  const months = cfg.period?.monthsLeft ?? cfg.dcaMonths;
  return Math.ceil(cash / Math.max(1, months)) / 100;
}

export function deductCash(cfg: ModeConfig, amount: number, month: string = madridDate().slice(0, 7), fundId?: string) {
  const remaining = cents(periodBudget(cfg, month)) - cents(amount);
  if (remaining < 0) throw new Error('La aportación excede el presupuesto mensual.');
  const months = cfg.period?.monthsLeft ?? cfg.dcaMonths;
  const paid = cfg.period?.month === month ? { ...cfg.period.paid } : {};
  if (fundId) paid[fundId] = (paid[fundId] ?? 0) + cents(amount);
  cfg.period = { month, remaining, paid, monthsLeft: cfg.period?.month === month ? months : Math.max(1, months - 1) };
  cfg.liquidCapitalEur = (cents(cfg.liquidCapitalEur) - cents(amount)) / 100;
}

function allocateCash(rows: any[], budget: number): number {
  const gaps = rows.map((r) => (r.dest ? r.gap : 0));
  const amounts = apportion(Math.min(budget, sumBy(gaps, (x) => x)), gaps);
  let left = budget;
  rows.forEach((r, i) => {
    r.cash = amounts[i] >= r.min ? amounts[i] : 0;
    left -= r.cash;
  });
  const priority = rows
    .filter((r) => r.dest && r.gap)
    .sort((a, b) => (b.gap - b.cash) / b.goal - (a.gap - a.cash) / a.goal);
  for (const r of priority) {
    const extra = Math.min(left, r.gap - r.cash);
    if (extra + r.cash >= r.min) {
      r.cash += extra;
      left -= extra;
    }
  }
  return left;
}

function greedyTransfers(sources: any[], dests: any[]) {
  const sCopy = sources.map((s) => ({ ...s }));
  const dCopy = dests.map((d) => ({ ...d }));
  const moves: Array<{ srcIdx: number; dstIdx: number; amount: number }> = [];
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

export function solveTransfers(sources: any[], dests: any[]) {
  const greedy = greedyTransfers(sources, dests);
  if (sources.length + dests.length > 8 || sources.length * dests.length > 16) return greedy;

  const sRem = sources.map((s) => s.balance);
  const dNeed = dests.map((d) => -d.balance);
  const greedyMatched = sumBy(greedy, (m) => m.amount);
  let best = { matched: greedyMatched, count: greedy.length, amount: greedyMatched, moves: greedy };
  let steps = 0;
  const MAX_STEPS = 2500;

  const isBetter = (matched: number, count: number, amount: number) => {
    if (matched !== best.matched) return matched > best.matched;
    if (count !== best.count) return count < best.count;
    return amount < best.amount;
  };

  function search(matched: number, currentMoves: Array<{ srcIdx: number; dstIdx: number; amount: number }>) {
    if (++steps > MAX_STEPS) return;
    const remSource = sRem.reduce((a, b) => a + b, 0);
    const remDest = dNeed.reduce((a, b) => a + b, 0);
    const upperBound = matched + Math.min(remSource, remDest);
    if (upperBound < best.matched) return;
    if (upperBound === best.matched && currentMoves.length >= best.count) return;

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

    const candidates: Array<{ j: number; amt: number; exact: boolean }> = [];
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

export function resolvePlanStateLabel(plan: any, proposalsCount: number, alerts: any[] = []): string {
  const hasMissing = alerts.some((a) => a.code === 'MISSING_TARGET');
  const hasLocks = alerts.some((a) => a.code === 'LOCKED_TAX_FRICTION');
  if (plan.status === 'PENDING_VALUATION' || (plan.fund_table && !plan.fund_table.length) || (hasMissing && !proposalsCount && !plan.unallocated_eur)) {
    return 'Faltan datos';
  }
  if (proposalsCount > 0) return 'Propuesta disponible';
  if (plan.unallocated_eur > 0 || plan.pending_candidate) return 'Hay efectivo pendiente';
  if (plan.status === 'PARTIAL_OR_BLOCKED' || hasMissing || hasLocks) {
    return plan.status === 'IN_BAND' ? 'Dentro de banda' : 'Faltan datos';
  }
  return 'Dentro de banda';
}

export function rebalance(analyzed: any[], cfg: ModeConfig, sliders: SlidersConfig, catalog: Map<string, any>, now = Date.now()) {
  const month = madridDate(new Date(now)).slice(0, 7);
  const budget = cents(periodBudget(cfg, month));
  const total = sumBy(analyzed, (a) => cents(a.position.currentValueEur));
  const blocked = analyzed.some((a) => a.position.valuationPending || !finite(a.position.currentValueEur) || a.position.currentValueEur < 0);
  const missing = Math.max(0, 100 - sumBy(analyzed, (a) => a.targetWeightPct));
  const goals = apportion(total + budget, [...analyzed.map((a) => a.targetWeightPct), missing]);
  const alerts: any[] = [];
  const proposals: any[] = [];

  const rows = analyzed.map((a, idx) => {
    const f = a.position;
    const p = catalog.get(f.isin);
    const value = cents(f.currentValueEur);
    const elig = evaluateTransferEligibility({ fund: f, product: p, isDestination: true, now, modeConfig: cfg });
    const allowed = elig.allowedSource;
    const dest = elig.allowedDestination;
    if (!allowed) alerts.push({ code: 'LOCKED_TAX_FRICTION', isin: f.isin, fundId: f.id, reasons: elig.reasons });
    const rawMin = value ? p?.m?.inversion_minima_posterior_eur ?? p?.min : p?.min;
    const validMin = finite(rawMin) && rawMin >= 0;
    const min = dest && validMin ? Math.max(1, Math.ceil(100 * rawMin - 1e-8)) : Infinity;
    return { idx, f, a, value, goal: goals[idx], gap: Math.max(0, goals[idx] - value), cash: 0, transferNet: 0, min, allowed, dest: dest && validMin, eligReasons: elig.reasons, weight: 0, balance: 0, breach: false };
  });

  const issue = blocked || !rows.length || missing > 1e-7;
  const paid = cfg.period?.month === month ? cfg.period.paid : null;
  let left = budget;
  if (!issue && budget) {
    if (paid) {
      const prior = rows.map((r) => Math.min(r.value, paid[r.f.id] ?? 0));
      const initial = rows.map((r, i) => ({ ...r, gap: Math.max(0, r.goal - r.value + prior[i]) }));
      allocateCash(initial, budget + sumBy(prior, (x) => x));
      for (const [i, r] of rows.entries()) {
        const amount = Math.min(left, r.gap, initial[i].cash - prior[i]);
        if (amount >= r.min) {
          r.cash = amount;
          left -= amount;
        }
      }
    } else left = allocateCash(rows, budget);
  }
  if (blocked) alerts.push({ code: 'PENDING_VALUATION' });
  if (missing > 1e-7) alerts.push({ code: 'MISSING_TARGET', weight_pct: pct(missing) });

  function add(src: any, dst: any, amount: number, reason: string) {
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
      sourcePct: pct((100 * amount) / (src?.value ?? budget)),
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
    if (r.cash) {
      add(null, r, r.cash, `Pesa un ${fmtPctEs(a.currentWeightPct)} y su objetivo es el ${fmtPctEs(a.targetWeightPct)}. La aportación reduce el déficit sin vender.`);
    }
    const value = r.value + r.cash;
    r.weight = after ? (100 * value) / after : 0;
    r.balance = value - targets[i];
    r.breach =
      after > 0 &&
      ((a.targetWeightPct === 0 && value > 0) ||
        (cfg.rebalanceBandMode === 'FIXED'
          ? Math.abs(r.weight - a.targetWeightPct) >= sliders.driftThresholdPct
          : evaluateSwedroe525Band(r.weight, a.targetWeightPct).triggered));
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
      add(
        src,
        dst,
        m.amount,
        `${budget ? 'Tras aportar, el' : 'El'} origen pesa un ${fmtPctEs(src.weight)} frente al ${fmtPctEs(src.a.targetWeightPct)} objetivo. El destino pesa un ${fmtPctEs(dst.weight)} frente al ${fmtPctEs(dst.a.targetWeightPct)}.`,
      );
      src.balance -= m.amount;
      dst.balance += m.amount;
    }
  }

  const incomplete = issue || left > 0 || (breach && rows.some((r) => r.balance !== 0));
  const reservedMissingEur = missing > 1e-7 && left > 0 ? Math.min(left, Math.round(goals.at(-1) || 0)) / 100 : 0;
  const reservedPendingValEur = blocked && budget > 0 ? budget / 100 : 0;
  const reservedMinOrLockEur = !blocked && left > 0 ? Math.max(0, Number((left / 100 - reservedMissingEur).toFixed(2))) : 0;

  const status = blocked
    ? 'PENDING_VALUATION'
    : incomplete
      ? 'PARTIAL_OR_BLOCKED'
      : breach
        ? 'ACTION_REQUIRED_BAND_BREACH'
        : budget
          ? 'CASH_FLOW'
          : 'IN_BAND';

  const plan: any = {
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
    tax_free_transfers: proposals
      .filter((p) => p.fromIsin !== 'CASH-EUR')
      .map((p) => ({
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

// ----------------------------------------------------------------------------
// 2. LOTES FIFO, LIQUIDACIÓN REAL, IDEMPOTENCIA Y VALIDACIÓN (OPERATIONS)
// ----------------------------------------------------------------------------
export function normalizeLot(lot: any, fallbackBroker = '') {
  const units = Number(lot?.units);
  const costEur = Number(lot?.costEur ?? lot?.investedEur);
  const fiscalDate = isValidIsoDate(lot?.fiscalDate) ? lot.fiscalDate : isValidIsoDate(lot?.date) ? lot.date : null;
  const entryDate = isValidIsoDate(lot?.entryDate) ? lot.entryDate : fiscalDate;
  return {
    lotId: String(lot?.lotId || `lot_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`),
    date: fiscalDate,
    fiscalDate,
    entryDate,
    units: finite(units) && units > 0 ? units : 0,
    buyNav: finite(Number(lot?.buyNav)) && Number(lot.buyNav) > 0 ? Number(lot.buyNav) : units > 0 && costEur >= 0 ? costEur / units : null,
    costEur: finite(costEur) && costEur >= 0 ? round2(costEur) : 0,
    investedEur: finite(costEur) && costEur >= 0 ? round2(costEur) : 0,
    feesEur: finite(Number(lot?.feesEur)) && Number(lot.feesEur) >= 0 ? round2(lot.feesEur) : 0,
    broker: String(lot?.broker || fallbackBroker || ''),
    sourceIsin: lot?.sourceIsin || null,
    sourceFundId: lot?.sourceFundId || null,
    incompleteHistory: Boolean(lot?.incompleteHistory || !fiscalDate),
  };
}

export function consumeLotsFifo(
  rawLots: any[] | undefined,
  unitsToMove: number,
  totalSrcUnits: number,
  srcInvestedEur: number,
  entryDate: string | null,
  sourceMeta: any = {},
) {
  const hasLots = Array.isArray(rawLots) && rawLots.length > 0;
  if (!hasLots || !(unitsToMove > 0)) {
    const ratio = totalSrcUnits > 0 && unitsToMove > 0 ? Math.min(1, unitsToMove / totalSrcUnits) : 0;
    const carriedCostEur = round2(srcInvestedEur * ratio);
    const remainingCostEur = round2(Math.max(0, srcInvestedEur - carriedCostEur));
    return {
      movedLots:
        unitsToMove > 0
          ? [
              {
                lotId: `lot_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
                date: sourceMeta.purchaseDate || null,
                fiscalDate: isValidIsoDate(sourceMeta.purchaseDate) ? sourceMeta.purchaseDate : null,
                entryDate: isValidIsoDate(entryDate) ? entryDate : null,
                units: round6(unitsToMove),
                buyNav: unitsToMove > 0 ? carriedCostEur / unitsToMove : null,
                costEur: carriedCostEur,
                investedEur: carriedCostEur,
                feesEur: round2(sourceMeta.feesEur || 0),
                broker: sourceMeta.toBroker || sourceMeta.fromBroker || '',
                sourceIsin: sourceMeta.fromIsin || null,
                sourceFundId: sourceMeta.fromFundId || null,
                incompleteHistory: true,
              },
            ]
          : [],
      remainingLots: [] as any[],
      carriedCostEur,
      remainingCostEur,
      incomplete: true,
    };
  }

  const normalized = rawLots.map((l) => normalizeLot(l, sourceMeta.fromBroker)).filter((l) => l.units > EPS);
  const sorted = [...normalized].sort((a, b) => (a.fiscalDate || '9999-99-99').localeCompare(b.fiscalDate || '9999-99-99'));

  let incomplete = sorted.some((l) => l.incompleteHistory || !l.fiscalDate);
  let leftUnits = unitsToMove;
  let carriedCostCents = 0;
  const movedLots: any[] = [];
  const remainingLots: any[] = [];

  for (let i = 0; i < sorted.length; i++) {
    const lot = sorted[i];
    if (leftUnits <= EPS) {
      remainingLots.push(lot);
      continue;
    }
    const takeUnits = Math.min(lot.units, leftUnits);
    const fullLot = takeUnits >= lot.units - EPS;
    const lotCostCents = Math.round(lot.costEur * 100);
    const takenCostCents = fullLot ? lotCostCents : Math.round(lotCostCents * (takeUnits / lot.units));
    const remCostCents = lotCostCents - takenCostCents;
    const remUnits = fullLot ? 0 : Math.max(0, lot.units - takeUnits);

    carriedCostCents += takenCostCents;
    leftUnits = Math.max(0, leftUnits - takeUnits);

    movedLots.push({
      lotId: `${lot.lotId}_t${i + 1}_${Math.random().toString(36).slice(2, 5)}`,
      date: lot.fiscalDate,
      fiscalDate: lot.fiscalDate,
      entryDate: isValidIsoDate(entryDate) ? entryDate : lot.entryDate,
      units: round6(takeUnits),
      buyNav: takeUnits > EPS ? takenCostCents / 100 / takeUnits : lot.buyNav,
      costEur: takenCostCents / 100,
      investedEur: takenCostCents / 100,
      feesEur: movedLots.length === 0 ? round2(sourceMeta.feesEur || 0) : 0,
      broker: sourceMeta.toBroker || lot.broker,
      sourceIsin: sourceMeta.fromIsin || lot.sourceIsin,
      sourceFundId: sourceMeta.fromFundId || lot.sourceFundId,
      incompleteHistory: lot.incompleteHistory,
    });

    if (remUnits > EPS) {
      remainingLots.push({
        ...lot,
        units: round6(remUnits),
        costEur: remCostCents / 100,
        investedEur: remCostCents / 100,
      });
    }
  }

  if (leftUnits > 1e-4) incomplete = true;
  const carriedCostEur = carriedCostCents / 100;
  const remainingCostEur = round2(remainingLots.reduce((s, l) => s + l.costEur, 0));
  return { movedLots, remainingLots, carriedCostEur, remainingCostEur, incomplete };
}

export function validateFundRecord(f: any): FundRecord {
  if (!f || typeof f !== 'object' || Array.isArray(f)) throw new Error('Posición de cartera inválida.');
  if (typeof f.id !== 'string' || !f.id.trim() || f.id.length > 80) throw new Error('Identificador de fondo inválido.');
  const isin = normalizeIsin(f.isin);
  if (!isin) throw new Error(`ISIN inválido en posición ${f.id}.`);
  if (typeof f.name !== 'string' || !f.name.trim() || f.name.length > 200) throw new Error(`Nombre inválido en ${isin}.`);
  if (!['ALTO', 'MEDIO', 'BAJO'].includes(f.riskTier)) throw new Error(`Bloque de riesgo inválido en ${isin}.`);
  if (typeof f.broker !== 'string' || !f.broker.trim()) throw new Error(`Bróker inválido en ${isin}.`);
  if (!finite(f.investedEur) || f.investedEur < 0) throw new Error(`Importe invertido inválido en ${isin}.`);
  if (!finite(f.currentValueEur) || f.currentValueEur < 0) throw new Error(`Valor actual inválido en ${isin}.`);
  if (f.units != null && (!finite(f.units) || f.units < 0)) throw new Error(`Participaciones inválidas en ${isin}.`);
  if (f.purchasePrice != null && (!finite(f.purchasePrice) || f.purchasePrice < 0)) throw new Error(`Precio de compra inválido en ${isin}.`);
  if (f.terPct != null && (!finite(f.terPct) || f.terPct < 0 || f.terPct > 100)) throw new Error(`TER inválido en ${isin}.`);
  if (f.lots != null) {
    if (!Array.isArray(f.lots)) throw new Error(`Lotes inválidos en ${isin}.`);
    for (const l of f.lots) {
      const cost = l?.costEur ?? l?.investedEur;
      if (!l || typeof l !== 'object' || !finite(l.units) || l.units < 0 || !finite(cost) || cost < 0) {
        throw new Error(`Lote con valores inválidos en ${isin}.`);
      }
    }
  }
  return { ...f, isin };
}

export function validateFundsArray(funds: unknown): FundRecord[] {
  if (!Array.isArray(funds)) throw new Error('La lista de fondos debe ser un array.');
  const seenIds = new Set<string>();
  return funds.map((f) => {
    const clean = validateFundRecord(f);
    if (seenIds.has(clean.id)) throw new Error(`Identificador de posición duplicado: ${clean.id}.`);
    seenIds.add(clean.id);
    return clean;
  });
}

function captureSnapshotSlice(state: PortfolioState, counterfactuals: any[]) {
  return {
    funds: structuredClone(state.funds),
    modeConfig: structuredClone({
      liquidCapitalEur: state.modeConfig.liquidCapitalEur,
      period: state.modeConfig.period ?? null,
    }),
    rotationDates: structuredClone(state.rotationDates || {}),
    counterfactuals: structuredClone(counterfactuals),
  };
}

export function undoOperationInMemory(
  currentState: PortfolioState,
  currentCfs: any[],
  opId: string,
  now = Date.now(),
  { forReplacement = false } = {},
) {
  const state = structuredClone(currentState);
  const ledger = state.operationsLedger || [];
  const target = ledger.find((o) => o.opId === opId && o.status === 'ACTIVE');
  if (!target) throw new Error('No existe ninguna operación activa con ese identificador.');
  const lastActive = [...ledger].reverse().find((o) => o.status === 'ACTIVE');
  if (lastActive?.opId !== opId) {
    throw new Error('Deshaz primero la operación más reciente para mantener la integridad de saldos y lotes.');
  }
  if (!target.beforeSlice) throw new Error('Falta el estado previo para revertir esta operación.');

  state.funds = structuredClone(target.beforeSlice.funds);
  state.modeConfig.liquidCapitalEur = target.beforeSlice.modeConfig.liquidCapitalEur;
  state.modeConfig.period = structuredClone(target.beforeSlice.modeConfig.period);
  state.rotationDates = structuredClone(target.beforeSlice.rotationDates);

  if (forReplacement) {
    state.operationsLedger = ledger.filter((o) => o.opId !== opId);
    const cfs = currentCfs.filter((c) => c.id !== opId && c.opId !== opId);
    return { state, counterfactuals: cfs, undoneOpId: opId };
  }

  target.status = 'UNDONE';
  target.undoneAt = new Date(now).toISOString();
  delete target.beforeSlice;
  state.operationsLedger = ledger.map((o) => (o.opId === opId ? target : o));
  state.revision = (Number(state.revision) || 0) + 1;

  const cfs = currentCfs.filter((c) => c.id !== opId && c.opId !== opId);
  return { state, counterfactuals: cfs, undoneOpId: opId };
}

export function applyOperationInMemory(
  currentState: PortfolioState,
  currentCfs: any[],
  {
    proposal,
    mode = 'ESTIMATE',
    settlement = null,
    clientRequestId = null,
    replaceOpId = null,
    candidateCatalog = [],
  }: {
    proposal?: any;
    mode?: string;
    settlement?: any;
    clientRequestId?: string | null;
    replaceOpId?: string | null;
    candidateCatalog?: any[];
  },
  now = Date.now(),
) {
  const reqId = clientRequestId ? String(clientRequestId) : null;
  if (reqId && (currentState.processedRequests || []).some((r) => r.key === reqId)) {
    return {
      state: currentState,
      counterfactuals: currentCfs,
      idempotentReplay: true,
      opId: currentState.processedRequests!.find((r) => r.key === reqId)!.opId,
    };
  }

  let baseState = structuredClone(currentState);
  let baseCfs = structuredClone(currentCfs);

  if (replaceOpId) {
    const ledger = baseState.operationsLedger || [];
    const targetOp = ledger.find((o) => o.opId === replaceOpId && o.status === 'ACTIVE');
    if (!targetOp) throw new Error('No se encontró la estimación activa a confirmar.');
    if (targetOp.mode === 'CONFIRMED_SETTLEMENT') throw new Error('Esa operación ya figura como liquidación real confirmada.');
    const lastActive = [...ledger].reverse().find((o) => o.status === 'ACTIVE');
    if (lastActive?.opId !== replaceOpId) {
      throw new Error('Solo se puede sustituir la última operación activa para conservar la coherencia de saldos.');
    }
    const undone = undoOperationInMemory(baseState, baseCfs, replaceOpId, now, { forReplacement: true });
    baseState = undone.state;
    baseCfs = undone.counterfactuals;
    proposal = proposal || targetOp.proposal;
  }

  if (!proposal || !proposal.toIsin) throw new Error('Propuesta inválida.');
  const isCash = proposal.operationType === 'APORTACION_LIQUIDO' || proposal.fromIsin === 'CASH-EUR';
  const isFull = proposal.operationType === 'TRASPASO_TOTAL';
  const todayIso = madridDate(new Date(now));

  const isConfirmed = mode === 'CONFIRMED_SETTLEMENT';
  let fromAmountEur = round2(Number(isConfirmed && settlement?.fromAmountEur != null ? settlement.fromAmountEur : proposal.amountEur || 0));
  const toAmountEur = round2(Number(isConfirmed && settlement?.toAmountEur != null ? settlement.toAmountEur : fromAmountEur));
  const feesEur = round2(Math.max(0, Number(settlement?.feesEur || 0)));

  if (!(fromAmountEur > 0) || !(toAmountEur > 0)) throw new Error('El importe de la operación debe ser mayor que cero.');

  const fromDate = isConfirmed ? settlement?.fromEffectiveDate || todayIso : todayIso;
  const toDate = isConfirmed ? settlement?.toEffectiveDate || fromDate : todayIso;
  if (!isValidIsoDate(fromDate) || !isValidIsoDate(toDate) || fromDate > todayIso || toDate > todayIso) {
    throw new Error('Las fechas efectivas de liquidación deben ser válidas y no futuras.');
  }

  const state = baseState;
  const counterfactuals = baseCfs;
  const beforeSlice = captureSnapshotSlice(state, counterfactuals);

  let carriedCost = toAmountEur;
  let fromEntryNav: number | null = null;
  let movedUnitsFromSrc: number | null = null;
  let transferredLots: any[] = [];
  let lotHistoryIncomplete = false;
  let homogeneousNotice = false;
  let srcBroker = proposal.fromBroker || 'MyInvestor';

  if (isCash) {
    const curMonth = todayIso.slice(0, 7);
    const opMonth = toDate.slice(0, 7);
    const targetMonth =
      state.modeConfig.period?.month && opMonth < state.modeConfig.period.month
        ? state.modeConfig.period.month
        : opMonth < curMonth && !state.modeConfig.period
          ? curMonth
          : opMonth;
    deductCash(state.modeConfig, fromAmountEur, targetMonth, proposal.toFundId);
    carriedCost = round2(fromAmountEur);
  } else {
    const src = state.funds.find((f) => f.id === proposal.fromFundId);
    if (!src) throw new Error('La posición de origen ya no está en la cartera.');
    srcBroker = src.broker || srcBroker;
    homogeneousNotice = state.funds.some((f) => f.id !== src.id && f.isin === src.isin && f.broker !== src.broker);
    if (src.currentValueEur + 0.01 < fromAmountEur) throw new Error('Saldo de origen insuficiente.');

    const effFromAmt = Math.min(src.currentValueEur, fromAmountEur);
    fromAmountEur = round2(effFromAmt);
    const totalUnits = Number(src.units) > 0 ? Number(src.units) : src.navCurrent && src.navCurrent > 0 ? src.currentValueEur / src.navCurrent : 0;

    if (isConfirmed && Number(settlement?.fromUnits) > 0) {
      movedUnitsFromSrc = Number(settlement.fromUnits);
      if (totalUnits > 0 && movedUnitsFromSrc > totalUnits + 1e-4) {
        throw new Error('Las participaciones reembolsadas superan las disponibles en origen.');
      }
      fromEntryNav = Number(settlement?.fromNav) > 0 ? Number(settlement.fromNav) : movedUnitsFromSrc > 0 ? effFromAmt / movedUnitsFromSrc : null;
    } else if (isConfirmed && Number(settlement?.fromNav) > 0) {
      fromEntryNav = Number(settlement.fromNav);
      movedUnitsFromSrc = effFromAmt / (fromEntryNav as number);
    } else {
      fromEntryNav = src.navCurrent && src.navCurrent > 0 ? src.navCurrent : null;
      movedUnitsFromSrc =
        fromEntryNav && fromEntryNav > 0
          ? effFromAmt / fromEntryNav
          : totalUnits > 0
            ? totalUnits * (effFromAmt / Math.max(EPS, src.currentValueEur))
            : 0;
    }

    const moveRatio = src.currentValueEur > 0 ? Math.min(1, effFromAmt / src.currentValueEur) : 0;
    const fifo = consumeLotsFifo(src.lots, movedUnitsFromSrc || 0, totalUnits, src.investedEur, toDate, {
      fromBroker: src.broker,
      toBroker: proposal.toBroker || src.broker,
      fromIsin: src.isin,
      fromFundId: src.id,
      purchaseDate: src.purchaseDate,
      feesEur,
    });

    if (!Array.isArray(src.lots) || !src.lots.length) {
      carriedCost = round2(src.investedEur * moveRatio);
      lotHistoryIncomplete = true;
      if (fifo.movedLots.length === 1) {
        fifo.movedLots[0].costEur = carriedCost;
        fifo.movedLots[0].investedEur = carriedCost;
        if (fifo.movedLots[0].units > EPS) {
          fifo.movedLots[0].buyNav = carriedCost / fifo.movedLots[0].units;
        }
      }
    } else {
      carriedCost = fifo.carriedCostEur;
      lotHistoryIncomplete = fifo.incomplete;
      src.lots = fifo.remainingLots;
    }

    transferredLots = fifo.movedLots;
    const prevValue = src.currentValueEur;
    src.currentValueEur = round2(Math.max(0, prevValue - effFromAmt));
    src.investedEur = Array.isArray(src.lots) && src.lots.length ? fifo.remainingCostEur : round2(Math.max(0, src.investedEur - carriedCost));
    if (totalUnits > 0 && movedUnitsFromSrc != null) {
      src.units = Math.max(0, round6(totalUnits - movedUnitsFromSrc));
    } else if (src.units && src.units > 0) {
      src.units = round6(src.units * (1 - moveRatio));
    }
    if (isFull && ((totalUnits > 0 && (src.units ?? 0) <= 1e-4) || src.currentValueEur <= 0.01)) {
      src.currentValueEur = 0;
      src.investedEur = 0;
      src.units = 0;
      src.lots = [];
      if (!state.modeConfig.targetWeights && !proposal.candidate) state.funds = state.funds.filter((f) => f !== src);
    }
  }

  let dst = state.funds.find((f) => f.id === proposal.toFundId);
  let toUnits: number | null = null;
  let toEntryNav: number | null = null;

  if (isConfirmed && Number(settlement?.toUnits) > 0) {
    toUnits = Number(settlement.toUnits);
    toEntryNav = Number(settlement?.toNav) > 0 ? Number(settlement.toNav) : toAmountEur / toUnits;
  } else if (isConfirmed && Number(settlement?.toNav) > 0) {
    toEntryNav = Number(settlement.toNav);
    toUnits = toAmountEur / toEntryNav;
  }

  if (dst) {
    dst.currentValueEur = round2(dst.currentValueEur + toAmountEur);
    dst.investedEur = round2(dst.investedEur + carriedCost);
    if (toUnits == null) {
      const refNav = dst.navCurrent && dst.navCurrent > 0 ? dst.navCurrent : proposal.nav > 0 ? proposal.nav : null;
      if (refNav && (dst.purchaseCurrency ?? 'EUR') === 'EUR') {
        toEntryNav = refNav;
        toUnits = toAmountEur / refNav;
      } else {
        dst.valuationSource = 'manual';
      }
    }
    if (toUnits != null) dst.units = round6((dst.units ?? 0) + toUnits);
    if (isCash) {
      const newLot = normalizeLot(
        {
          lotId: `lot_${now}_${Math.random().toString(36).slice(2, 6)}`,
          date: toDate,
          fiscalDate: toDate,
          entryDate: toDate,
          units: toUnits ?? toAmountEur / Math.max(1, dst.navCurrent || 1),
          buyNav: toEntryNav ?? dst.navCurrent ?? null,
          costEur: carriedCost,
          feesEur,
          broker: dst.broker,
          incompleteHistory: toUnits == null,
        },
        dst.broker,
      );
      dst.lots = [...(Array.isArray(dst.lots) ? dst.lots : []), newLot];
      if (toUnits == null) lotHistoryIncomplete = true;
    } else if (Array.isArray(dst.lots) || dst.lots === undefined) {
      if (toUnits != null && transferredLots.length) {
        const sumMovedUnits = transferredLots.reduce((s, l) => s + l.units, 0) || 1;
        let accUnits = 0;
        transferredLots = transferredLots.map((l, i) => {
          const isLast = i === transferredLots.length - 1;
          const u = isLast ? round6(Math.max(0, toUnits! - accUnits)) : round6(toUnits! * (l.units / sumMovedUnits));
          accUnits += u;
          return { ...l, units: u, buyNav: u > EPS ? l.costEur / u : l.buyNav };
        });
      }
      if (!Array.isArray(dst.lots) && dst.currentValueEur - toAmountEur > 0) lotHistoryIncomplete = true;
      dst.lots = [...(Array.isArray(dst.lots) ? dst.lots : []), ...transferredLots];
    }
    if (isConfirmed && toEntryNav && toEntryNav > 0 && (!dst.navDate || toDate >= dst.navDate)) {
      dst.navCurrent = toEntryNav;
      dst.navDate = toDate;
    }
  } else {
    const cand = candidateCatalog.find((c) => c.isin === proposal.toIsin);
    const navRef = toEntryNav || (proposal.nav > 0 ? proposal.nav : null);
    if ((proposal.weekly || proposal.candidate) && cand && navRef && navRef > 0) {
      const unitsInit = toUnits ?? toAmountEur / navRef;
      toEntryNav = navRef;
      toUnits = unitsInit;
      const sumMoved = Math.max(EPS, transferredLots.reduce((s, x) => s + x.units, 0));
      const lotsInit = isCash
        ? [
            normalizeLot(
              { lotId: `lot_${now}_1`, date: toDate, fiscalDate: toDate, entryDate: toDate, units: unitsInit, buyNav: navRef, costEur: carriedCost, feesEur, broker: proposal.toBroker || srcBroker },
              proposal.toBroker || srcBroker,
            ),
          ]
        : transferredLots.map((l) => ({ ...l, units: round6(unitsInit * (l.units / sumMoved)) }));
      dst = {
        id: proposal.toFundId,
        isin: cand.isin,
        name: proposal.toFundName,
        shortName: cand.shortName,
        riskTier: cand.riskTier,
        region: cand.region,
        gestora: cand.gestora,
        benchmarkName: cand.benchmarkName,
        broker: proposal.toBroker || srcBroker,
        purchaseCurrency: 'EUR',
        investedEur: carriedCost,
        currentValueEur: toAmountEur,
        cagr3yPct: proposal.toCagr3yPct ?? 0,
        cagrPending: proposal.toCagr3yPct == null,
        marketMetricsPending: true,
        terPct: proposal.terPct ?? null,
        navCurrent: navRef,
        navDate: proposal.asOf || toDate,
        units: round6(unitsInit),
        purchasePrice: navRef,
        purchaseDate: lotsInit[0]?.fiscalDate || toDate,
        lots: lotsInit,
        volatilityPct: 0,
        sharpe3y: 0,
        maxDrawdownPct: 0,
      };
      state.funds.push(dst);
    } else {
      throw new Error('El destino ya no figura en el catálogo.');
    }
  }

  state.rotationDates ||= {};
  for (const isin of [proposal.fromIsin, proposal.toIsin]) {
    if (isin && isin !== 'CASH-EUR') state.rotationDates[isin] = now;
  }

  const opId = replaceOpId || `op_${now}_${Math.random().toString(36).slice(2, 7)}`;
  const cfEntry = {
    id: opId,
    opId,
    dateExecuted: toDate,
    fromEffectiveDate: fromDate,
    toEffectiveDate: toDate,
    mode: isConfirmed ? 'CONFIRMED_SETTLEMENT' : 'ESTIMATE',
    fromFundId: proposal.fromFundId,
    fromFundName: proposal.fromFundName,
    fromIsin: proposal.fromIsin,
    toFundId: proposal.toFundId,
    toFundName: proposal.toFundName,
    toIsin: proposal.toIsin,
    amountTransferredEur: toAmountEur,
    fromAmountEur,
    carriedCostEur: carriedCost,
    feesEur,
    movedUnitsFromSrc: movedUnitsFromSrc != null ? round6(movedUnitsFromSrc) : null,
    toUnits: toUnits != null ? round6(toUnits) : null,
    fromEntryNav,
    toEntryNav: toEntryNav || (dst?.navCurrent && dst.navCurrent > 0 ? dst.navCurrent : null),
    actualValueNowEur: toAmountEur,
    counterfactualOldFundValueEur: fromAmountEur,
    netAlphaGeneratedEur: round2(toAmountEur - fromAmountEur),
    lotHistoryIncomplete,
    homogeneousNotice,
    verdict: isConfirmed
      ? `Liquidación real confirmada (${toDate})${feesEur ? ` · Gastos ${feesEur.toFixed(2)} €` : ''}${lotHistoryIncomplete ? ' · Historial de lotes incompleto' : ''}`
      : isCash
        ? 'Estimación local · Aportación de líquido (pendiente de confirmar liquidación)'
        : 'Estimación local · Traspaso por último VL (pendiente de confirmar liquidación)',
  };

  const nextCfs = [cfEntry, ...counterfactuals.filter((c) => c.id !== opId && c.opId !== opId)].slice(0, 40);
  state.operationsLedger = [
    ...(state.operationsLedger || []).filter((o) => o.opId !== opId),
    {
      opId,
      status: 'ACTIVE',
      mode: isConfirmed ? 'CONFIRMED_SETTLEMENT' : 'ESTIMATE',
      createdAt: new Date(now).toISOString(),
      proposal: structuredClone(proposal),
      fromDate,
      toDate,
      fromAmountEur,
      toAmountEur,
      carriedCostEur: carriedCost,
      feesEur,
      movedUnitsFromSrc: cfEntry.movedUnitsFromSrc,
      toUnits: cfEntry.toUnits,
      lotHistoryIncomplete,
      homogeneousNotice,
      beforeSlice,
    },
  ].slice(-50);

  if (reqId) {
    state.processedRequests = [...(state.processedRequests || []), { key: reqId, opId, at: now }].slice(-50);
  }
  state.revision = (Number(state.revision) || 0) + 1;

  return { state, counterfactuals: nextCfs, opId, idempotentReplay: false };
}

// ----------------------------------------------------------------------------
// 3. REVISIÓN SEMANAL (WEEKLY REVIEW)
// ----------------------------------------------------------------------------
const benchRefs: Record<string, string> = {
  IE00BYX5N771: 'MSCI Japan NR EUR',
  IE0031786696: 'MSCI Emerging Markets NR EUR',
  IE0032126645: 'S&P 500 Net TR EUR',
  IE00BYX5MX67: 'S&P 500 Net TR EUR',
};
const getBenchmark = (f: any) => benchRefs[f.isin] || f.benchmarkName || CANDIDATE_FUNDS.find((c) => c.isin === f.isin)?.benchmarkName;
const tierLimit = (cfg: ModeConfig, tier: string) => (tier === 'ALTO' ? cfg.targetAltoCount : tier === 'MEDIO' ? cfg.targetMedioCount : Infinity);
const heldPositions = (state: PortfolioState) => state.funds.filter((f) => f.currentValueEur > 0 || f.valuationPending);

export function portfolioKey(state: PortfolioState): string {
  const { targetAltoCount, targetMedioCount, confirmationWeeks, cooldownDays, mode, dcaMonths } = state.modeConfig;
  return JSON.stringify([
    CANDIDATE_FUNDS.map((f) => f.isin),
    heldPositions(state).map((f) => [f.id, f.isin, f.riskTier, f.broker, !!f.valuationPending, f.benchmarkName]).sort(),
    targetAltoCount,
    targetMedioCount,
    confirmationWeeks,
    cooldownDays,
    mode,
    dcaMonths,
    state.sliders,
  ]);
}

export function compareSeries(a: any, b: any, now = Date.now()) {
  const prices = new Map<string, number>(b.rows.map((r: any) => [r.date, r.nav]));
  const common = a.rows.filter((r: any) => prices.has(r.date));
  if (common.length < 640) return null;
  const end = common.at(-1);
  if (end.ms > now + DAY_MS || now - end.ms > 8 * DAY_MS || common.some((r: any, i: number) => i && r.ms - common[i - 1].ms > 15 * DAY_MS)) return null;
  const points: any[] = [];
  for (let q = 12; q >= 0; q--) {
    const cutoff = end.ms - ((q * 365.25) / 4) * DAY_MS;
    const row = [...common].reverse().find((r: any) => r.ms <= cutoff);
    if (!row || cutoff - row.ms > 7 * DAY_MS) return null;
    points.push(row);
  }
  const advantage = (first: any, last: any, years: number) =>
    100 * ((prices.get(last.date)! / prices.get(first.date)!) ** (1 / years) - (last.nav / first.nav) ** (1 / years));
  const quarters = points.slice(1).map((p, i) => advantage(points[i], p, 1));
  const drawdown = (values: number[]) => {
    let peak = 0;
    let loss = 0;
    for (const v of values) {
      peak = Math.max(peak, v);
      loss = Math.max(loss, 1 - v / peak);
    }
    return 100 * loss;
  };
  return {
    train: advantage(points[0], points[8], 2),
    test: advantage(points[8], end, 1),
    trainWins: quarters.slice(0, 8).filter((v) => v > 0).length,
    testWins: quarters.slice(8).filter((v) => v > 0).length,
    srcLoss: drawdown(common.map((r: any) => r.nav)),
    dstLoss: drawdown(common.map((r: any) => prices.get(r.date)!)),
    asOf: end.date,
  };
}

function seriesMetrics(f: any) {
  const last = f.rows.at(-1);
  const first = [...f.rows].reverse().find((r: any) => r.ms <= last.ms - 3 * 365 * DAY_MS);
  if (!first || last.ms - first.ms > 3 * 365 * DAY_MS + 8 * DAY_MS) return null;
  return { cagr: round2(100 * ((last.nav / first.nav) ** ((365.25 * DAY_MS) / (last.ms - first.ms)) - 1)), date: last.date, nav: last.nav };
}

function positionBySignal(positions: FundRecord[], signal: any, side: 'from' | 'to') {
  if (side === 'from') {
    if (signal.fromFundId && signal.fromFundId !== 'LIQUIDEZ_EFECTIVO') return positions.find((f) => f.id === signal.fromFundId);
    return positions.find((f) => f.isin === signal.fromIsin && (!signal.fromBroker || f.broker === signal.fromBroker));
  }
  if (signal.toFundId && !String(signal.toFundId).startsWith('cand_')) return positions.find((f) => f.id === signal.toFundId);
  return positions.find((f) => f.isin === signal.toIsin && f.broker === (signal.toBroker || 'MyInvestor'));
}

function amountForSignal(state: PortfolioState, signal: any, now = Date.now()) {
  const cfg = state.modeConfig;
  const positions = heldPositions(state);
  const sameTier = positions.filter((f) => f.riskTier === signal.tier);
  const count = sameTier.length;
  const cap = tierLimit(cfg, signal.tier);
  const dstPos = positionBySignal(positions, signal, 'to');
  const dstHeld = Boolean(dstPos);
  const month = madridDate(new Date(now)).slice(0, 7);
  if (signal.cash) {
    if (positions.length >= cfg.targetAltoCount + cfg.targetMedioCount || cfg.mode !== 'FONDO_MAS_LIQUIDO' || dstHeld || count >= cap) return 0;
    const weights = computeTierWeightsFromSliders(state.sliders.sliderAltoPct, state.sliders.sliderMedioVsBajoPct);
    const budget = periodBudget(cfg, month);
    const total = positions.reduce((v, f) => v + f.currentValueEur, 0) + budget;
    const deficit = (total * (weights as any)[signal.tier]) / 100 - sameTier.reduce((v, f) => v + f.currentValueEur, 0);
    const cash = Math.min(budget, deficit);
    return cash > 0 ? round2(cash) : 0;
  }
  const src = positionBySignal(positions, signal, 'from');
  if (
    !src ||
    src.riskTier !== signal.tier ||
    src.valuationPending ||
    count > cap ||
    (!dstHeld && signal.partial && (count >= cap || positions.length >= cfg.targetAltoCount + cfg.targetMedioCount))
  ) {
    return 0;
  }
  return round2(src.currentValueEur * (signal.partial ? 0.5 : 1));
}

function isCooling(state: PortfolioState, s: any, now: number) {
  return [s.fromIsin, s.toIsin].some((id) => now - (state.rotationDates?.[id] || 0) < state.modeConfig.cooldownDays * DAY_MS);
}

function isTransferCandidateAllowed(fund: any, product: any) {
  if (isEtfProduct(fund, product?.m)) return false;
  if (fund.broker !== 'MyInvestor' || !getBrokerMeta(fund.broker).spanishTaxExempt) return false;
  if ((fund.purchaseCurrency ?? 'EUR') !== 'EUR') return false;
  if (fund.traspasable_es === false || product?.m?.traspasable_es === false || product?.m?.disponible === false) return false;
  if (product && product.m?.tipo_producto && product.m.tipo_producto !== 'FONDO_INDEXADO') return false;
  if (product && product.s?.politica_dividendos && product.s.politica_dividendos !== 'ACUMULACION') return false;
  if (product && product.s?.divisa_cotizacion && product.s.divisa_cotizacion !== 'EUR') return false;
  return true;
}

export async function makeReview(
  state: PortfolioState,
  previous: any,
  now = Date.now(),
  fetchData: (isin: string) => Promise<any>,
  catalog: Map<string, any> | null = null,
) {
  const positions = heldPositions(state);
  const key = portfolioKey(state);
  const universe = [...new Map([...CANDIDATE_FUNDS, ...positions].map((f) => [f.isin, f])).values()];
  const observations = new Map<string, any>();
  const missing: string[] = [];

  let idx = 0;
  const workers = Array.from({ length: Math.min(6, universe.length) }, async () => {
    while (idx < universe.length) {
      const f = universe[idx++];
      try {
        const data = await fetchData(f.isin);
        if (data.isin && data.isin !== f.isin) throw new Error('ISIN devuelto distinto (' + data.isin + ')');
        if (data.navCurrency && data.navCurrency !== 'EUR') throw new Error('Divisa distinta de EUR (' + data.navCurrency + ')');
        if (data.income && data.income !== 'Accumulation') throw new Error('Clase no de acumulación (' + data.income + ')');
        if (Array.isArray(data.rows) && data.rows.some((r: any) => r.ms > now + DAY_MS)) throw new Error('Serie con fechas futuras rechazada');
        const m = seriesMetrics(data);
        if (!m) throw new Error('Cobertura insuficiente');
        observations.set(f.isin, { ...data, ...m });
      } catch (e: any) {
        missing.push(f.shortName + ' · ' + e.message);
      }
    }
  });
  await Promise.all(workers);

  const signals: any[] = [];
  const comparisons: any[] = [];
  if (!positions.some((f) => f.valuationPending)) {
    for (const dst of universe) {
      const b = observations.get(dst.isin);
      if (!b) continue;
      const bond = /bond|money market/i.test(b.category);
      if ((dst.riskTier === 'ALTO' && bond) || (dst.riskTier === 'BAJO' && !bond && !/allocation/i.test(b.category))) continue;
      const dstProd = catalog?.get(dst.isin) || null;
      if (dstProd && (dstProd.m?.disponible === false || dstProd.m?.traspasable_es === false || dstProd.m?.tipo_producto !== 'FONDO_INDEXADO')) continue;
      const existingDst = positions.find((f) => f.isin === dst.isin && f.broker === 'MyInvestor');
      const base = {
        toIsin: dst.isin,
        toFundName: b.name || dst.shortName,
        toFundId: existingDst?.id || 'cand_' + dst.isin,
        toBroker: 'MyInvestor',
        tier: dst.riskTier,
        toCagr3yPct: b.cagr,
        terPct: b.terPct,
        nav: b.nav,
        asOf: b.date,
      };
      const external = !existingDst;
      const cash = { ...base, cash: true, fromIsin: 'CASH-EUR', fromFundId: 'LIQUIDEZ_EFECTIVO', fromBroker: 'MyInvestor', rank: 0, reason: '' };
      if (external && amountForSignal(state, cash, now) > 0 && !positions.some((f) => getBenchmark(f) && getBenchmark(f) === getBenchmark(dst))) {
        cash.reason = `Plaza libre y déficit en riesgo ${dst.riskTier}. Categoría: ${b.category}. ${b.bondStyle ? b.bondStyle + '. ' : ''}Gastos anuales: ${pct(b.terPct).toLocaleString('es-ES')} %. Verifica disponibilidad y mínimo en tu comercializadora.`;
        signals.push(cash);
      }
      for (const src of positions) {
        if (src.id === existingDst?.id || src.isin === dst.isin || src.riskTier !== dst.riskTier || !getBenchmark(src) || getBenchmark(src) !== getBenchmark(dst)) continue;
        const srcProd = catalog?.get(src.isin) || null;
        if (!isTransferCandidateAllowed(src, srcProd)) continue;
        if (
          catalog &&
          (!evaluateTransferEligibility({ fund: src, product: srcProd, now, modeConfig: state.modeConfig }).allowedSource ||
            !evaluateTransferEligibility({ fund: { ...dst, broker: 'MyInvestor', purchaseCurrency: 'EUR' }, product: dstProd, isDestination: true, now, modeConfig: state.modeConfig }).allowedDestination)
        ) {
          continue;
        }
        const a = observations.get(src.isin);
        if (!a || a.category !== b.category) continue;
        if (bond && (!a.bondStyle || a.bondStyle !== b.bondStyle)) continue;
        if (isHedgedText(a.name) !== isHedgedText(b.name) || isHedgedText(src.name) !== isHedgedText(dst.name)) continue;
        const stats = compareSeries(a, b, now);
        if (!stats) continue;
        const partial =
          !external ||
          (positions.length < state.modeConfig.targetAltoCount + state.modeConfig.targetMedioCount &&
            positions.filter((f) => f.riskTier === src.riskTier).length < tierLimit(state.modeConfig, src.riskTier));
        const signal = { ...base, fromFundId: src.id, fromBroker: src.broker, fromIsin: src.isin, partial, asOf: stats.asOf };
        const amount = amountForSignal(state, signal, now);
        if (!amount) continue;
        const friction = estimateOutOfMarketDragEur(amount, src.gestora, dst.gestora, b.cagr, false);
        const tax = getBrokerMeta(src.broker).spanishTaxExempt ? 0 : estimateFifoSaleTax(src, amount, state.modeConfig?.priorBaseEur || 0).taxEur;
        const advantage = Math.min(stats.train, stats.test) - (100 * (friction + tax)) / amount;
        const filterChecks = [
          { filter: 'ventaja_2a_y_1a_neta', passed: advantage >= 0.25, value: `${pct(advantage).toLocaleString('es-ES')} pp/año (mín. 0,25)` },
          { filter: 'trimestres_iniciales_8', passed: stats.trainWins >= 6, value: `${stats.trainWins}/8 (mín. 6)` },
          { filter: 'trimestres_recientes_4', passed: stats.testWins >= 3, value: `${stats.testWins}/4 (mín. 3)` },
          { filter: 'caida_maxima', passed: stats.dstLoss <= stats.srcLoss + 1, value: `${pct(stats.dstLoss)}% vs ${pct(stats.srcLoss)}% (máx +1 pp)` },
          { filter: 'gastos_corrientes', passed: b.terPct <= a.terPct, value: `${pct(b.terPct)}% vs ${pct(a.terPct)}%` },
        ];
        const passes = filterChecks.every((c) => c.passed);
        const details = `${getBenchmark(src)}. ${b.bondStyle ? b.bondStyle + '. ' : ''}Ventaja anual en los primeros 2 años: ${pct(stats.train).toLocaleString('es-ES')} pp; en el año reservado: ${pct(stats.test).toLocaleString('es-ES')} pp. Trimestres favorables: ${stats.trainWins}/8 y ${stats.testWins}/4. Caída máxima: ${pct(stats.srcLoss).toLocaleString('es-ES')} % en origen y ${pct(stats.dstLoss).toLocaleString('es-ES')} % en destino. Gastos anuales: ${pct(a.terPct).toLocaleString('es-ES')} % y ${pct(b.terPct).toLocaleString('es-ES')} %. Coste estimado del cambio: ${pct(friction + tax).toLocaleString('es-ES')} EUR.`;
        const failedReason = filterChecks.filter((c) => !c.passed).map((c) => c.value).join(' · ');
        comparisons.push({ fromFundId: src.id, fromBroker: src.broker, fromIsin: src.isin, from: src.shortName, fromName: src.shortName, to: base.toFundName, toName: base.toFundName, toIsin: base.toIsin, train: round2(stats.train), test: round2(stats.test), trainWins: stats.trainWins, testWins: stats.testWins, details, filterChecks, passes, passed: passes, reason: passes ? 'Superado' : failedReason });
        if (passes) signals.push({ ...signal, reviewValue: src.currentValueEur, reviewCost: src.investedEur, rank: advantage, reason: details, friction, tax, fromCagr3yPct: a.cagr });
      }
    }
  }
  const eligible = signals.filter((s) => !isCooling(state, s, now));
  eligible.sort(
    (a, b) =>
      Number(!!b.cash) - Number(!!a.cash) ||
      (a.cash && b.cash ? amountForSignal(state, b, now) - amountForSignal(state, a, now) || a.terPct - b.terPct : b.rank - a.rank) ||
      a.toIsin.localeCompare(b.toIsin) ||
      String(a.fromFundId).localeCompare(String(b.fromFundId)),
  );
  const signal = eligible[0];
  if (signal) signal.observedAmountEur = amountForSignal(state, signal, now);
  const id = signal && [signal.fromFundId || signal.fromIsin, signal.toFundId || signal.toIsin, signal.partial ? 'partial' : 'full'].join('/');
  const todayIso = madridDate(new Date(now));
  const consecutive =
    id &&
    previous?.id === id &&
    previous.key === key &&
    now - previous.at >= WEEK_MS &&
    now - previous.at < WEEK_MS + 2 * DAY_MS &&
    signal.asOf > previous.signal.asOf &&
    signal.asOf <= todayIso;
  const histories = Object.fromEntries(
    [...observations].map(([isin, f]) => [isin, f.rows.filter((r: any) => Number(r.date.slice(8)) >= 21).map(({ date, nav }: any) => ({ date, nav }))]),
  );
  return {
    histories,
    at: now,
    key,
    id,
    signal,
    streak: id ? (consecutive ? previous.streak + 1 : 1) : 0,
    coverage: observations.size,
    total: universe.length,
    uncompared: positions.filter((f) => !comparisons.some((c) => c.fromFundId === f.id)).map((f) => `${f.shortName} (${f.isin} · ${f.broker})`),
    missing: missing.sort(),
    comparisons,
    blocked: signals.length - eligible.length,
    valuationPending: positions.some((f) => f.valuationPending),
  };
}

export function reviewProposal(state: PortfolioState, now = Date.now(), catalog: Map<string, any> | null = null) {
  const r = state.weeklyReview;
  const s = r?.signal;
  if (!s || r.key !== portfolioKey(state) || now - r.at >= WEEK_MS || r.streak < state.modeConfig.confirmationWeeks || isCooling(state, s, now)) return null;
  const amount = amountForSignal(state, s, now);
  if (!amount) return null;
  const src = s.cash ? null : positionBySignal(state.funds, s, 'from');
  if (!s.cash && !src) return null;
  const dst = positionBySignal(state.funds, s, 'to');
  if (catalog) {
    const dstProd = catalog.get(s.toIsin) || null;
    if (!s.cash) {
      if (!evaluateTransferEligibility({ fund: src, product: catalog.get(src!.isin) || null, now, modeConfig: state.modeConfig }).allowedSource) return null;
    }
    if (
      !evaluateTransferEligibility({
        fund: dst || { isin: s.toIsin, name: s.toFundName, broker: s.toBroker || 'MyInvestor', purchaseCurrency: 'EUR' },
        product: dstProd,
        isDestination: true,
        now,
        modeConfig: state.modeConfig,
      }).allowedDestination
    ) {
      return null;
    }
  } else if (src && !isTransferCandidateAllowed(src, null)) {
    return null;
  }
  if (src && s.reviewValue > 0) {
    const currentCostRatio = src.investedEur / src.currentValueEur;
    if (!getBrokerMeta(src.broker).spanishTaxExempt && Math.abs(currentCostRatio - s.reviewCost / s.reviewValue) > 0.001) return null;
  }
  const type = s.cash ? 'APORTACION_LIQUIDO' : s.partial ? 'TRASPASO_PARCIAL' : 'TRASPASO_TOTAL';
  return {
    id: 'weekly-' + r.at + '-' + r.id,
    weekly: true,
    operationType: type,
    urgency: 'REVISADA',
    fromFundId: src?.id || 'LIQUIDEZ_EFECTIVO',
    fromFundName: src?.shortName || 'Líquido disponible',
    fromIsin: s.fromIsin,
    fromBroker: src?.broker || s.fromBroker || 'MyInvestor',
    toBroker: dst?.broker || s.toBroker || 'MyInvestor',
    toIsin: s.toIsin,
    toFundName: s.toFundName,
    toFundId: dst?.id || s.toFundId || 'cand_' + s.toIsin,
    amountEur: amount,
    sourcePct: pct((100 * amount) / (src?.currentValueEur || state.modeConfig.liquidCapitalEur)),
    toCagr3yPct: s.toCagr3yPct,
    terPct: s.terPct,
    nav: s.nav,
    asOf: s.asOf,
    reason: `${r.streak} revisiones semanales consecutivas. ${s.reason}`,
  };
}

// ----------------------------------------------------------------------------
// 4. EVALUACIÓN POST-TRASPASO Y ESTUDIO COMPARATIVO FUERA DE MUESTRA (STUDY)
// ----------------------------------------------------------------------------
function buildPriceMap(rows: PriceRow[] = []): Map<string, number> {
  const map = new Map<string, number>();
  for (const r of rows) {
    const val = Number(r?.nav ?? r?.close);
    if (isValidIsoDate(r?.date) && finite(val) && val > 0) map.set(r.date, val);
  }
  return map;
}

function findHorizonPoint(commonDates: string[], startDate: string, targetDays: number, nowStr: string) {
  const startMs = Date.parse(`${startDate}T00:00:00Z`);
  const targetMs = startMs + targetDays * DAY_MS;
  const nowMs = Date.parse(`${nowStr}T00:00:00Z`);
  if (nowMs < targetMs) return { status: 'PENDIENTE', reason: `Plazo de ${Math.round(targetDays / 30)} meses aún no cumplido` };
  let best: string | null = null;
  let bestDist = Infinity;
  for (const d of commonDates) {
    if (d > nowStr || d < startDate) continue;
    const ms = Date.parse(`${d}T00:00:00Z`);
    const dist = Math.abs(ms - targetMs);
    if (dist <= 7 * DAY_MS && dist < bestDist) {
      bestDist = dist;
      best = d;
    }
  }
  if (!best) return { status: 'PENDIENTE', reason: 'Sin cierre común verificado para ese horizonte' };
  return { status: 'COMPLETA', date: best };
}

export function evaluateCounterfactualHorizons(
  counterfactuals: any[] = [],
  funds: FundRecord[] = [],
  histories: Record<string, PriceRow[]> = {},
  catalog: Map<string, any> = new Map(),
  now = Date.now(),
) {
  const nowStr = new Date(now).toISOString().slice(0, 10);
  const seriesFor = (isin: string) => {
    const f = funds.find((x) => x.isin === isin && Array.isArray(x.nav_history_daily));
    const cat = catalog.get(isin)?.entity?.nav_history_daily;
    return buildPriceMap(f?.nav_history_daily || cat || histories?.[isin] || []);
  };

  return counterfactuals
    .filter((c) => c.fromIsin && c.fromIsin !== 'CASH-EUR' && c.toIsin)
    .map((c) => {
      const startDate = isValidIsoDate(c.toEffectiveDate) ? c.toEffectiveDate : c.dateExecuted;
      const fromAmt = Number(c.fromAmountEur ?? c.amountTransferredEur ?? 0);
      const toAmt = Number(c.toAmountEur ?? c.amountTransferredEur ?? fromAmt);
      const feesEur = Number(c.feesEur ?? Math.max(0, round2(fromAmt - toAmt)));
      const fromProd = catalog.get(c.fromIsin);
      const toProd = catalog.get(c.toIsin);
      const curMismatch = (fromProd?.s?.divisa_cotizacion && fromProd.s.divisa_cotizacion !== 'EUR') || (toProd?.s?.divisa_cotizacion && toProd.s.divisa_cotizacion !== 'EUR');
      const divMismatch =
        (fromProd?.s?.politica_dividendos && fromProd.s.politica_dividendos !== 'ACUMULACION') ||
        (toProd?.s?.politica_dividendos && toProd.s.politica_dividendos !== 'ACUMULACION');

      if (!isValidIsoDate(startDate) || !(fromAmt > 0) || !(toAmt > 0) || curMismatch || divMismatch) {
        return {
          id: c.id,
          fromIsin: c.fromIsin,
          toIsin: c.toIsin,
          startDate: startDate || null,
          status: 'PENDIENTE',
          reason: curMismatch || divMismatch ? 'Requiere misma divisa EUR y clase de acumulación para comparación homogénea' : 'Faltan importes o fecha de liquidación',
          horizons: { m3: { status: 'PENDIENTE' }, m6: { status: 'PENDIENTE' }, m12: { status: 'PENDIENTE' } },
        };
      }

      const mapFrom = seriesFor(c.fromIsin);
      const mapTo = seriesFor(c.toIsin);
      const common = [...mapFrom.keys()].filter((d) => mapTo.has(d) && d <= nowStr).sort();
      const baseFromNav = c.fromEntryNav > 0 ? c.fromEntryNav : mapFrom.get(startDate);
      const baseToNav = c.toEntryNav > 0 ? c.toEntryNav : mapTo.get(startDate);

      if (!(baseFromNav > 0) || !(baseToNav > 0) || !common.length) {
        return {
          id: c.id,
          fromIsin: c.fromIsin,
          toIsin: c.toIsin,
          startDate,
          capitalEur: fromAmt,
          feesEur,
          status: 'PENDIENTE',
          reason: 'Faltan series reales con cierre común para medir horizontes 3/6/12 meses',
          horizons: { m3: { status: 'PENDIENTE' }, m6: { status: 'PENDIENTE' }, m12: { status: 'PENDIENTE' } },
        };
      }

      const evalHorizon = (days: number) => {
        const pt = findHorizonPoint(common, startDate, days, nowStr);
        if (pt.status !== 'COMPLETA' || !('date' in pt) || !pt.date) return pt;
        const pFrom = mapFrom.get(pt.date);
        const pTo = mapTo.get(pt.date);
        if (!(pFrom && pFrom > 0) || !(pTo && pTo > 0)) return { status: 'PENDIENTE', reason: 'Sin precio en cierre común' };
        const oldVal = round2(fromAmt * (pFrom / baseFromNav));
        const newValGross = round2(toAmt * (pTo / baseToNav));
        const implicitFee = Math.max(0, round2(fromAmt - toAmt));
        const extraFees = Math.max(0, round2(feesEur - implicitFee));
        const newValNet = round2(newValGross - extraFees);
        return {
          status: 'COMPLETA',
          date: pt.date,
          old_value_eur: oldVal,
          new_value_eur: newValNet,
          fees_eur: feesEur,
          net_diff_eur: round2(newValNet - oldVal),
        };
      };

      const horizons = { m3: evalHorizon(91), m6: evalHorizon(182), m12: evalHorizon(365) };
      const completedCount = Object.values(horizons).filter((h) => h.status === 'COMPLETA').length;
      return {
        id: c.id,
        fromIsin: c.fromIsin,
        toIsin: c.toIsin,
        startDate,
        capitalEur: fromAmt,
        feesEur,
        status: completedCount === 3 ? 'COMPLETA' : completedCount > 0 ? 'PARCIAL' : 'PENDIENTE',
        horizons,
      };
    });
}

function simulateWindow({
  seriesMaps,
  weights,
  monthlyCashEur,
  startIdx,
  endIdx,
  mode,
  costBps = 12,
}: {
  seriesMaps: number[][];
  weights: number[];
  monthlyCashEur: number;
  startIdx: number;
  endIdx: number;
  mode: string;
  costBps?: number;
}) {
  const startCap = 10000;
  let values = weights.map((w) => startCap * w);
  let totalContributed = startCap;
  let totalCostEur = 0;
  let totalMovedEur = 0;
  let peak = startCap;
  let maxDd = 0;

  for (let t = startIdx + 1; t <= endIdx; t++) {
    values = values.map((v, i) => v * (seriesMaps[i][t] / seriesMaps[i][t - 1]));
    if (monthlyCashEur > 0 && mode !== 'buy_and_hold') {
      const totalBefore = values.reduce((a, b) => a + b, 0) + monthlyCashEur;
      const deficits = values.map((v, i) => Math.max(0, totalBefore * weights[i] - v));
      const sumDef = deficits.reduce((a, b) => a + b, 0);
      if (sumDef > 0) values = values.map((v, i) => v + (monthlyCashEur * deficits[i]) / sumDef);
      else values = values.map((v, i) => v + monthlyCashEur * weights[i]);
      totalContributed += monthlyCashEur;
    }
    if (mode === 'band_rebalance') {
      const total = values.reduce((a, b) => a + b, 0);
      const needs = total > 0 && values.some((v, i) => evaluateSwedroe525Band((100 * v) / total, 100 * weights[i]).triggered);
      if (needs) {
        let moved = 0;
        values = values.map((v, i) => {
          const tgt = total * weights[i];
          if (v > tgt) moved += v - tgt;
          return tgt;
        });
        const cost = moved * (costBps / 10000);
        totalMovedEur += moved;
        totalCostEur += cost;
        const newTotal = Math.max(0, total - cost);
        values = values.map((v) => (total > 0 ? v * (newTotal / total) : 0));
      }
    }
    const curTotal = values.reduce((a, b) => a + b, 0);
    peak = Math.max(peak, curTotal);
    if (peak > 0) maxDd = Math.min(maxDd, (curTotal - peak) / peak);
  }

  const endTotal = values.reduce((a, b) => a + b, 0);
  const netGainEur = endTotal - totalContributed;
  return {
    mode,
    ending_value_eur: round2(endTotal),
    contributed_eur: round2(totalContributed),
    net_return_pct: totalContributed > 0 ? round2((100 * netGainEur) / totalContributed) : 0,
    max_drawdown_pct: round2(maxDd * 100),
    estimated_cost_eur: round2(totalCostEur),
    turnover_pct: totalContributed > 0 ? round2((100 * totalMovedEur) / totalContributed) : 0,
  };
}

export function runStrategyComparisonStudy(
  state: PortfolioState,
  analyzed: any[],
  catalog: Map<string, any> = new Map(),
  histories: Record<string, PriceRow[]> = {},
  now = Date.now(),
) {
  const held = analyzed.filter((a) => a.position.currentValueEur > 0);
  if (!held.length) return { sufficient: false, coverage_pct: 0, reason: 'Muestra insuficiente: cartera vacía.' };
  const totalVal = held.reduce((s, a) => s + a.position.currentValueEur, 0) || 1;
  const nowStr = new Date(now).toISOString().slice(0, 10);

  const seriesWithData = held.map((a) => {
    const f = a.position;
    const raw = f.nav_history_daily || catalog.get(f.isin)?.entity?.nav_history_daily || histories?.[f.isin] || [];
    return { a, map: buildPriceMap(raw) };
  });

  const coveredVal = seriesWithData.filter((x) => x.map.size >= 24).reduce((s, x) => s + x.a.position.currentValueEur, 0);
  const coveragePct = round2((100 * coveredVal) / totalVal);
  if (seriesWithData.some((x) => x.map.size < 24)) {
    return {
      sufficient: false,
      coverage_pct: coveragePct,
      reason: 'Muestra insuficiente: se requieren al menos 24 cierres mensuales comunes reales en todas las posiciones para reservar un periodo final sin solapar.',
    };
  }

  const commonDates = [...seriesWithData[0].map.keys()]
    .filter((d) => d <= nowStr && Number(d.slice(8)) >= 21 && seriesWithData.every((x) => x.map.has(d)))
    .sort();
  const byMonth = new Map<string, string>();
  for (const d of commonDates) byMonth.set(d.slice(0, 7), d);
  const monthlyDates = [...byMonth.values()].sort();

  if (monthlyDates.length < 24) {
    return {
      sufficient: false,
      coverage_pct: coveragePct,
      common_months: monthlyDates.length,
      reason: `Muestra insuficiente: solo hay ${monthlyDates.length} meses comunes continuos (mínimo 24 para separar ajuste y evaluación).`,
    };
  }

  const totalMonths = monthlyDates.length;
  const reservedMonths = Math.max(6, Math.min(12, Math.floor(totalMonths / 3)));
  const splitIdx = totalMonths - reservedMonths - 1;
  const weights = held.map((a) => (a.targetWeightPct > 0 ? a.targetWeightPct / 100 : a.position.currentValueEur / totalVal));
  const wSum = weights.reduce((s, v) => s + v, 0) || 1;
  const normWeights = weights.map((w) => w / wSum);
  const seriesArrays = seriesWithData.map((x) => monthlyDates.map((d) => x.map.get(d)!));
  const monthlyCash =
    state.modeConfig?.mode === 'FONDO_MAS_LIQUIDO'
      ? Math.max(0, Number(state.modeConfig.liquidCapitalEur || 0) / Math.max(1, Number(state.modeConfig.dcaMonths || 1)))
      : 0;

  return {
    sufficient: true,
    simulation_only: true,
    coverage_pct: coveragePct,
    total_common_months: totalMonths,
    in_sample_end_date: monthlyDates[splitIdx],
    out_of_sample_period: `${monthlyDates[splitIdx]} → ${monthlyDates.at(-1)}`,
    out_of_sample_months: reservedMonths,
    non_overlapping_windows: 1,
    strategies: {
      buy_and_hold: simulateWindow({ seriesMaps: seriesArrays, weights: normWeights, monthlyCashEur: 0, startIdx: splitIdx, endIdx: totalMonths - 1, mode: 'buy_and_hold' }),
      cash_only_rebalance: simulateWindow({ seriesMaps: seriesArrays, weights: normWeights, monthlyCashEur: monthlyCash || 200, startIdx: splitIdx, endIdx: totalMonths - 1, mode: 'cash_only_rebalance' }),
      band_rebalance: simulateWindow({ seriesMaps: seriesArrays, weights: normWeights, monthlyCashEur: monthlyCash, startIdx: splitIdx, endIdx: totalMonths - 1, mode: 'band_rebalance' }),
    },
    disclaimer: 'Simulación fuera de muestra con datos disponibles en cada cierre; no modifica tus pesos ni umbrales.',
  };
}

// ----------------------------------------------------------------------------
// 5. MOTOR NÚCLEO–SATÉLITE (MOMENTUM, CONTRARIAN, CAPEX, VETO, DIVIDENDOS)
// ----------------------------------------------------------------------------
function normalizePrices(raw: PriceRow[] = [], todayStr: string) {
  if (!Array.isArray(raw)) return [];
  const byDate = new Map<string, { date: string; close: number; adjClose: number }>();
  for (const r of raw) {
    const close = Number(r?.close ?? r?.nav);
    const adjClose = Number(r?.adjClose ?? close);
    if (!isValidIsoDate(r?.date) || r.date > todayStr || !finite(close) || !(close > 0)) continue;
    byDate.set(r.date, { date: r.date, close, adjClose: finite(adjClose) && adjClose > 0 ? adjClose : close });
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

export function computeMomentumAndTrend(rawPrices: PriceRow[] = [], cfg: any = {}, now = Date.now()) {
  const todayStr = madridDate(new Date(now));
  const rows = normalizePrices(rawPrices, todayStr);
  if (!rows.length) {
    return {
      available: false,
      sessions: 0,
      latestPrice: null as number | null,
      latestDate: null as string | null,
      priceCurrency: 'EUR',
      sma20: null as number | null,
      sma50: null as number | null,
      sma200: null as number | null,
      passesSma200: null as boolean | null,
      distSma200Pct: null as number | null,
      r3mPct: null as number | null,
      r6mPct: null as number | null,
      r12mPct: null as number | null,
      r12m1mPct: null as number | null,
      momentumPct: null as number | null,
      volAnnPct: null as number | null,
      excessMomentumPct: null as number | null,
      volAdjMomentum: null as number | null,
      reason: 'Sin serie diaria suficiente',
    };
  }

  const last = rows.at(-1)!;
  const closes = rows.map((r) => r.close);
  const trs = rows.map((r) => r.adjClose);
  const n = rows.length;
  const sma = (win: number) => (n >= win ? round4Opt(mean(closes.slice(-win))) : null);
  const sma20 = sma(20);
  const sma50 = sma(50);
  const sma200 = sma(200);
  const ret = (lookback: number, offset = 0) => {
    if (n <= lookback + offset) return null;
    const pEnd = trs[n - 1 - offset];
    const pStart = trs[n - 1 - lookback];
    return pStart > 0 ? pEnd / pStart - 1 : null;
  };
  const r3m = ret(63);
  const r6m = ret(126);
  const r12m = ret(252);
  const r12m1m = ret(252, 21);

  let momentum: number | null = null;
  if (cfg.excludeLastMonthInMomentum) momentum = r12m1m;
  else if (r3m != null && r6m != null && r12m != null) momentum = (r3m + r6m + r12m) / 3;

  const passesSma200 = sma200 != null ? last.close > sma200 : null;
  const distSma200Pct = sma200 && sma200 > 0 ? round2Opt((100 * (last.close - sma200)) / sma200) : null;
  const volSlice = trs.slice(-Math.min(127, n));
  const dRets = volSlice.length >= 21 ? volSlice.slice(1).map((v, i) => (volSlice[i] > 0 ? v / volSlice[i] - 1 : 0)) : [];
  const dMean = dRets.length ? mean(dRets) : 0;
  const volAnnPct = dRets.length >= 20 ? round2Opt(Math.sqrt(dRets.reduce((s, r) => s + (r - dMean) ** 2, 0) / (dRets.length - 1)) * Math.sqrt(252) * 100) : null;
  const hurdle = finite(cfg.hurdlePct) ? Number(cfg.hurdlePct) : 0;
  const momPct = momentum != null ? round2Opt(momentum * 100) : null;
  const excessMomentumPct = momPct != null ? round2Opt(momPct - hurdle) : null;
  const volAdjMomentum = excessMomentumPct != null && volAnnPct != null ? round2Opt((excessMomentumPct / Math.max(10, volAnnPct)) * 15) : null;

  return {
    available: n >= 200,
    sessions: n,
    latestPrice: round4Opt(last.close),
    latestDate: last.date,
    priceCurrency: 'EUR',
    sma20,
    sma50,
    sma200,
    passesSma200,
    distSma200Pct,
    r3mPct: r3m != null ? round2Opt(r3m * 100) : null,
    r6mPct: r6m != null ? round2Opt(r6m * 100) : null,
    r12mPct: r12m != null ? round2Opt(r12m * 100) : null,
    r12m1mPct: r12m1m != null ? round2Opt(r12m1m * 100) : null,
    momentumPct: momPct,
    volAnnPct,
    excessMomentumPct,
    volAdjMomentum,
    reason: n < 200 ? `Solo ${n} sesiones (mínimo 200 para SMA200)` : momentum == null ? `Faltan 253 sesiones para M_i (${n})` : null,
  };
}

export function evaluateContrarian(valuation: any = null, r3mPct: number | null = null) {
  if (!valuation || !finite(valuation.current) || !finite(valuation.histMean) || !(valuation.histStd > 0)) {
    return { status: 'PENDIENTE', zScore: null as number | null, undervalued: false, overvaluedTrim: false, antiTrapPassed: null as boolean | null, reason: 'Sin múltiplos históricos (CAPE / PE / PB / DY)' };
  }
  const higherIsCheaper = valuation.metric === 'DY';
  const rawZ = higherIsCheaper ? (valuation.histMean - valuation.current) / valuation.histStd : (valuation.current - valuation.histMean) / valuation.histStd;
  const zScore = round2Opt(rawZ)!;
  const r3m = r3mPct ?? valuation.r3mPct ?? null;
  const epsRev = valuation.epsRevisionsPct ?? null;
  const momentumNotFalling = r3m != null ? r3m > -2 : null;
  const epsNotNeg = epsRev != null ? epsRev >= 0 : null;
  const antiTrapPassed = momentumNotFalling === false || epsNotNeg === false ? false : momentumNotFalling === true || epsNotNeg === true ? true : null;

  return {
    status: 'DISPONIBLE',
    metric: valuation.metric || 'CAPE',
    current: round2Opt(valuation.current),
    histMean: round2Opt(valuation.histMean),
    zScore,
    undervalued: zScore < -1.0 && antiTrapPassed !== false,
    overvaluedTrim: zScore >= 0,
    antiTrapPassed,
    reason: zScore < -1.0 ? (antiTrapPassed === false ? `Barato (Z=${zScore}) pero trampa de valor activa` : `Infravalorado estadísticamente (Z=${zScore})`) : zScore >= 0 ? `Z=${zScore} (>= 0: reversión completada)` : `Z=${zScore} (neutro)`,
  };
}

export function evaluateCapexAndFlows(signals: any = {}) {
  const capexYoYPct = finite(signals.capexYoYPct) ? round2Opt(signals.capexYoYPct) : null;
  let netFlowWeeksPositive = finite(signals.netFlowWeeksPositive) ? signals.netFlowWeeksPositive : null;
  let latestNetFlowEur = finite(signals.latestNetFlowEur) ? round2Opt(signals.latestNetFlowEur) : null;

  if (Array.isArray(signals.sharesHistory) && signals.sharesHistory.length >= 2) {
    const flows: number[] = [];
    for (let i = 1; i < signals.sharesHistory.length; i++) {
      const prev = signals.sharesHistory[i - 1];
      const cur = signals.sharesHistory[i];
      if (finite(cur.shares) && finite(prev.shares) && finite(cur.nav) && cur.nav > 0) {
        flows.push((cur.shares - prev.shares) * cur.nav);
      }
    }
    if (flows.length) {
      latestNetFlowEur = round2Opt(flows.at(-1)!);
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
    reason: [capexYoYPct != null ? `Capex YoY: ${capexYoYPct >= 0 ? '+' : ''}${capexYoYPct}%` : null, netFlowWeeksPositive != null ? `Flujos positivos: ${netFlowWeeksPositive} sem.` : null]
      .filter(Boolean)
      .join(' · ') || 'Pendiente de datos Capex / flujos institucionales',
  };
}

export function evaluateSaturationVeto(inputs: any = {}, priceChange12mPct: number | null = null) {
  const flags: string[] = [];
  const p12 = priceChange12mPct ?? inputs.priceChange12mPct ?? null;
  const eps12 = finite(inputs.epsGrowthFwd12mPct) ? inputs.epsGrowthFwd12mPct : null;
  const launches = finite(inputs.newLaunches6_12m) ? inputs.newLaunches6_12m : null;
  const mediaZ = finite(inputs.mediaZScore) ? inputs.mediaZScore : null;

  if (launches != null && launches >= 3) flags.push(`Avalancha de lanzamientos (${launches} vehículos nuevos en 6–12m)`);
  if (p12 != null && eps12 != null && (p12 - eps12 >= 25 || (p12 > 15 && eps12 <= 0))) {
    flags.push(`Expansión pura de múltiplos (P +${round2Opt(p12)}% vs EPS ${eps12 >= 0 ? '+' : ''}${round2Opt(eps12)}%)`);
  }
  if (mediaZ != null && mediaZ > 2.0) flags.push(`Euforia mediática (+${round2Opt(mediaZ)}σ sobre media 12m)`);

  const measuredCount = [launches != null, p12 != null && eps12 != null, mediaZ != null].filter(Boolean).length;
  return {
    vetoed: flags.length >= 2,
    flagsCount: flags.length,
    flags,
    measuredCriteria: measuredCount,
    status: measuredCount === 0 ? 'PENDIENTE' : measuredCount < 3 ? 'PARCIAL' : 'COMPLETA',
  };
}

export function evaluateDividendHealth(fund: any = {}, feedData: any = {}, cfg: any = {}, now = Date.now()) {
  const rawIncome = feedData.income || fund.income || null;
  const isAccName = /\b(?:acc|acumulaci[oó]n)\b/i.test(fund.name || '');
  const isDistName = !isAccName && /\b(?:dist|dis|reparto)\b/i.test(fund.name || '');
  const isDist = rawIncome === 'Distribution' || (rawIncome !== 'Accumulation' && isDistName);
  if (!isDist && (rawIncome === 'Accumulation' || isAccName)) {
    return { policy: 'ACUMULACION', status: 'OK', alert: false, summary: 'Clase de acumulación: reinvierte dividendos internamente en el VL.' };
  }

  const todayStr = madridDate(new Date(now));
  const divs = (feedData.dividends || [])
    .filter((d: any) => isValidIsoDate(d?.date) && d.date <= todayStr && finite(d.amount) && d.amount > 0)
    .sort((a: any, b: any) => a.date.localeCompare(b.date));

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
  const calTtmDiv = round4Opt(divs.filter((d: any) => Date.parse(`${d.date}T00:00:00Z`) > ttmStart).reduce((s: number, d: any) => s + d.amount, 0)) || 0;
  const calPrevTtmDiv =
    round4Opt(
      divs
        .filter((d: any) => {
          const ms = Date.parse(`${d.date}T00:00:00Z`);
          return ms > prevStart && ms <= ttmStart;
        })
        .reduce((s: number, d: any) => s + d.amount, 0),
    ) || 0;

  const intervals: number[] = [];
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

  const useExactCycle = Boolean(!overdue && !suspended && paymentsPerYear && divs.length >= 2 * paymentsPerYear);
  const ttmDiv = useExactCycle ? round4Opt(divs.slice(-paymentsPerYear!).reduce((s: number, d: any) => s + d.amount, 0)) || 0 : calTtmDiv;
  const prevTtmDiv = useExactCycle
    ? round4Opt(divs.slice(-2 * paymentsPerYear!, -paymentsPerYear!).reduce((s: number, d: any) => s + d.amount, 0)) || 0
    : calPrevTtmDiv;

  const divChangeYoYPct = prevTtmDiv > 0 ? round2Opt((100 * (ttmDiv - prevTtmDiv)) / prevTtmDiv) : null;
  const cut = divChangeYoYPct != null && divChangeYoYPct <= -dropThr;
  const highPayout = finite(feedData.epsPayoutPct) && feedData.epsPayoutPct > 95;
  const latestPrice = feedData.prices?.at(-1)?.close ?? fund.navCurrent ?? null;
  const ttmYieldPct = latestPrice > 0 && ttmDiv > 0 ? round2Opt((100 * ttmDiv) / latestPrice) : null;

  const reasons: string[] = [];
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

function resolvePreferredVehicle(item: any, catalog: Map<string, any>, stateFunds: FundRecord[], modeConfig: any, now: number) {
  const eqIsin = item.equivalentFundIsin || (item.vehicle === 'FONDO' ? item.isin : null);
  const eqCand = eqIsin ? [...CANDIDATE_FUNDS, ...SATELLITE_UNIVERSE].find((c) => c.isin === eqIsin) : null;
  const eqProd = eqIsin ? catalog.get(eqIsin) : null;
  const heldTransferable = stateFunds.some((f) => evaluateTransferEligibility({ fund: f, product: catalog.get(f.isin), now, modeConfig }).allowedSource);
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

function buildPurchaseInterval(trend: any, contrarian: any, vehicleObj: any, cfg: any, suggestedEur: number, now = Date.now()) {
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
  const lowFloor = contrarian?.undervalued ? p * 0.96 : sma200 > 0 ? Math.max(sma200 * 1.002, lowRaw) : lowRaw;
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

export function evaluateCoreSatellite(
  state: PortfolioState,
  analyzed: any[] = [],
  catalog: Map<string, any> = new Map(),
  satelliteFeed: any = {},
  now = Date.now(),
) {
  const cfg = { ...DEFAULT_SATELLITE_CONFIG, ...(state.modeConfig?.satelliteConfig || {}) };
  const byIsin = satelliteFeed?.instruments || {};
  const totalValueEur = analyzed.reduce((s, a) => s + Math.max(0, a.position.currentValueEur || 0), 0);
  const liquidEur = state.modeConfig?.mode === 'FONDO_MAS_LIQUIDO' ? Math.max(0, Number(state.modeConfig.liquidCapitalEur || 0)) : 0;
  const totalCapital = totalValueEur + liquidEur;

  const satUniverseIsins = new Set(SATELLITE_UNIVERSE.filter((u) => u.block === 'SATELITE').map((u) => u.isin));
  const satCurrentEur = analyzed
    .filter((a) => a.position.portfolioBlock === 'SATELITE' || satUniverseIsins.has(a.position.isin))
    .reduce((s, a) => s + Math.max(0, a.position.currentValueEur || 0), 0);
  const coreCurrentEur = Math.max(0, totalValueEur - satCurrentEur);
  const satCurrentPct = totalCapital > 0 ? round2((100 * satCurrentEur) / totalCapital) : 0;
  const coreCurrentPct = totalCapital > 0 ? round2((100 * coreCurrentEur) / totalCapital) : 0;
  const satBudgetEur = round2(Math.max(0, totalCapital * (cfg.satelliteTargetPct / 100) - satCurrentEur));
  const rf = Math.max(0, Number(state.modeConfig?.riskFreePct ?? 2.85)) / 100;
  const rfHorizonPct = round2((cfg.excludeLastMonthInMomentum ? (1 + rf) ** (11 / 12) - 1 : ((1 + rf) ** 0.25 - 1 + ((1 + rf) ** 0.5 - 1) + rf) / 3) * 100);
  const refugePrices = byIsin.FR0000989626?.prices || catalog.get('FR0000989626')?.entity?.nav_history_daily || state.weeklyReview?.histories?.FR0000989626 || [];
  const refugeMom = computeMomentumAndTrend(refugePrices, cfg, now).momentumPct;
  const hurdlePct = refugeMom != null && finite(refugeMom) ? Math.max(0, refugeMom) : rfHorizonPct;
  const satCfgWithHurdle = { ...cfg, hurdlePct };

  const evaluatedUniverse = SATELLITE_UNIVERSE.filter((u) => u.block !== 'REFUGIO').map((item) => {
    const feed = byIsin[item.isin] || {};
    const prices = feed.prices || catalog.get(item.isin)?.entity?.nav_history_daily || state.weeklyReview?.histories?.[item.isin] || [];
    const trend = computeMomentumAndTrend(prices, satCfgWithHurdle, now);
    trend.priceCurrency = feed.priceCurrency || item.currency || 'EUR';
    const contrarian = evaluateContrarian(feed.valuation, trend.r3mPct);
    const capexFlows = evaluateCapexAndFlows(feed);
    const saturation = evaluateSaturationVeto(feed.saturation || {}, trend.r12mPct);
    const dividend = evaluateDividendHealth(item, { ...feed, prices }, cfg, now);

    const momentumQualified = trend.passesSma200 === true && trend.momentumPct != null && trend.momentumPct > hurdlePct;
    const contrarianQualified = contrarian.undervalued === true;
    const capexQualified = capexFlows.earlySignal && trend.passesSma200 !== false;
    const compositeRank = (trend.volAdjMomentum ?? trend.excessMomentumPct ?? -999) + (contrarianQualified ? 8 : 0) + (capexFlows.earlySignal ? 5 : 0);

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

  const themeId = (e: any) => e.item.themeKey || e.item.equivalentFundIsin || e.item.isin;
  const dedupByTheme = (list: any[]) => {
    const byTheme = new Map<string, any>();
    for (const e of list) {
      const key = themeId(e);
      const prev = byTheme.get(key);
      if (!prev || (prev.item.vehicle !== 'FONDO' && e.item.vehicle === 'FONDO')) byTheme.set(key, e);
    }
    return [...byTheme.values()];
  };

  const eligibleMomentum = dedupByTheme(
    evaluatedUniverse.filter((e) => !e.saturation.vetoed && e.momentumQualified && e.item.block === 'SATELITE').sort((a, b) => b.compositeRank - a.compositeRank),
  );
  const selectedTop = eligibleMomentum.slice(0, cfg.topK);
  const takenThemes = new Set(selectedTop.map(themeId));
  const selectedContrarian = dedupByTheme(
    evaluatedUniverse.filter((e) => !e.saturation.vetoed && e.item.block === 'SATELITE' && e.contrarianQualified && !takenThemes.has(themeId(e))),
  );
  selectedContrarian.forEach((e) => takenThemes.add(themeId(e)));
  const selectedEarly = dedupByTheme(
    evaluatedUniverse.filter((e) => !e.saturation.vetoed && e.item.block === 'SATELITE' && e.capexQualified && !takenThemes.has(themeId(e))),
  );

  const finalSelected = cfg.enabled ? [...selectedTop, ...selectedContrarian, ...selectedEarly] : [];
  const perCandidateBudgetEur = round2(
    Math.max(100, (satBudgetEur > 0 ? satBudgetEur : totalCapital * (cfg.satelliteTargetPct / 100)) / Math.max(1, finalSelected.length)),
  );

  const acquisitionCandidates = finalSelected.map((e, idx) => {
    const vehicleObj = resolvePreferredVehicle(e.item, catalog, state.funds || [], state.modeConfig || {}, now);
    const interval = buildPurchaseInterval(e.trend, e.contrarian, vehicleObj, cfg, perCandidateBudgetEur, now);
    const strategiesTriggered = [
      e.momentumQualified ? `Dual-Mom M=${e.trend.momentumPct}% > €STR ${hurdlePct}% (Vol ${e.trend.volAnnPct ?? '—'}%, >SMA200 +${e.trend.distSma200Pct}%)` : null,
      e.contrarianQualified ? `Valoración extrema (${e.contrarian.reason})` : null,
      e.capexQualified ? `Capex/Flujos (${e.capexFlows.reason})` : null,
    ].filter(Boolean);

    return {
      rank: idx + 1,
      compositeScore: round2(e.compositeRank),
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

  const topSatelliteIsins = new Set(selectedTop.flatMap((e) => [e.item.isin, e.item.equivalentFundIsin].filter(Boolean)));
  const surveillance = (state.funds || [])
    .filter((f) => (f.currentValueEur || 0) > 0)
    .map((fund) => {
      const feed = byIsin[fund.isin] || {};
      const prices = feed.prices || fund.nav_history_daily || catalog.get(fund.isin)?.entity?.nav_history_daily || state.weeklyReview?.histories?.[fund.isin] || [];
      const trend = computeMomentumAndTrend(prices, satCfgWithHurdle, now);
      trend.priceCurrency = feed.priceCurrency || fund.purchaseCurrency || 'EUR';
      const contrarian = evaluateContrarian(feed.valuation, trend.r3mPct);
      const saturation = evaluateSaturationVeto(feed.saturation || {}, trend.r12mPct);
      const dividend = evaluateDividendHealth(fund, { ...feed, prices }, cfg, now);

      const etf = isEtfProduct(fund, catalog.get(fund.isin)?.m);
      const elig = evaluateTransferEligibility({ fund, product: catalog.get(fund.isin), now, modeConfig: state.modeConfig || {} });
      const valueTriggers: string[] = [];
      const dividendTriggers: string[] = [];

      if (trend.passesSma200 === false) valueTriggers.push(`Precio (${trend.latestPrice}) bajo SMA200 (${trend.sma200}, ${trend.distSma200Pct}%)`);
      if (trend.momentumPct != null && trend.momentumPct < 0) valueTriggers.push(`Momentum compuesto negativo (${trend.momentumPct}%)`);
      const isSatHolding = fund.portfolioBlock === 'SATELITE' || satUniverseIsins.has(fund.isin);
      if (isSatHolding && topSatelliteIsins.size > 0 && !topSatelliteIsins.has(fund.isin) && trend.passesSma200 === false) {
        valueTriggers.push(`Fuera del Top ${cfg.topK} satélite`);
      }
      if (isSatHolding && contrarian.overvaluedTrim) valueTriggers.push(`Reversión a la media completada (${contrarian.reason})`);
      if (isSatHolding && saturation.vetoed) valueTriggers.push(`Saturación extrema (${saturation.flags.join(' · ')})`);
      if (dividend.alert) dividendTriggers.push(...(dividend.reasons || []));

      const allReasons = [...valueTriggers, ...dividendTriggers];
      let status = 'MANTENER';
      if (!trend.available && dividend.status === 'PENDIENTE') status = 'SIN_DATOS_SERIE';
      else if (dividend.alert || (isSatHolding && (trend.passesSma200 === false || saturation.vetoed))) status = 'VENDER_O_TRASPASAR';
      else if (trend.passesSma200 === false || valueTriggers.length > 0 || dividend.status === 'VIGILAR' || (trend.r3mPct != null && trend.r3mPct < -5)) status = 'VIGILAR';

      const fifoTax = estimateFifoSaleTax(fund, fund.currentValueEur || 0, state.modeConfig?.priorBaseEur || 0);
      const estimatedTaxEur = elig.allowedSource ? 0 : fifoTax.taxEur;
      const estimatedSpreadEur = etf ? round2((fund.currentValueEur || 0) * ((cfg.estimatedSpreadPct || 0.15) / 100) + (cfg.brokerCommissionEur || 0)) : 0;
      const netExitEur = round2(Math.max(0, (fund.currentValueEur || 0) - estimatedTaxEur - estimatedSpreadEur));
      const taxDragPct = (fund.currentValueEur || 0) > 0 ? round2(((estimatedTaxEur + estimatedSpreadEur) / fund.currentValueEur) * 100) : 0;
      const topTransferable = acquisitionCandidates.find((c) => c.taxDeferred && c.vehicle === 'FONDO' && c.isin !== fund.isin);
      const preferredRefuge = topTransferable
        ? { isin: topTransferable.isin, name: topTransferable.name }
        : { isin: 'FR0000989626', name: 'Groupama Trésorerie IC (Monetario Refugio)' };

      let exitAction = 'Mantener posición dentro del plan';
      if (status === 'VENDER_O_TRASPASAR') {
        exitAction = elig.allowedSource
          ? `Traspasar sin peaje IRPF (0 €) hacia ${preferredRefuge.name} (${preferredRefuge.isin})`
          : `Evaluar venta${etf ? ' de ETF' : ''}: IRPF FIFO est. ${estimatedTaxEur} € + fricción ${estimatedSpreadEur} € (${taxDragPct}% · requiere evitar caída > ${taxDragPct}% · neto ${netExitEur} €)`;
      } else if (status === 'VIGILAR') {
        exitAction = 'Vigilar cierre mensual / próximo pago de dividendo antes de rotar';
      } else if (status === 'SIN_DATOS_SERIE') {
        exitAction = 'Falta serie diaria >= 200 sesiones; pulsa «Actualizar radar y series»';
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
        taxDragPct,
        fifoUsed: fifoTax.fifoUsed,
        hurdlePct,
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
      shortName: e.item.shortName,
      vehicle: e.item.vehicle,
      transferable: e.item.transferable,
      distSma200Pct: e.trend.distSma200Pct,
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

// ----------------------------------------------------------------------------
// 6. VALIDADOR DE CATÁLOGO V3 (PUBLIC CATALOG)
// ----------------------------------------------------------------------------
const CATALOG_SECTIONS = ['myinvestor_meta', 'clasificacion', 'estructura', 'costes_y_replica'];

function normalizeListing(f: any) {
  if (!f?.codigoIsin) return f;
  const indexed = f.tipoProductoEnum === 'FONDOS_INDEXADOS';
  const meta = {
    disponible: true,
    tipo_producto: indexed ? 'FONDO_INDEXADO' : f.tipoProductoEnum,
    inversion_minima_eur: f.impMinPrimeraSubs,
    es_clase_limpia: f.sinRetrocesion,
  };
  const estructura: any = { divisa_cotizacion: f.divisasDto?.codigo };
  if (typeof f.fondoDistribucion === 'boolean') estructura.politica_dividendos = f.fondoDistribucion ? 'REPARTO' : 'ACUMULACION';
  return { isin: f.codigoIsin, nombre: f.nombre, gestora: f.datosFondo?.entidadGestora, myinvestor_meta: meta, estructura, costes_y_replica: { ter: f.ter } };
}

export function validateList(input: any): any[] {
  if (!Array.isArray(input) || !input.length) throw new Error('Se necesita una lista JSON de fichas por ISIN.');
  const rows = input.map(normalizeListing);
  const seen = new Set<string>();
  for (const f of rows) {
    if (!f?.isin || f.isin !== normalizeIsin(f.isin) || seen.has(f.isin)) {
      throw new Error('ISIN inválido o duplicado en el catálogo.');
    }
    seen.add(f.isin);
    if (
      (f.nombre != null && typeof f.nombre !== 'string') ||
      CATALOG_SECTIONS.some((k) => f[k] != null && (typeof f[k] !== 'object' || Array.isArray(f[k]))) ||
      (f.clasificacion?.clase_activo != null && typeof f.clasificacion.clase_activo !== 'string')
    ) {
      throw new Error('Estructura de ficha inválida en ' + f.isin);
    }
    const later = f.myinvestor_meta?.inversion_minima_posterior_eur;
    if (later != null && (!finite(later) || later < 0)) throw new Error('Mínimo posterior incorrecto.');
    if (f.estructura?.aum_eur != null) {
      if (!finite(f.estructura.aum_eur) || f.estructura.aum_eur < 0) throw new Error('Patrimonio inválido en ' + f.isin);
      const unit = f.estructura.aum_unidad;
      if (unit != null && !['MEUR', 'EUR'].includes(unit)) throw new Error('Unidad de patrimonio no admitida en ' + f.isin);
      if (unit === 'EUR') f.estructura = { ...f.estructura, aum_eur: f.estructura.aum_eur / 1e6, aum_unidad: 'MEUR' };
    }
    for (const key of ['nav_history_daily', 'benchmark_history_daily']) {
      if (f[key] != null && (!Array.isArray(f[key]) || f[key].some((r: any) => !r || !finite(r.nav ?? r.close)))) {
        throw new Error('Serie incorrecta en ' + f.isin);
      }
    }
    for (const key of ['exposicion_geografica', 'exposicion_sectorial']) {
      if (f[key] && Object.values(f[key]).some((n: any) => !finite(n) || n < 0 || n > 100)) {
        throw new Error('Exposición incorrecta en ' + f.isin);
      }
    }
  }
  return rows;
}

// ----------------------------------------------------------------------------
// 7. INFORMES TELEGRAM Y HORARIO MADRID (DST-AWARE)
// ----------------------------------------------------------------------------
const tgFund = (name: string, isin: string) => `${String(name).replace(/\s+/g, ' ').slice(0, 200)} (${isin})`;
const tgSum = (moves: any[]) => moves.reduce((s, p) => s + p.amountEur, 0);
const tgIsCash = (p: any) => p.fromIsin === 'CASH-EUR';

export function telegramReport(snap: any, individual?: any): string {
  const { summary, analysis: { rebalancing_plan: plan, portfolio_alerts: alerts } } = snap;
  const list = individual ? [individual] : snap.proposals;
  const transfers = list.filter((p: any) => !tgIsCash(p));
  const cash = list.filter(tgIsCash);
  const lines: string[] = ['Gestor de Fondos'];
  const reasons: string[] = [];
  const pending = plan.pending_candidate;
  const blocked = plan.status === 'PENDING_VALUATION';
  const actions: string[] = [];
  const originCounts = new Map<string, number>();
  for (const p of transfers) originCounts.set(p.fromFundId, (originCounts.get(p.fromFundId) || 0) + 1);
  for (const p of [...transfers, ...cash]) {
    const label = tgIsCash(p) ? 'Aportar' : plan.monthly_contribution_eur > 0 ? 'Tras aportar, traspasar' : 'Traspasar';
    const multiSameSrc = !tgIsCash(p) && (originCounts.get(p.fromFundId) || 0) > 1;
    const src = tgIsCash(p)
      ? 'del efectivo del mes'
      : multiSameSrc && p.fromInitialBalanceEur != null
        ? 'del saldo inicial de origen (' + fmtEurEs(p.fromInitialBalanceEur) + ')'
        : 'del saldo inicial de origen';
    const move = [`${label} ${fmtEurEs(p.amountEur)} · ${fmtPctEs(p.sourcePct)} ${src}`];
    if (!tgIsCash(p)) move.push('De ' + tgFund(p.fromFundName, p.fromIsin));
    move.push('A ' + tgFund(p.toFundName, p.toIsin));
    actions.push((list.length > 1 ? actions.length + 1 + '. ' : '') + move.join('\n'));
    reasons.push(p.reason);
  }
  if (!individual && !transfers.length) lines.push(blocked ? 'Traspasos pendientes de valoración.' : 'Sin traspasos propuestos.');
  if (actions.length > 1) lines.push('Total en traspasos ' + fmtEurEs(tgSum(transfers)) + ' · Aportaciones ' + fmtEurEs(tgSum(cash)));
  lines.push(...actions);
  if (!individual) {
    if (plan?.state_label) reasons.unshift('Estado del plan: ' + plan.state_label + '.');
    if (plan.unallocated_eur) {
      const rb = plan.reserved_breakdown || {};
      const detail = [
        rb.missing_target_eur > 0 && fmtEurEs(rb.missing_target_eur) + ' por bloque sin asignar',
        rb.pending_valuation_eur > 0 && fmtEurEs(rb.pending_valuation_eur) + ' por valoración pendiente',
        rb.min_or_eligibility_eur > 0 && fmtEurEs(rb.min_or_eligibility_eur) + ' por mínimos o elegibilidad',
      ]
        .filter(Boolean)
        .join(', ');
      lines.push('Reservar ' + fmtEurEs(plan.unallocated_eur) + ' del mes.' + (detail ? ' (' + detail + ')' : ''));
    } else if (!cash.length) lines.push('Sin efectivo para invertir este mes.');
    if (pending) {
      lines.push('Posible destino de la reserva · pendiente de confirmar\n' + fmtEurEs(pending.amount_eur) + ' en ' + tgFund(pending.name, pending.isin));
      reasons.push(pending.reason);
    }
    const future = summary.liquidCapitalEur - plan.monthly_contribution_eur;
    if (future > 0.005) lines.push('Para próximos meses quedan ' + fmtEurEs(future) + '.');
    if (blocked) reasons.push('Completa las valoraciones pendientes antes de operar.');
    else if (plan.status === 'IN_BAND' && !transfers.length) reasons.push('Los pesos están dentro de sus bandas de tolerancia.');
    else if (plan.status === 'CASH_FLOW') reasons.push('Con la aportación los pesos quedan dentro de las bandas.');
    if (plan.unallocated_eur && !pending && !blocked) reasons.push('No hay destino validado con déficit y mínimo suficiente para toda la aportación.');
    if (!pending && alerts.some((a: any) => a.code === 'MISSING_TARGET')) reasons.push('Hay un objetivo de riesgo sin fondo asignado.');
    if (alerts.some((a: any) => a.code === 'STALE_CATALOG')) reasons.push('El catálogo importado necesita actualizarse.');
    const locks = alerts.filter((a: any) => a.code === 'LOCKED_TAX_FRICTION').length;
    if (locks) reasons.push(locks === 1 ? 'Se excluye una posición sin diferimiento confirmado.' : 'Se excluyen de los traspasos ' + locks + ' posiciones sin diferimiento confirmado.');
    if (alerts.some((a: any) => a.code === 'CURRENCY_RISK_BONDS')) reasons.push('Hay renta fija sin cobertura con más del 20 % en otras divisas.');
    if (alerts.some((a: any) => a.code === 'UNNECESSARY_HEDGE_COST')) reasons.push('Revisa el coste de cobertura de la renta variable.');
    if (alerts.some((a: any) => a.code === 'OVERLAP')) reasons.push('Revisa los solapamientos en el panel.');
    if (summary.feesIncomplete) reasons.push('Costes parciales: faltan gastos (TER) en uno o más fondos.');
    const sat = snap.analysis?.satellite;
    if (sat?.sellAlertsCount > 0) reasons.push('Vigilancia cartera: ' + sat.sellAlertsCount + (sat.sellAlertsCount === 1 ? ' posición rompe SMA200 o deteriora valor.' : ' posiciones rompen SMA200 o deterioran valor.'));
    if (sat?.dividendAlertsCount > 0) reasons.push('Alerta dividendos: ' + sat.dividendAlertsCount + (sat.dividendAlertsCount === 1 ? ' posición con recorte o retraso de reparto.' : ' posiciones con recorte o retraso de reparto.'));
    if (plan.status === 'PARTIAL_OR_BLOCKED' && !plan.unallocated_eur && !alerts.some((a: any) => a.code === 'MISSING_TARGET')) {
      reasons.push('Queda desviación por mínimos o por posiciones que no se pueden traspasar.');
    }
    if (!pending && !list.some((p: any) => p.weekly)) reasons.push(summary.reviewStatus);
  }
  if (transfers.length && plan.monthly_contribution_eur > 0) reasons.push('Registra primero las aportaciones y comprueba los importes recalculados.');
  if (transfers.length) reasons.push('Usa el traspaso directo entre fondos. Confirma los requisitos de diferimiento con el bróker.');
  lines.push('Motivos\n' + reasons.map((r, i) => (actions.length > 1 && i < actions.length ? i + 1 + '. ' + r : r)).join('\n'));
  if (!individual) {
    lines.push(
      (blocked ? 'Valoración incompleta' : 'Cartera ' + fmtEurEs(summary.totalCurrentValueEur)) +
        ' · Efectivo ' +
        fmtEurEs(summary.liquidCapitalEur) +
        (actions.length ? '\nPlan pendiente de registrar. No repitas operaciones ya realizadas.' : ''),
    );
  }
  const report = lines.join('\n\n');
  if (report.length <= 4000) return report;
  const short = ['Gestor de Fondos', 'Plan parcial · consulta el plan completo antes de operar.', 'Traspasos ' + fmtEurEs(tgSum(transfers)) + ' · Aportaciones ' + fmtEurEs(tgSum(cash))];
  for (const action of actions) {
    if (short.join('\n\n').length + action.length > 3300) break;
    short.push(action);
  }
  short.push('Motivos\n' + (reasons[0] || '').slice(0, 500) + '\nMás detalles en la aplicación.');
  return short.join('\n\n');
}

const madridHour = (date: Date) => Number(date.toLocaleString('en-GB', { timeZone: 'Europe/Madrid', hour: '2-digit', hourCycle: 'h23' }));

export function dueSlot(cfg: any, meta: any, now = new Date()): string | null {
  if (!cfg.enabled || !cfg.autoSendOnDrift || !cfg.botToken || !cfg.chatId || now.getTime() < (meta.retryUntilMs || 0)) return null;
  const hour = madridHour(now);
  const slot = hour >= 19 && cfg.dailyReports === 2 ? 19 : hour >= 10 ? 10 : null;
  if (!slot) return null;
  const key = madridDate(now) + '/' + slot;
  if (meta.lastSlot >= key) return null;
  if (!meta.lastSlot && meta.lastSentAt) {
    const last = new Date(meta.lastSentAt);
    if (madridDate(last) === madridDate(now) && (slot === 10 || madridHour(last) >= 19)) return null;
  }
  return key;
}
