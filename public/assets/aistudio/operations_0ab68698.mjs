// ============================================================================
// OPERATIONS.MJS · LOTES FIFO, LIQUIDACIÓN REAL, IDEMPOTENCIA Y VALIDACIÓN
// ============================================================================
import { deductCash } from './proposals-engine.mjs';
import { isValidIsoDate, madridDate } from './quant.mjs';
import './fund-onboarding.js';

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;
const round6 = (n) => Math.round((Number(n) || 0) * 1e6) / 1e6;
const EPS = 1e-8;

export function normalizeLot(lot, fallbackBroker = '') {
  const units = Number(lot?.units);
  const costEur = Number(lot?.costEur ?? lot?.investedEur);
  const fiscalDate = isValidIsoDate(lot?.fiscalDate) ? lot.fiscalDate : isValidIsoDate(lot?.date) ? lot.date : null;
  const entryDate = isValidIsoDate(lot?.entryDate) ? lot.entryDate : fiscalDate;
  return {
    lotId: String(lot?.lotId || `lot_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`),
    date: fiscalDate,
    fiscalDate,
    entryDate,
    units: Number.isFinite(units) && units > 0 ? units : 0,
    buyNav: Number.isFinite(Number(lot?.buyNav)) && Number(lot.buyNav) > 0 ? Number(lot.buyNav) : (units > 0 && costEur >= 0 ? costEur / units : null),
    costEur: Number.isFinite(costEur) && costEur >= 0 ? round2(costEur) : 0,
    investedEur: Number.isFinite(costEur) && costEur >= 0 ? round2(costEur) : 0,
    feesEur: Number.isFinite(Number(lot?.feesEur)) && Number(lot.feesEur) >= 0 ? round2(lot.feesEur) : 0,
    broker: String(lot?.broker || fallbackBroker || ''),
    sourceIsin: lot?.sourceIsin || null,
    sourceFundId: lot?.sourceFundId || null,
    incompleteHistory: Boolean(lot?.incompleteHistory || !fiscalDate),
  };
}

/**
 * Consume participaciones por orden FIFO estricto sin inventar fechas ni costes.
 */
export function consumeLotsFifo(rawLots, unitsToMove, totalSrcUnits, srcInvestedEur, entryDate, sourceMeta = {}) {
  const hasLots = Array.isArray(rawLots) && rawLots.length > 0;
  if (!hasLots || !(unitsToMove > 0)) {
    const ratio = totalSrcUnits > 0 && unitsToMove > 0 ? Math.min(1, unitsToMove / totalSrcUnits) : 0;
    const carriedCostEur = round2(srcInvestedEur * ratio);
    const remainingCostEur = round2(Math.max(0, srcInvestedEur - carriedCostEur));
    return {
      movedLots: unitsToMove > 0 ? [{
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
      }] : [],
      remainingLots: [],
      carriedCostEur,
      remainingCostEur,
      incomplete: true,
    };
  }

  const normalized = rawLots
    .map((l) => normalizeLot(l, sourceMeta.fromBroker))
    .filter((l) => l.units > EPS);

  // Orden FIFO por fecha fiscal original; conserva orden relativo si alguna fecha falta
  const sorted = [...normalized].sort((a, b) => {
    const da = a.fiscalDate || '9999-99-99';
    const db = b.fiscalDate || '9999-99-99';
    return da.localeCompare(db);
  });

  let incomplete = sorted.some((l) => l.incompleteHistory || !l.fiscalDate);
  let leftUnits = unitsToMove;
  let carriedCostCents = 0;
  const movedLots = [];
  const remainingLots = [];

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
      buyNav: takeUnits > EPS ? (takenCostCents / 100) / takeUnits : lot.buyNav,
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

  if (leftUnits > 1e-4) {
    incomplete = true;
  }

  const carriedCostEur = carriedCostCents / 100;
  const remainingCostEur = round2(remainingLots.reduce((s, l) => s + l.costEur, 0));
  return { movedLots, remainingLots, carriedCostEur, remainingCostEur, incomplete };
}

