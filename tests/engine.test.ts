// ============================================================================
// TESTS/ENGINE.TEST.TS · Pruebas del motor de cálculo
// IRPF, lotes FIFO, banda Swedroe 5/25 y rebalanceo de cartera
// ============================================================================
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateSpanishIrpfSaved,
  calculateSpanishIrpfTax,
  DEFAULT_MODE_CONFIG,
  DEFAULT_SLIDERS,
  DEFAULT_TELEGRAM_CONFIG,
  estimateFifoSaleTax,
  evaluateSwedroe525Band,
} from '../src/engine/core.ts';
import {
  applyOperationInMemory,
  consumeLotsFifo,
  rebalance,
  undoOperationInMemory,
} from '../src/engine/strategies.ts';

const NOW = Date.UTC(2026, 5, 15, 12, 0, 0); // 15-jun-2026 12:00 UTC

// ----------------------------------------------------------------------------
// IRPF (ahorro, tramos 19 / 21 / 23 / 27 / 30 %)
// ----------------------------------------------------------------------------
test('IRPF: sin ganancia o ganancia negativa no tributa', () => {
  assert.equal(calculateSpanishIrpfTax(0), 0);
  assert.equal(calculateSpanishIrpfTax(-500), 0);
});

test('IRPF: ganancia dentro del primer tramo (19 %)', () => {
  assert.equal(calculateSpanishIrpfTax(6000), 1140);
});

test('IRPF: ganancia que cruza dos tramos', () => {
  // 6.000 × 19 % = 1.140 · 1.000 × 21 % = 210
  assert.equal(calculateSpanishIrpfTax(7000), 1350);
});

test('IRPF: ganancia que cruza tres tramos', () => {
  // 6.000 × 19 % + 44.000 × 21 % = 1.140 + 9.240
  assert.equal(calculateSpanishIrpfTax(50000), 10380);
});

test('IRPF: ganancia alta recorre todos los tramos', () => {
  // 6.000×19 % + 44.000×21 % + 150.000×23 % + 100.000×27 % = 71.880
  assert.equal(calculateSpanishIrpfTax(300000), 71880);
  // 10.000 € extra por encima de 300.000 al 30 %
  assert.equal(calculateSpanishIrpfTax(310000), 74880);
});

test('IRPF: base previa agotada desplaza la ganancia al siguiente tramo', () => {
  assert.equal(calculateSpanishIrpfTax(7000, 6000), 1470);
  assert.equal(calculateSpanishIrpfTax(1000, 44000), 210);
  assert.equal(calculateSpanishIrpfTax(1000, 50000), 230);
});

test('IRPF: exención por traspaso solo aplica a bróker exento en España', () => {
  assert.equal(calculateSpanishIrpfSaved(1000, 'MyInvestor', true), 190);
  assert.equal(calculateSpanishIrpfSaved(1000, 'MyInvestor', false), 0);
  assert.equal(calculateSpanishIrpfSaved(1000, 'MyInvestor', null), 0);
  assert.equal(calculateSpanishIrpfSaved(1000, 'XTB', true), 0);
});

// ----------------------------------------------------------------------------
// LOTES FIFO · estimación de venta
// ----------------------------------------------------------------------------
const fifoFund = {
  currentValueEur: 1500,
  units: 10,
  investedEur: 1000,
  lots: [
    { lotId: 'l2', fiscalDate: '2024-06-01', units: 5, costEur: 700 },
    { lotId: 'l1', fiscalDate: '2024-01-01', units: 5, costEur: 300 },
  ],
};

test('FIFO venta: consume primero el lote más antiguo', () => {
  const res = estimateFifoSaleTax(fifoFund, 600);
  assert.equal(res.fifoUsed, true);
  assert.equal(res.fifoCostEur, 240); // 4 participaciones × (300 / 5)
  assert.equal(res.fifoGainEur, 360);
  assert.equal(res.taxEur, 68.4); // 360 × 19 %
  assert.equal(res.effectiveTaxRatePct, 11.4);
});

test('FIFO venta: cruza dos lotes en orden de fecha', () => {
  const res = estimateFifoSaleTax(fifoFund, 900);
  assert.equal(res.fifoUsed, true);
  assert.equal(res.fifoCostEur, 440); // 300 + 140
  assert.equal(res.fifoGainEur, 460);
  assert.equal(res.taxEur, 87.4);
  assert.equal(res.effectiveTaxRatePct, 9.71);
});

test('FIFO venta: sin lotes usa el coste medio proporcional', () => {
  const res = estimateFifoSaleTax({ currentValueEur: 1500, investedEur: 1000, units: 10 }, 600);
  assert.equal(res.fifoUsed, false);
  assert.equal(res.fifoCostEur, 400);
  assert.equal(res.fifoGainEur, 200);
  assert.equal(res.taxEur, 38);
});

test('FIFO venta: importe cero o superior al valor devuelve ceros', () => {
  assert.deepEqual(estimateFifoSaleTax(fifoFund, 0), {
    fifoCostEur: 0,
    fifoGainEur: 0,
    taxEur: 0,
    effectiveTaxRatePct: 0,
    fifoUsed: false,
  });
  assert.equal(estimateFifoSaleTax(fifoFund, 99999).fifoCostEur, 1000);
});

// ----------------------------------------------------------------------------
// LOTES FIFO · consumeLotsFifo (traspasos)
// ----------------------------------------------------------------------------
test('FIFO traspaso: mueve lotes por fecha y conserva el resto', () => {
  const res = consumeLotsFifo(fifoFund.lots, 6, 10, 1000, '2025-03-10', {
    fromBroker: 'MyInvestor',
    toBroker: 'MyInvestor',
    fromIsin: 'IE0032126645',
    fromFundId: 'fund-a',
  });
  assert.equal(res.carriedCostEur, 440); // 5 u. del lote antiguo (300) + 1 u. del nuevo (140)
  assert.equal(res.remainingCostEur, 560);
  assert.equal(res.incomplete, false);
  assert.equal(res.movedLots.length, 2);
  assert.equal(res.movedLots[0].units, 5);
  assert.equal(res.movedLots[0].costEur, 300);
  assert.equal(res.movedLots[1].units, 1);
  assert.equal(res.movedLots[1].costEur, 140);
  assert.equal(res.remainingLots.length, 1);
  assert.equal(res.remainingLots[0].units, 4);
  assert.equal(res.remainingLots[0].costEur, 560);
});

test('FIFO traspaso: vacía los lotes al mover todas las participaciones', () => {
  const res = consumeLotsFifo(fifoFund.lots, 10, 10, 1000, '2025-03-10');
  assert.equal(res.carriedCostEur, 1000);
  assert.equal(res.remainingCostEur, 0);
  assert.equal(res.remainingLots.length, 0);
  assert.equal(res.incomplete, false);
});

test('FIFO traspaso: sin lotes reparte el coste de forma proporcional y marca historial incompleto', () => {
  const res = consumeLotsFifo(undefined, 5, 10, 1000, '2025-03-10', {
    purchaseDate: '2023-02-01',
    fromBroker: 'MyInvestor',
    toBroker: 'MyInvestor',
    fromIsin: 'IE0032126645',
  });
  assert.equal(res.carriedCostEur, 500);
  assert.equal(res.remainingCostEur, 500);
  assert.equal(res.incomplete, true);
  assert.equal(res.movedLots.length, 1);
  assert.equal(res.movedLots[0].units, 5);
  assert.equal(res.movedLots[0].costEur, 500);
});

// ----------------------------------------------------------------------------
// BANDA SWEDROE 5/25
// ----------------------------------------------------------------------------
test('Swedroe: objetivo 20 % tiene tolerancia 5 % (25 % del objetivo)', () => {
  const tope = evaluateSwedroe525Band(25, 20);
  assert.equal(tope.tolerancePct, 5);
  assert.equal(tope.triggered, false);
  assert.equal(evaluateSwedroe525Band(25.1, 20).triggered, true);
  assert.equal(evaluateSwedroe525Band(15, 20).triggered, false);
  assert.equal(evaluateSwedroe525Band(14.9, 20).triggered, true);
});

test('Swedroe: objetivo 40 % tiene tolerancia 5 % (tope de 5)', () => {
  assert.equal(evaluateSwedroe525Band(40, 40).tolerancePct, 5);
  assert.equal(evaluateSwedroe525Band(45, 40).triggered, false);
  assert.equal(evaluateSwedroe525Band(45.1, 40).triggered, true);
});

test('Swedroe: objetivo 8 % tiene tolerancia 2 %', () => {
  assert.equal(evaluateSwedroe525Band(8, 8).tolerancePct, 2);
  assert.equal(evaluateSwedroe525Band(10, 8).triggered, false);
  assert.equal(evaluateSwedroe525Band(10.1, 8).triggered, true);
});

test('Swedroe: objetivo 0 % dispara con cualquier peso positivo', () => {
  assert.equal(evaluateSwedroe525Band(0, 0).triggered, false);
  assert.equal(evaluateSwedroe525Band(0.01, 0).triggered, true);
});