export function validateFundRecord(f) {
  if (!f || typeof f !== 'object' || Array.isArray(f)) throw Error('Posición de cartera inválida.');
  if (typeof f.id !== 'string' || !f.id.trim() || f.id.length > 80) throw Error('Identificador de fondo inválido.');
  const isin = globalThis.GFFundOnboarding?.normalizeIsin(f.isin);
  if (!isin) throw Error(`ISIN inválido en posición ${f.id}.`);
  if (typeof f.name !== 'string' || !f.name.trim() || f.name.length > 200) throw Error(`Nombre inválido en ${isin}.`);
  if (!['ALTO', 'MEDIO', 'BAJO'].includes(f.riskTier)) throw Error(`Bloque de riesgo inválido en ${isin}.`);
  if (typeof f.broker !== 'string' || !f.broker.trim()) throw Error(`Bróker inválido en ${isin}.`);
  if (!Number.isFinite(f.investedEur) || f.investedEur < 0) throw Error(`Importe invertido inválido en ${isin}.`);
  if (!Number.isFinite(f.currentValueEur) || f.currentValueEur < 0) throw Error(`Valor actual inválido en ${isin}.`);
  if (f.units != null && (!Number.isFinite(f.units) || f.units < 0)) throw Error(`Participaciones inválidas en ${isin}.`);
  if (f.purchasePrice != null && (!Number.isFinite(f.purchasePrice) || f.purchasePrice < 0)) throw Error(`Precio de compra inválido en ${isin}.`);
  if (f.terPct != null && (!Number.isFinite(f.terPct) || f.terPct < 0 || f.terPct > 100)) throw Error(`TER inválido en ${isin}.`);
  if (f.lots != null) {
    if (!Array.isArray(f.lots)) throw Error(`Lotes inválidos en ${isin}.`);
    for (const l of f.lots) {
      const cost = l?.costEur ?? l?.investedEur;
      if (!l || typeof l !== 'object' || !Number.isFinite(l.units) || l.units < 0 || !Number.isFinite(cost) || cost < 0) {
        throw Error(`Lote con valores inválidos en ${isin}.`);
      }
    }
  }
  return { ...f, isin };
}

export function validateFundsArray(funds) {
  if (!Array.isArray(funds)) throw Error('La lista de fondos debe ser un array.');
  const seenIds = new Set();
  return funds.map((f) => {
    const clean = validateFundRecord(f);
    if (seenIds.has(clean.id)) throw Error(`Identificador de posición duplicado: ${clean.id}.`);
    seenIds.add(clean.id);
    return clean;
  });
}