// ----------------------------------------------------------------------------
// REBALANCEO
// ----------------------------------------------------------------------------
function makeProduct(isin: string) {
  return {
    isin,
    name: `Fondo ${isin}`,
    transferable: true,
    eligible: true,
    failed: [],
    min: 1,
    m: { tipo_producto: 'FONDO_INDEXADO', disponible: true, traspasable_es: true },
    s: { politica_dividendos: 'ACUMULACION', divisa_cotizacion: 'EUR' },
  };
}

function makeFund(id: string, isin: string, valueEur: number, overrides: any = {}) {
  return {
    id,
    isin,
    name: `Fondo ${id}`,
    shortName: `Fondo ${id}`,
    broker: 'MyInvestor',
    riskTier: 'ALTO',
    investedEur: valueEur,
    currentValueEur: valueEur,
    purchaseCurrency: 'EUR',
    income: 'Accumulation',
    cagr3yPct: 10,
    terPct: 0.2,
    navCurrent: 10,
    navDate: '2026-06-12',
    ...overrides,
  };
}

function makeRows(specs: Array<{ id: string; isin: string; value: number; target: number; overrides?: any }>) {
  const total = specs.reduce((s, x) => s + x.value, 0);
  return specs.map((x) => {
    const position = makeFund(x.id, x.isin, x.value, x.overrides);
    return {
      position,
      targetWeightPct: x.target,
      currentWeightPct: total > 0 ? Math.round((x.value / total) * 1000) / 10 : 0,
    };
  });
}

const ISIN_A = 'IE0032126645';
const ISIN_B = 'IE00BYX5N771';
const ISIN_C = 'IE0007987708';

function makeCatalog(...isins: string[]) {
  return new Map<string, any>(isins.map((isin) => [isin, makeProduct(isin)]));
}

function makeCfg(overrides: any = {}) {
  return { ...DEFAULT_MODE_CONFIG, ...overrides } as any;
}

test('Rebalanceo: cartera dentro de banda no genera propuestas', () => {
  const rows = makeRows([
    { id: 'fund-a', isin: ISIN_A, value: 5200, target: 50 },
    { id: 'fund-b', isin: ISIN_B, value: 4800, target: 50 },
  ]);
  const { plan, proposals } = rebalance(rows, makeCfg(), DEFAULT_SLIDERS, makeCatalog(ISIN_A, ISIN_B), NOW);
  assert.equal(proposals.length, 0);
  assert.equal(plan.status, 'IN_BAND');
  assert.equal(plan.state_label, 'Dentro de banda');
  assert.equal(plan.unallocated_eur, 0);
});

test('Rebalanceo: desvío mayor que la banda Swedroe propone un traspaso', () => {
  const rows = makeRows([
    { id: 'fund-a', isin: ISIN_A, value: 7000, target: 50 },
    { id: 'fund-b', isin: ISIN_B, value: 3000, target: 50 },
  ]);
  const { plan, proposals } = rebalance(rows, makeCfg(), DEFAULT_SLIDERS, makeCatalog(ISIN_A, ISIN_B), NOW);
  assert.equal(proposals.length, 1);
  const p = proposals[0];
  assert.equal(p.fromFundId, 'fund-a');
  assert.equal(p.toFundId, 'fund-b');
  assert.equal(p.amountEur, 2000);
  assert.equal(p.operationType, 'TRASPASO_PARCIAL');
  assert.equal(plan.status, 'ACTION_REQUIRED_BAND_BREACH');
  assert.equal(plan.state_label, 'Propuesta disponible');
  const tableA = plan.fund_table.find((r: any) => r.fund_id === 'fund-a');
  const tableB = plan.fund_table.find((r: any) => r.fund_id === 'fund-b');
  assert.equal(tableA.transfer_net_eur, -2000);
  assert.equal(tableB.transfer_net_eur, 2000);
  assert.equal(tableA.projected_weight_pct, 50);
  assert.equal(tableB.projected_weight_pct, 50);
});

test('Rebalanceo: modo FIXED usa el umbral fijo en lugar de Swedroe', () => {
  const rows = makeRows([
    { id: 'fund-a', isin: ISIN_A, value: 5400, target: 50 },
    { id: 'fund-b', isin: ISIN_B, value: 4600, target: 50 },
  ]);
  const catalog = makeCatalog(ISIN_A, ISIN_B);

  const swedroe = rebalance(rows, makeCfg(), DEFAULT_SLIDERS, catalog, NOW);
  assert.equal(swedroe.proposals.length, 0); // 4 % de desvío entra en la banda 5/25
  assert.equal(swedroe.plan.status, 'IN_BAND');

  const fixed = rebalance(
    rows,
    makeCfg({ rebalanceBandMode: 'FIXED' }),
    { ...DEFAULT_SLIDERS, driftThresholdPct: 3 },
    catalog,
    NOW,
  );
  assert.equal(fixed.proposals.length, 1);
  assert.equal(fixed.proposals[0].amountEur, 400);
  assert.equal(fixed.plan.status, 'ACTION_REQUIRED_BAND_BREACH');
});

test('Rebalanceo: aportación mensual se reparte entre los fondos con déficit', () => {
  const rows = makeRows([
    { id: 'fund-a', isin: ISIN_A, value: 4000, target: 60 },
    { id: 'fund-b', isin: ISIN_B, value: 2000, target: 40 },
  ]);
  const cfg = makeCfg({ mode: 'FONDO_MAS_LIQUIDO', liquidCapitalEur: 1000, dcaMonths: 1 });
  const { plan, proposals } = rebalance(rows, cfg, DEFAULT_SLIDERS, makeCatalog(ISIN_A, ISIN_B), NOW);
  assert.equal(plan.monthly_contribution_eur, 1000);
  assert.equal(plan.unallocated_eur, 0);
  assert.equal(proposals.length, 2);
  const toA = proposals.find((p: any) => p.toFundId === 'fund-a');
  const toB = proposals.find((p: any) => p.toFundId === 'fund-b');
  assert.equal(toA.amountEur, 200);
  assert.equal(toB.amountEur, 800);
  assert.equal(toA.operationType, 'APORTACION_LIQUIDO');
  assert.equal(toA.fromIsin, 'CASH-EUR');
  assert.equal(plan.status, 'CASH_FLOW');
  const tableA = plan.fund_table.find((r: any) => r.fund_id === 'fund-a');
  const tableB = plan.fund_table.find((r: any) => r.fund_id === 'fund-b');
  assert.equal(tableA.projected_weight_pct, 60);
  assert.equal(tableB.projected_weight_pct, 40);
});

test('Rebalanceo: una valoración pendiente bloquea el plan', () => {
  const rows = makeRows([
    { id: 'fund-a', isin: ISIN_A, value: 7000, target: 50, overrides: { valuationPending: true } },
    { id: 'fund-b', isin: ISIN_B, value: 3000, target: 50 },
  ]);
  const { plan, proposals, alerts } = rebalance(rows, makeCfg(), DEFAULT_SLIDERS, makeCatalog(ISIN_A, ISIN_B), NOW);
  assert.equal(plan.status, 'PENDING_VALUATION');
  assert.equal(plan.state_label, 'Faltan datos');
  assert.equal(proposals.length, 0);
  assert.ok(alerts.some((a: any) => a.code === 'PENDING_VALUATION'));
});

test('Rebalanceo: pesos objetivo que no suman 100 % avisan y no proponen nada', () => {
  const rows = makeRows([
    { id: 'fund-a', isin: ISIN_A, value: 7000, target: 50 },
    { id: 'fund-b', isin: ISIN_B, value: 3000, target: 40 },
  ]);
  const { plan, proposals, alerts } = rebalance(rows, makeCfg(), DEFAULT_SLIDERS, makeCatalog(ISIN_A, ISIN_B), NOW);
  assert.equal(proposals.length, 0);
  assert.equal(plan.status, 'PARTIAL_OR_BLOCKED');
  assert.ok(alerts.some((a: any) => a.code === 'MISSING_TARGET' && a.weight_pct === 10));
});

test('Rebalanceo: un fondo sin ficha de catálogo no se usa como destino', () => {
  const rows = makeRows([
    { id: 'fund-a', isin: ISIN_A, value: 7000, target: 50 },
    { id: 'fund-b', isin: ISIN_B, value: 3000, target: 50 },
  ]);
  const { plan, proposals } = rebalance(rows, makeCfg(), DEFAULT_SLIDERS, makeCatalog(ISIN_A), NOW);
  assert.equal(proposals.length, 0);
  assert.equal(plan.unallocated_eur, 0);
  assert.equal(plan.status, 'PARTIAL_OR_BLOCKED');
});