function captureSnapshotSlice(state, counterfactuals) {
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

/**
 * Aplica una estimación o liquidación real de propuesta en memoria de forma pura.
 */
export function applyOperationInMemory(currentState, currentCfs, {
  proposal,
  mode = 'ESTIMATE',
  settlement = null,
  clientRequestId = null,
  replaceOpId = null,
  candidateCatalog = [],
}, now = Date.now()) {
  const reqId = clientRequestId ? String(clientRequestId) : null;
  if (reqId && (currentState.processedRequests || []).some((r) => r.key === reqId)) {
    return {
      state: currentState,
      counterfactuals: currentCfs,
      idempotentReplay: true,
      opId: currentState.processedRequests.find((r) => r.key === reqId).opId,
    };
  }

  let baseState = structuredClone(currentState);
  let baseCfs = structuredClone(currentCfs);

  // Si reemplaza una estimación previa con la liquidación real del extracto,
  // primero revierte la estimación y reutiliza su opId para no duplicar movimientos.
  if (replaceOpId) {
    const ledger = baseState.operationsLedger || [];
    const targetOp = ledger.find((o) => o.opId === replaceOpId && o.status === 'ACTIVE');
    if (!targetOp) throw Error('No se encontró la estimación activa a confirmar.');
    if (targetOp.mode === 'CONFIRMED_SETTLEMENT') throw Error('Esa operación ya figura como liquidación real confirmada.');
    const lastActive = [...ledger].reverse().find((o) => o.status === 'ACTIVE');
    if (lastActive?.opId !== replaceOpId) {
      throw Error('Solo se puede sustituir la última operación activa para conservar la coherencia de saldos.');
    }
    const undone = undoOperationInMemory(baseState, baseCfs, replaceOpId, now, { forReplacement: true });
    baseState = undone.state;
    baseCfs = undone.counterfactuals;
    proposal = proposal || targetOp.proposal;
  }

  if (!proposal || !proposal.toIsin) throw Error('Propuesta inválida.');
  const isCash = proposal.operationType === 'APORTACION_LIQUIDO' || proposal.fromIsin === 'CASH-EUR';
  const isFull = proposal.operationType === 'TRASPASO_TOTAL';
  const todayIso = madridDate(new Date(now));

  const isConfirmed = mode === 'CONFIRMED_SETTLEMENT';
  let fromAmountEur = round2(Number(isConfirmed && settlement?.fromAmountEur != null ? settlement.fromAmountEur : proposal.amountEur || 0));
  let toAmountEur = round2(Number(isConfirmed && settlement?.toAmountEur != null ? settlement.toAmountEur : fromAmountEur));
  const feesEur = round2(Math.max(0, Number(settlement?.feesEur || 0)));

  if (!(fromAmountEur > 0) || !(toAmountEur > 0)) throw Error('El importe de la operación debe ser mayor que cero.');

  const fromDate = isConfirmed ? (settlement?.fromEffectiveDate || todayIso) : todayIso;
  const toDate = isConfirmed ? (settlement?.toEffectiveDate || fromDate) : todayIso;
  if (!isValidIsoDate(fromDate) || !isValidIsoDate(toDate) || fromDate > todayIso || toDate > todayIso) {
    throw Error('Las fechas efectivas de liquidación deben ser válidas y no futuras.');
  }

  const state = baseState;
  const counterfactuals = baseCfs;
  const beforeSlice = captureSnapshotSlice(state, counterfactuals);

  let carriedCost = toAmountEur;
  let fromEntryNav = null;
  let movedUnitsFromSrc = null;
  let transferredLots = [];
  let lotHistoryIncomplete = false;
  let homogeneousNotice = false;
  let srcBroker = proposal.fromBroker || 'MyInvestor';

  if (isCash) {
    const curMonth = todayIso.slice(0, 7);
    const opMonth = toDate.slice(0, 7);
    const targetMonth = state.modeConfig.period?.month && opMonth < state.modeConfig.period.month
      ? state.modeConfig.period.month
      : (opMonth < curMonth && !state.modeConfig.period ? curMonth : opMonth);
    deductCash(state.modeConfig, fromAmountEur, targetMonth, proposal.toFundId);
    carriedCost = round2(fromAmountEur);
  } else {
    const src = state.funds.find((f) => f.id === proposal.fromFundId);
    if (!src) throw Error('La posición de origen ya no está en la cartera.');
    srcBroker = src.broker || srcBroker;
    homogeneousNotice = state.funds.some((f) => f.id !== src.id && f.isin === src.isin && f.broker !== src.broker);
    if (src.currentValueEur + 0.01 < fromAmountEur) throw Error('Saldo de origen insuficiente.');

    const effFromAmt = Math.min(src.currentValueEur, fromAmountEur);
    fromAmountEur = round2(effFromAmt);
    const totalUnits = Number(src.units) > 0 ? Number(src.units) : (src.navCurrent > 0 ? src.currentValueEur / src.navCurrent : 0);

    if (isConfirmed && Number(settlement?.fromUnits) > 0) {
      movedUnitsFromSrc = Number(settlement.fromUnits);
      if (totalUnits > 0 && movedUnitsFromSrc > totalUnits + 1e-4) {
        throw Error('Las participaciones reembolsadas superan las disponibles en origen.');
      }
      fromEntryNav = Number(settlement?.fromNav) > 0 ? Number(settlement.fromNav) : (movedUnitsFromSrc > 0 ? effFromAmt / movedUnitsFromSrc : null);
    } else if (isConfirmed && Number(settlement?.fromNav) > 0) {
      fromEntryNav = Number(settlement.fromNav);
      movedUnitsFromSrc = effFromAmt / fromEntryNav;
    } else {
      fromEntryNav = src.navCurrent > 0 ? src.navCurrent : null;
      movedUnitsFromSrc = fromEntryNav && fromEntryNav > 0 ? effFromAmt / fromEntryNav : (totalUnits > 0 ? totalUnits * (effFromAmt / Math.max(EPS, src.currentValueEur)) : 0);
    }

    const moveRatio = src.currentValueEur > 0 ? Math.min(1, effFromAmt / src.currentValueEur) : 0;
    const fifo = consumeLotsFifo(
      src.lots,
      movedUnitsFromSrc || 0,
      totalUnits,
      src.investedEur,
      toDate,
      {
        fromBroker: src.broker,
        toBroker: proposal.toBroker || src.broker,
        fromIsin: src.isin,
        fromFundId: src.id,
        purchaseDate: src.purchaseDate,
        feesEur,
      },
    );

    // Si no había lotes y es liquidación confirmada sin participaciones previas, usa proporción de importe
    if ((!Array.isArray(src.lots) || !src.lots.length)) {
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
    } else if (src.units > 0) {
      src.units = round6(src.units * (1 - moveRatio));
    }
    if (isFull && !state.modeConfig.targetWeights && !proposal.candidate && src.currentValueEur <= 0.01) {
      state.funds = state.funds.filter((f) => f !== src);
    }
  }

  let dst = state.funds.find((f) => f.id === proposal.toFundId);
  let toUnits = null;
  let toEntryNav = null;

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
      const refNav = dst.navCurrent > 0 ? dst.navCurrent : (proposal.nav > 0 ? proposal.nav : null);
      if (refNav && (dst.purchaseCurrency ?? 'EUR') === 'EUR') {
        toEntryNav = refNav;
        toUnits = toAmountEur / refNav;
      } else {
        dst.valuationSource = 'manual';
      }
    }
    if (toUnits != null) {
      dst.units = round6((dst.units ?? 0) + toUnits);
    }
    if (isCash) {
      const newLot = normalizeLot({
        lotId: `lot_${now}_${Math.random().toString(36).slice(2, 6)}`,
        date: toDate,
        fiscalDate: toDate,
        entryDate: toDate,
        units: toUnits ?? (toAmountEur / Math.max(1, dst.navCurrent || 1)),
        buyNav: toEntryNav ?? dst.navCurrent ?? null,
        costEur: carriedCost,
        feesEur,
        broker: dst.broker,
        incompleteHistory: toUnits == null,
      }, dst.broker);
      dst.lots = [...(Array.isArray(dst.lots) ? dst.lots : []), newLot];
      if (toUnits == null) lotHistoryIncomplete = true;
    } else if (Array.isArray(dst.lots) || dst.lots === undefined) {
      // Ajusta participaciones reales en los lotes traspasados conservando la suma exacta de toUnits
      if (toUnits != null && transferredLots.length) {
        const sumMovedUnits = transferredLots.reduce((s, l) => s + l.units, 0) || 1;
        let accUnits = 0;
        transferredLots = transferredLots.map((l, i) => {
          const isLast = i === transferredLots.length - 1;
          const u = isLast ? round6(Math.max(0, toUnits - accUnits)) : round6(toUnits * (l.units / sumMovedUnits));
          accUnits += u;
          return { ...l, units: u, buyNav: u > EPS ? l.costEur / u : l.buyNav };
        });
      }
      if (!Array.isArray(dst.lots) && dst.currentValueEur - toAmountEur > 0) lotHistoryIncomplete = true;
      dst.lots = [...(Array.isArray(dst.lots) ? dst.lots : []), ...transferredLots];
    }
    if (isConfirmed && toEntryNav > 0) {
      dst.navCurrent = dst.navCurrent || toEntryNav;
      dst.navDate = dst.navDate || toDate;
    }
  } else {
    const cand = candidateCatalog.find((c) => c.isin === proposal.toIsin);
    const navRef = toEntryNav || (proposal.nav > 0 ? proposal.nav : null);
    if ((proposal.weekly || proposal.candidate) && cand && navRef > 0) {
      const unitsInit = toUnits ?? (toAmountEur / navRef);
      toEntryNav = navRef;
      toUnits = unitsInit;
      const lotsInit = isCash
        ? [normalizeLot({ lotId: `lot_${now}_1`, date: toDate, fiscalDate: toDate, entryDate: toDate, units: unitsInit, buyNav: navRef, costEur: carriedCost, feesEur, broker: proposal.toBroker || srcBroker }, proposal.toBroker || srcBroker)]
        : transferredLots.map((l) => ({ ...l, units: round6(unitsInit * (l.units / Math.max(EPS, transferredLots.reduce((s, x) => s + x.units, 0)))) }));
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
      throw Error('El destino ya no figura en el catálogo.');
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
    toEntryNav: toEntryNav || (dst?.navCurrent > 0 ? dst.navCurrent : null),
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

  state.operationsLedger = [...(state.operationsLedger || []).filter((o) => o.opId !== opId), {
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
  }].slice(-50);

  if (reqId) {
    state.processedRequests = [...(state.processedRequests || []), { key: reqId, opId, at: now }].slice(-50);
  }
  state.revision = (Number(state.revision) || 0) + 1;

  return { state, counterfactuals: nextCfs, opId, idempotentReplay: false };
}

/**
 * Deshace localmente la última operación activa manteniendo trazabilidad completa.
 */
export function undoOperationInMemory(currentState, currentCfs, opId, now = Date.now(), { forReplacement = false } = {}) {
  const state = structuredClone(currentState);
  const ledger = state.operationsLedger || [];
  const target = ledger.find((o) => o.opId === opId && o.status === 'ACTIVE');
  if (!target) throw Error('No existe ninguna operación activa con ese identificador.');
  const lastActive = [...ledger].reverse().find((o) => o.status === 'ACTIVE');
  if (lastActive?.opId !== opId) {
    throw Error('Deshaz primero la operación más reciente para mantener la integridad de saldos y lotes.');
  }
  if (!target.beforeSlice) throw Error('Falta el estado previo para revertir esta operación.');

  state.funds = structuredClone(target.beforeSlice.funds);
  state.modeConfig.liquidCapitalEur = target.beforeSlice.modeConfig.liquidCapitalEur;
  state.modeConfig.period = structuredClone(target.beforeSlice.modeConfig.period);
  state.rotationDates = structuredClone(target.beforeSlice.rotationDates);

  if (forReplacement) {
    state.operationsLedger = ledger.filter((o) => o.opId !== opId);
    const cfs = currentCfs.filter((c) => c.id !== opId && c.opId !== opId);
    return { state, counterfactuals: cfs };
  }

  target.status = 'UNDONE';
  target.undoneAt = new Date(now).toISOString();
  delete target.beforeSlice;
  state.operationsLedger = ledger.map((o) => (o.opId === opId ? target : o));
  state.revision = (Number(state.revision) || 0) + 1;

  const cfs = currentCfs.filter((c) => c.id !== opId && c.opId !== opId);
  return { state, counterfactuals: cfs, undoneOpId: opId };
}