// ----------------------------------------------------------------------------
// INTEGRACIÓN FIFO: traspaso y deshacer
// ----------------------------------------------------------------------------
function makeState() {
  return {
    funds: [
      makeFund('fund-a', ISIN_A, 1000, {
        investedEur: 600,
        units: 10,
        navCurrent: 100,
        lots: [
          { lotId: 'l1', fiscalDate: '2024-01-01', date: '2024-01-01', units: 5, costEur: 200, investedEur: 200, broker: 'MyInvestor' },
          { lotId: 'l2', fiscalDate: '2024-06-01', date: '2024-06-01', units: 5, costEur: 400, investedEur: 400, broker: 'MyInvestor' },
        ],
      }),
      makeFund('fund-b', ISIN_B, 1000, {
        investedEur: 800,
        units: 10,
        navCurrent: 100,
        lots: [
          { lotId: 'b1', fiscalDate: '2023-05-01', date: '2023-05-01', units: 10, costEur: 800, investedEur: 800, broker: 'MyInvestor' },
        ],
      }),
    ],
    sliders: { ...DEFAULT_SLIDERS },
    modeConfig: { ...DEFAULT_MODE_CONFIG, satelliteConfig: undefined },
    telegramConfig: { ...DEFAULT_TELEGRAM_CONFIG },
    rotationDates: {},
    revision: 0,
    operationsLedger: [],
    processedRequests: [],
  } as any;
}

test('Traspaso estimado: mueve los lotes FIFO al fondo destino y conserva el coste', () => {
  const state = makeState();
  const proposal = {
    id: 'prop-1',
    operationType: 'TRASPASO_PARCIAL',
    fromFundId: 'fund-a',
    fromIsin: ISIN_A,
    fromFundName: 'Fondo fund-a',
    fromBroker: 'MyInvestor',
    toFundId: 'fund-b',
    toIsin: ISIN_B,
    toFundName: 'Fondo fund-b',
    toBroker: 'MyInvestor',
    amountEur: 600,
  };
  const res = applyOperationInMemory(state, [], { proposal, mode: 'ESTIMATE' }, NOW);
  const a = res.state.funds.find((f) => f.id === 'fund-a')!;
  const b = res.state.funds.find((f) => f.id === 'fund-b')!;

  // Origen: 6 participaciones vendidas (5 del lote antiguo + 1 del nuevo) por 280 € de coste
  assert.equal(a.currentValueEur, 400);
  assert.equal(a.investedEur, 320);
  assert.equal(a.units, 4);
  assert.equal(a.lots!.length, 1);
  assert.equal(a.lots![0].units, 4);
  assert.equal(a.lots![0].costEur, 320);

  // Destino: recibe 600 € y 6 participaciones con el coste traspasado
  assert.equal(b.currentValueEur, 1600);
  assert.equal(b.investedEur, 1080);
  assert.equal(b.units, 16);
  assert.equal(b.lots!.length, 3);
  assert.equal(res.counterfactuals[0].carriedCostEur, 280);
  assert.equal(res.counterfactuals[0].amountTransferredEur, 600);
  assert.equal(res.counterfactuals[0].lotHistoryIncomplete, false);
  assert.equal(res.state.operationsLedger!.length, 1);

  // Deshacer devuelve la cartera y los lotes al estado original
  const undone = undoOperationInMemory(res.state, res.counterfactuals, res.opId, NOW);
  const a2 = undone.state.funds.find((f) => f.id === 'fund-a')!;
  const b2 = undone.state.funds.find((f) => f.id === 'fund-b')!;
  assert.equal(a2.currentValueEur, 1000);
  assert.equal(a2.investedEur, 600);
  assert.equal(a2.units, 10);
  assert.equal(a2.lots!.length, 2);
  assert.equal(b2.currentValueEur, 1000);
  assert.equal(b2.investedEur, 800);
  assert.equal(b2.units, 10);
  assert.equal(b2.lots!.length, 1);
  assert.equal(undone.counterfactuals.length, 0);
});

test('Traspaso: sin lotes en origen reparte el coste proporcionalmente', () => {
  const state = makeState();
  delete state.funds[0].lots;
  const proposal = {
    id: 'prop-2',
    operationType: 'TRASPASO_PARCIAL',
    fromFundId: 'fund-a',
    fromIsin: ISIN_A,
    fromFundName: 'Fondo fund-a',
    fromBroker: 'MyInvestor',
    toFundId: 'fund-b',
    toIsin: ISIN_B,
    toFundName: 'Fondo fund-b',
    toBroker: 'MyInvestor',
    amountEur: 600,
  };
  const res = applyOperationInMemory(state, [], { proposal, mode: 'ESTIMATE' }, NOW);
  const a = res.state.funds.find((f) => f.id === 'fund-a')!;
  const b = res.state.funds.find((f) => f.id === 'fund-b')!;
  assert.equal(a.investedEur, 240); // 600 € de coste × (400 / 1000) restante
  assert.equal(b.investedEur, 1160); // 800 € previos + 360 € traspasados
  assert.equal(res.counterfactuals[0].carriedCostEur, 360);
  assert.equal(res.counterfactuals[0].lotHistoryIncomplete, true);
});
