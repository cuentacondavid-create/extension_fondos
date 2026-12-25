// ============================================================================
// SRC/ENGINE/CORE.TS · SEED, MOTOR CUANTITATIVO, QUANT Y VALIDACIÓN DE FONDOS
// ============================================================================

export type RiskTier = 'ALTO' | 'MEDIO' | 'BAJO';
export type PortfolioMode = 'CARTERA_SOLO' | 'FONDO_MAS_LIQUIDO';
export type RebalanceBandMode = 'SWEDROE_5_25' | 'FIXED';

export interface BrokerMeta {
  id: string;
  custodyPct: number;
  spanishTaxExempt: boolean;
}

export interface LotRecord {
  lotId: string;
  date: string | null;
  fiscalDate?: string | null;
  entryDate?: string | null;
  units: number;
  buyNav?: number | null;
  costEur?: number;
  investedEur: number;
  feesEur?: number;
  broker?: string;
  sourceIsin?: string | null;
  sourceFundId?: string | null;
  incompleteHistory?: boolean;
}

export interface PriceRow {
  date: string;
  nav?: number;
  close?: number;
  adjClose?: number;
  ms?: number;
}

export interface FundRecord {
  id: string;
  name: string;
  shortName: string;
  isin: string;
  yahooTicker?: string;
  morningstarId?: string;
  gestora?: string;
  region?: string;
  broker: string;
  riskTier: RiskTier;
  terPct: number | null;
  trackingDifferencePct?: number | null;
  investedEur: number;
  currentValueEur: number;
  targetWeightPct?: number;
  cagr3yPct: number;
  return1yPct?: number;
  volatilityPct?: number;
  sharpe3y?: number;
  maxDrawdownPct?: number;
  scoreInicial?: number;
  benchmarkName?: string;
  benchmarkCagr3yPct?: number | null;
  monthlySeries36m?: number[];
  nav_history_daily?: PriceRow[];
  units?: number;
  purchasePrice?: number;
  purchaseCurrency?: string;
  purchaseDate?: string;
  purchaseFxEur?: number;
  navCurrent?: number | null;
  navCurrency?: string | null;
  navDate?: string | null;
  navAgeDays?: number | null;
  quoteSource?: string | null;
  quoteFetchedAt?: string | null;
  quoteWarning?: string | null;
  feeSource?: string | null;
  feeUpdatedAt?: string | null;
  valuationPending?: boolean;
  valuationSource?: string | null;
  valuationConfirmedAt?: string | null;
  valuationReason?: string | null;
  cagrPending?: boolean;
  marketMetricsPending?: boolean;
  candidate?: boolean;
  isETF?: boolean;
  productType?: string;
  income?: string | null;
  traspasable_es?: boolean;
  portfolioBlock?: string;
  custodyFeePct?: number;
  lastSyncError?: string | null;
  lastSyncAttemptAt?: string | null;
  lots?: LotRecord[];
  [key: string]: any;
}

export interface SlidersConfig {
  sliderAltoPct: number;
  sliderMedioVsBajoPct: number;
  driftThresholdPct: number;
}

export interface SatelliteConfig {
  enabled: boolean;
  coreTargetPct: number;
  satelliteTargetPct: number;
  topK: number;
  excludeLastMonthInMomentum: boolean;
  buyIntervalDays: number;
  estimatedSpreadPct: number;
  brokerCommissionEur: number;
  dividendDropThresholdPct: number;
  dividendOverdueFactor: number;
}

export interface VerifiedFundEntry {
  minimum: number;
  at: number;
}

export interface PeriodState {
  month: string;
  remaining: number;
  paid: Record<string, number>;
  monthsLeft: number;
}

export interface ModeConfig {
  mode: PortfolioMode;
  liquidCapitalEur: number;
  targetAltoCount: number;
  targetMedioCount: number;
  confirmationWeeks: number;
  cooldownDays: number;
  rebalanceBandMode: RebalanceBandMode;
  dcaMonths: number;
  targetWeights?: Record<string, number> | null;
  verifiedFunds?: Record<string, VerifiedFundEntry>;
  period?: PeriodState | null;
  periodCash?: number;
  capitalLimitEur?: number;
  expectedReturnPct?: number;
  priorBaseEur?: number;
  horizonYears?: number;
  riskFreePct?: number;
  satelliteConfig?: SatelliteConfig;
}

export interface TelegramConfig {
  botToken?: string;
  chatId?: string;
  enabled: boolean;
  autoSendOnDrift: boolean;
  dailyReports: number;
  driftThresholdPct: number;
  hasBotToken?: boolean;
  hasChatId?: boolean;
}

export interface PortfolioState {
  funds: FundRecord[];
  sliders: SlidersConfig;
  modeConfig: ModeConfig;
  telegramConfig: TelegramConfig;
  weeklyReview?: any;
  rotationDates?: Record<string, number>;
  revision?: number;
  operationsLedger?: any[];
  processedRequests?: Array<{ key: string; opId: string; at: number }>;
}

export const DAY_MS = 86400000;

export const BROKERS_CATALOG: BrokerMeta[] = [
  { id: 'MyInvestor', custodyPct: 0.0, spanishTaxExempt: true },
  { id: 'XTB', custodyPct: 0.0, spanishTaxExempt: false },
  { id: 'Trading 212', custodyPct: 0.0, spanishTaxExempt: false },
  { id: 'DEGIRO', custodyPct: 0.05, spanishTaxExempt: false },
  { id: 'eToro', custodyPct: 0.1, spanishTaxExempt: false },
  { id: 'Interactive Brokers', custodyPct: 0.0, spanishTaxExempt: false },
  { id: 'Trade Republic', custodyPct: 0.0, spanishTaxExempt: false },
  { id: 'Bit2Me', custodyPct: 0.15, spanishTaxExempt: false },
];

export function getBrokerMeta(brokerId?: string): BrokerMeta {
  return (
    BROKERS_CATALOG.find((b) => b.id === brokerId) || {
      id: brokerId || 'Desconocido',
      custodyPct: 0,
      spanishTaxExempt: false,
    }
  );
}

export const DEFAULT_SLIDERS: SlidersConfig = {
  sliderAltoPct: 80,
  sliderMedioVsBajoPct: 100,
  driftThresholdPct: 3.0,
};

export const DEFAULT_SATELLITE_CONFIG: SatelliteConfig = {
  enabled: true,
  coreTargetPct: 85,
  satelliteTargetPct: 15,
  topK: 2,
  excludeLastMonthInMomentum: false,
  buyIntervalDays: 14,
  estimatedSpreadPct: 0.15,
  brokerCommissionEur: 0,
  dividendDropThresholdPct: 10,
  dividendOverdueFactor: 1.6,
};

export const DEFAULT_MODE_CONFIG: ModeConfig = {
  mode: 'CARTERA_SOLO',
  liquidCapitalEur: 5000,
  targetAltoCount: 8,
  confirmationWeeks: 2,
  cooldownDays: 30,
  targetMedioCount: 2,
  rebalanceBandMode: 'SWEDROE_5_25',
  dcaMonths: 1,
  satelliteConfig: DEFAULT_SATELLITE_CONFIG,
};

export const DEFAULT_TELEGRAM_CONFIG: TelegramConfig = {
  botToken: '',
  chatId: '',
  enabled: false,
  autoSendOnDrift: true,
  dailyReports: 1,
  driftThresholdPct: 3.0,
};

export const INITIAL_FUNDS: FundRecord[] = [
  {
    id: 'fund_us500',
    name: 'Vanguard U.S. 500 Stock Index Fund EUR Acc',
    shortName: 'Vanguard U.S. 500 Index',
    isin: 'IE0032126645',
    yahooTicker: '0P00000RQD.F',
    gestora: 'Vanguard',
    region: 'EE.UU. Large Cap',
    broker: 'MyInvestor',
    riskTier: 'ALTO',
    terPct: 0.1,
    trackingDifferencePct: -0.04,
    investedEur: 6800,
    currentValueEur: 8420,
    targetWeightPct: 23.7,
    cagr3yPct: 14.85,
    return1yPct: 22.4,
    volatilityPct: 14.2,
    sharpe3y: 1.18,
    maxDrawdownPct: -11.4,
    scoreInicial: 88,
    benchmarkName: 'S&P 500 Net TR EUR',
    benchmarkCagr3yPct: 14.92,
    purchaseCurrency: 'EUR',
    income: 'Accumulation',
    valuationSource: 'manual',
    monthlySeries36m: [100,103.29,105.9,107.06,106.67,105.4,104.38,104.61,106.57,110.05,114.16,117.7,119.63,119.65,118.39,117.09,116.9,118.45,121.61,125.59,129.27,131.66,132.46,132.13,131.66,132.02,133.64,136.36,139.48,142.2,143.99,144.89,145.5,146.59,148.61,151.49],
  },
  {
    id: 'fund_japan_fidelity',
    name: 'Fidelity MSCI Japan Index Fund P-ACC-EUR',
    shortName: 'Fidelity MSCI Japan',
    isin: 'IE00BYX5N771',
    yahooTicker: '0P0001CLDK.F',
    gestora: 'Fidelity',
    region: 'Japón Renta Variable',
    broker: 'MyInvestor',
    riskTier: 'ALTO',
    terPct: 0.12,
    trackingDifferencePct: -0.09,
    investedEur: 4500,
    currentValueEur: 5540,
    targetWeightPct: 20.6,
    cagr3yPct: 13.6,
    return1yPct: 18.9,
    volatilityPct: 15.1,
    sharpe3y: 1.04,
    maxDrawdownPct: -12.8,
    scoreInicial: 84,
    benchmarkName: 'MSCI Japan NR EUR',
    benchmarkCagr3yPct: 13.72,
    purchaseCurrency: 'EUR',
    income: 'Accumulation',
    valuationSource: 'manual',
    monthlySeries36m: [100,101.28,100.89,99.47,98.16,98.04,99.65,102.82,106.76,110.29,112.32,112.49,111.33,109.98,109.6,110.82,113.55,117.12,120.47,122.72,123.55,123.37,123.07,123.5,125.03,127.46,130.15,132.36,133.69,134.29,134.8,135.94,138.12,141.13,144.27,146.6],
  },
  {
    id: 'fund_global_smallcap',
    name: 'Vanguard Global Small-Cap Index Fund EUR Acc',
    shortName: 'Vanguard Global Small-Cap',
    isin: 'IE00B42W4L06',
    yahooTicker: '0P0000X17I.F',
    gestora: 'Vanguard',
    region: 'Global Small-Cap',
    broker: 'MyInvestor',
    riskTier: 'ALTO',
    terPct: 0.29,
    trackingDifferencePct: -0.15,
    investedEur: 4200,
    currentValueEur: 4980,
    targetWeightPct: 14.6,
    cagr3yPct: 11.4,
    return1yPct: 15.8,
    volatilityPct: 17.6,
    sharpe3y: 0.82,
    maxDrawdownPct: -16.2,
    scoreInicial: 79,
    benchmarkName: 'MSCI World Small Cap NR EUR',
    benchmarkCagr3yPct: 11.55,
    purchaseCurrency: 'EUR',
    income: 'Accumulation',
    valuationSource: 'manual',
    monthlySeries36m: [100,98.08,96.14,95.45,96.68,99.73,103.74,107.45,109.64,109.79,108.41,106.71,105.94,106.79,109.23,112.55,115.7,117.76,118.42,118.12,117.75,118.13,119.6,121.87,124.24,125.94,126.64,126.66,126.77,127.8,130.1,133.38,136.7,138.95,139.4,138.25],
  },
  {
    id: 'fund_emerging_vanguard',
    name: 'Vanguard Emerging Markets Stock Index Fund EUR Acc',
    shortName: 'Vanguard Emerging Markets',
    isin: 'IE0031786696',
    yahooTicker: '0P00000RQC.F',
    gestora: 'Vanguard',
    region: 'Mercados Emergentes',
    broker: 'MyInvestor',
    riskTier: 'ALTO',
    terPct: 0.23,
    trackingDifferencePct: -0.21,
    investedEur: 4100,
    currentValueEur: 4460,
    targetWeightPct: 10.4,
    cagr3yPct: 8.75,
    return1yPct: 11.2,
    volatilityPct: 16.9,
    sharpe3y: 0.64,
    maxDrawdownPct: -18.5,
    scoreInicial: 76,
    benchmarkName: 'MSCI Emerging Markets NR EUR',
    benchmarkCagr3yPct: 8.95,
    purchaseCurrency: 'EUR',
    income: 'Accumulation',
    valuationSource: 'manual',
    monthlySeries36m: [100,98.91,99.64,102.17,105.72,109.1,111.15,111.34,110.08,108.44,107.54,108.06,109.96,112.61,115.11,116.67,117.07,116.74,116.45,116.89,118.26,120.21,122.05,123.1,123.15,122.62,122.34,123.11,125.23,128.34,131.46,133.46,133.59,132.03,129.89,128.61],
  },
  {
    id: 'fund_pacific_ex_japan',
    name: 'Vanguard Pacific ex-Japan Stock Index Fund EUR Acc',
    shortName: 'Vanguard Pacific ex-Japan',
    isin: 'IE0007201266',
    yahooTicker: '0P00000RQ7.F',
    gestora: 'Vanguard',
    region: 'Pacífico ex-Japón (Aus/SG/HK)',
    broker: 'MyInvestor',
    riskTier: 'ALTO',
    terPct: 0.16,
    trackingDifferencePct: -0.14,
    investedEur: 3900,
    currentValueEur: 4210,
    targetWeightPct: 10.7,
    cagr3yPct: 8.2,
    return1yPct: 10.4,
    volatilityPct: 15.8,
    sharpe3y: 0.61,
    maxDrawdownPct: -15.4,
    scoreInicial: 74,
    benchmarkName: 'MSCI Pacific ex Japan NR EUR',
    benchmarkCagr3yPct: 8.34,
    purchaseCurrency: 'EUR',
    income: 'Accumulation',
    valuationSource: 'manual',
    monthlySeries36m: [100,102.03,105.06,108.03,109.92,110.25,109.29,107.95,107.2,107.6,109.13,111.25,113.2,114.35,114.58,114.32,114.25,114.88,116.32,118.16,119.71,120.37,120.02,119.16,118.64,119.24,121.25,124.28,127.36,129.34,129.46,127.85,125.56,123.99,124.26,126.67],
  },
  {
    id: 'fund_msci_world_fidelity',
    name: 'Fidelity MSCI World Index Fund P-ACC-EUR',
    shortName: 'Fidelity MSCI World',
    isin: 'IE00BYX5NX33',
    yahooTicker: '0P0001CLDM.F',
    gestora: 'Fidelity',
    region: 'Global Desarrollados (Core)',
    broker: 'MyInvestor',
    riskTier: 'MEDIO',
    terPct: 0.12,
    trackingDifferencePct: -0.06,
    investedEur: 3400,
    currentValueEur: 4120,
    targetWeightPct: 11.4,
    cagr3yPct: 13.1,
    return1yPct: 19.6,
    volatilityPct: 12.8,
    sharpe3y: 1.14,
    maxDrawdownPct: -10.2,
    scoreInicial: 89,
    benchmarkName: 'MSCI World NR EUR',
    benchmarkCagr3yPct: 13.18,
    purchaseCurrency: 'EUR',
    income: 'Accumulation',
    valuationSource: 'manual',
    monthlySeries36m: [100,102.4,103.52,103.23,102.1,101.14,101.25,102.87,105.83,109.4,112.53,114.31,114.46,113.48,112.39,112.2,113.46,116.08,119.4,122.5,124.58,125.34,125.2,124.95,125.34,126.76,129.03,131.59,133.76,135.17,135.9,136.46,137.5,139.37,141.95,144.67],
  },
  {
    id: 'fund_europe_vanguard',
    name: 'Vanguard European Stock Index Fund EUR Acc',
    shortName: 'Vanguard European Stock',
    isin: 'IE0007987708',
    yahooTicker: '0P00000RQ8.F',
    gestora: 'Vanguard',
    region: 'Europa Desarrollada (Regional)',
    broker: 'MyInvestor',
    riskTier: 'MEDIO',
    terPct: 0.12,
    trackingDifferencePct: -0.05,
    investedEur: 2400,
    currentValueEur: 2790,
    targetWeightPct: 8.6,
    cagr3yPct: 10.45,
    return1yPct: 13.8,
    volatilityPct: 13.1,
    sharpe3y: 0.89,
    maxDrawdownPct: -11.9,
    scoreInicial: 82,
    benchmarkName: 'MSCI Europe NR EUR',
    benchmarkCagr3yPct: 10.5,
    purchaseCurrency: 'EUR',
    income: 'Accumulation',
    valuationSource: 'manual',
    monthlySeries36m: [100,99.65,98.36,97.1,96.83,98.02,100.56,103.78,106.69,108.4,108.56,107.61,106.45,106.04,106.9,108.99,111.75,114.34,116.08,116.71,116.58,116.37,116.72,117.93,119.79,121.78,123.34,124.19,124.49,124.8,125.68,127.45,129.89,132.4,134.17,134.74],
  },
];

export const CANDIDATE_FUNDS: any[] = [
  {
    isin: 'IE00BYX5M476',
    name: 'Fidelity MSCI Emerging Markets Index Fund P-ACC-Euro',
    shortName: 'Fidelity MSCI Emerging Markets',
    gestora: 'Fidelity',
    riskTier: 'ALTO',
    region: 'Mercados emergentes',
    benchmarkName: 'MSCI Emerging Markets NR EUR',
    factsheet: 'https://www.fidelityinternational.com/FILPS/Documents/en/current/ret.en.xx.IE00BYX5M476.pdf',
  },
  {
    isin: 'IE0007286036',
    name: 'Vanguard Japan Stock Index Fund EUR Acc',
    shortName: 'Vanguard Japan Stock Index',
    gestora: 'Vanguard',
    riskTier: 'ALTO',
    region: 'Japón',
    benchmarkName: 'MSCI Japan NR EUR',
    factsheet: 'https://fund-docs.vanguard.com/Japan_Stock_Index_Fund_9113_EUR_EN_SW_INT.pdf',
  },
  {
    isin: 'IE00B18GC888',
    name: 'Vanguard Global Bond Index Fund EUR Hedged Acc',
    shortName: 'Vanguard Global Bond EUR Hedged',
    gestora: 'Vanguard',
    riskTier: 'MEDIO',
    region: 'Renta fija global cubierta a EUR',
    benchmarkName: 'Bloomberg Global Aggregate Float Adjusted and Scaled',
    factsheet: 'https://fund-docs.vanguard.com/Global_Bond_Index_Fund_9197_EUR_ES_INT_IRISH.pdf',
  },
  {
    isin: 'LU1681038243',
    yahooTicker: '0P0001C6C2.F',
    morningstarId: 'F00000ZY6M',
    name: 'Amundi Index Nasdaq-100 AE-C EUR Acc',
    shortName: 'Amundi Nasdaq-100 Index',
    gestora: 'Amundi',
    region: 'EE.UU. Tecnología / Growth',
    riskTier: 'ALTO',
    terPct: 0.23,
    cagr3yPct: 19.4,
    return1yPct: 28.5,
    returnYtdPct: 21.1,
    volatilityPct: 18.4,
    sharpe3y: 1.26,
    maxDrawdownPct: -15.8,
    rsi14: 64,
    trackingDifferencePct: -0.18,
    scoreInicial: 92,
    benchmarkName: 'Nasdaq-100 NR EUR',
    benchmarkCagr3yPct: 19.6,
    lastUpdated: '2026-11-18',
    monthlySeries36m: [100,98.44,98.14,99.85,103.53,108.36,113.01,116.12,117.1,116.38,115.24,115.04,116.57,119.84,124.11,128.25,131.26,132.77,133.27,133.76,135.15,137.77,141.27,144.79,147.46,148.9,149.54,150.43,152.59,156.48,161.69,167,170.91,172.4,171.68,170.22],
  },
  {
    isin: 'IE00BYX5MX67',
    yahooTicker: '0P0001CLDL.F',
    morningstarId: 'F00001075R',
    name: 'Fidelity S&P 500 Index Fund P-ACC-EUR',
    shortName: 'Fidelity S&P 500 Index',
    gestora: 'Fidelity',
    region: 'EE.UU. Large Cap',
    riskTier: 'ALTO',
    terPct: 0.06,
    cagr3yPct: 14.95,
    return1yPct: 22.55,
    returnYtdPct: 16.95,
    volatilityPct: 14.15,
    sharpe3y: 1.2,
    maxDrawdownPct: -11.3,
    rsi14: 61,
    trackingDifferencePct: -0.02,
    scoreInicial: 91,
    benchmarkName: 'S&P 500 Net TR EUR',
    benchmarkCagr3yPct: 14.92,
    lastUpdated: '2026-11-18',
    monthlySeries36m: [100,103.29,105.9,107.07,106.69,105.44,104.43,104.68,106.66,110.14,114.26,117.79,119.73,119.76,118.52,117.23,117.06,118.63,121.79,125.78,129.46,131.87,132.68,132.37,131.92,132.28,133.92,136.65,139.78,142.52,144.31,145.22,145.86,146.95,149,151.89],
  },
  {
    isin: 'IE00B03HD191',
    yahooTicker: '0P00000RQB.F',
    morningstarId: 'F0GBR04SGL',
    name: 'Vanguard Global Stock Index Fund EUR Acc',
    shortName: 'Vanguard Global Stock (MSCI World)',
    gestora: 'Vanguard',
    region: 'Global Desarrollados (Core)',
    riskTier: 'ALTO',
    terPct: 0.18,
    cagr3yPct: 13.05,
    return1yPct: 19.5,
    returnYtdPct: 14.8,
    volatilityPct: 12.85,
    sharpe3y: 1.12,
    maxDrawdownPct: -10.25,
    rsi14: 58,
    trackingDifferencePct: -0.1,
    scoreInicial: 87,
    benchmarkName: 'MSCI World NR EUR',
    benchmarkCagr3yPct: 13.18,
    lastUpdated: '2026-11-18',
    monthlySeries36m: [100,102.4,103.51,103.21,102.07,101.1,101.2,102.82,105.79,109.36,112.49,114.27,114.4,113.41,112.31,112.11,113.36,115.98,119.31,122.41,124.49,125.25,125.1,124.84,125.23,126.64,128.9,131.45,133.63,135.03,135.74,136.3,137.32,139.18,141.76,144.48],
  },
  {
    isin: 'IE00BH65QP47',
    yahooTicker: '0P000101L3.F',
    morningstarId: 'F00000T1HT',
    name: 'Vanguard Global Short-Term Bond Index Fund EUR Hedged Acc',
    shortName: 'Vanguard Global Short-Term Bond',
    gestora: 'Vanguard',
    region: 'Renta Fija Global Corto Plazo (Cubierto EUR)',
    riskTier: 'BAJO',
    terPct: 0.15,
    cagr3yPct: 3.85,
    return1yPct: 4.3,
    returnYtdPct: 3.45,
    volatilityPct: 2.1,
    sharpe3y: 1.35,
    maxDrawdownPct: -1.4,
    rsi14: 51,
    trackingDifferencePct: -0.08,
    scoreInicial: 85,
    benchmarkName: 'Bloomberg Global Aggregate 1-5Y EUR Hedged',
    benchmarkCagr3yPct: 3.92,
    lastUpdated: '2026-11-18',
    monthlySeries36m: [100,100.31,100.84,101.49,102.12,102.6,102.87,102.98,103.04,103.18,103.48,103.93,104.46,104.97,105.38,105.66,105.87,106.11,106.42,106.83,107.3,107.74,108.09,108.32,108.49,108.7,109.04,109.53,110.13,110.73,111.21,111.49,111.58,111.59,111.69,112],
  },
  {
    isin: 'FR0000989626',
    yahooTicker: '0P00000M7V.F',
    morningstarId: 'F0GBR06I2P',
    name: 'Groupama Trésorerie IC EUR Acc',
    shortName: 'Groupama Trésorerie Monetario',
    gestora: 'Groupama',
    region: 'Monetario Euro (€STR + Alpha)',
    riskTier: 'BAJO',
    terPct: 0.11,
    cagr3yPct: 3.62,
    return1yPct: 3.95,
    returnYtdPct: 3.2,
    volatilityPct: 0.35,
    sharpe3y: 2.4,
    maxDrawdownPct: -0.05,
    rsi14: 50,
    trackingDifferencePct: 0.08,
    scoreInicial: 88,
    benchmarkName: '€STR Compuesto Eurozona',
    benchmarkCagr3yPct: 3.54,
    lastUpdated: '2026-11-18',
    monthlySeries36m: [100,100.36,100.7,101.03,101.33,101.61,101.87,102.15,102.46,102.79,103.12,103.46,103.78,104.09,104.38,104.68,105,105.34,105.69,106.02,106.34,106.64,106.93,107.23,107.54,107.89,108.27,108.65,109.01,109.33,109.61,109.88,110.17,110.49,110.86,111.26],
  },
];

export const INITIAL_COUNTERFACTUALS: any[] = [
  {
    id: 'cf_traspaso_1',
    dateExecuted: '2026-04-12',
    fromFundName: 'Vanguard Pacific ex-Japan Stock Index',
    fromIsin: 'IE0007201266',
    toFundName: 'Vanguard U.S. 500 Stock Index',
    toIsin: 'IE0032126645',
    amountTransferredEur: 1800,
    fromReturnSinceTransferPct: 4.2,
    toReturnSinceTransferPct: 11.8,
    actualValueNowEur: 2012.4,
    counterfactualOldFundValueEur: 1875.6,
    netAlphaGeneratedEur: 136.8,
    verdict: 'Traspaso exento de IRPF generó +136,80 € de rentabilidad extra frente a mantener.',
  },
  {
    id: 'cf_traspaso_2',
    dateExecuted: '2026-07-19',
    fromFundName: 'Vanguard Emerging Markets Stock Index',
    fromIsin: 'IE0031786696',
    toFundName: 'Fidelity MSCI Japan Index',
    toIsin: 'IE00BYX5N771',
    amountTransferredEur: 1200,
    fromReturnSinceTransferPct: 3.1,
    toReturnSinceTransferPct: 8.6,
    actualValueNowEur: 1303.2,
    counterfactualOldFundValueEur: 1237.2,
    netAlphaGeneratedEur: 66,
    verdict: 'Rotación táctica 3A sumó +66,00 € adicionales sin tributar por plusvalías.',
  },
];

export interface SatelliteUniverseItem {
  isin: string;
  yahooTicker?: string;
  name: string;
  shortName: string;
  vehicle: 'FONDO' | 'ETF';
  block: 'SATELITE' | 'NUCLEO' | 'REFUGIO';
  themeKey: string;
  themeLabel: string;
  gdeltQuery?: string;
  edgarCiks?: string[];
  secondOrderOf?: string;
  income: string;
  currency: string;
  transferable: boolean;
  equivalentFundIsin: string | null;
}

export const SATELLITE_UNIVERSE: SatelliteUniverseItem[] = [
  {
    isin: 'LU1681038243',
    name: 'Amundi Index Nasdaq-100 AE-C EUR Acc',
    shortName: 'Amundi Nasdaq-100 (Fondo)',
    vehicle: 'FONDO',
    block: 'SATELITE',
    themeKey: 'NASDAQ_100',
    themeLabel: 'EE.UU. Tecnología / Growth',
    gdeltQuery: '"Nasdaq 100" OR "US tech stocks"',
    edgarCiks: ['0000789019', '0001045810'],
    income: 'Accumulation',
    currency: 'EUR',
    transferable: true,
    equivalentFundIsin: 'LU1681038243',
  },
  {
    isin: 'IE00B53SZB19',
    yahooTicker: 'SXRV.DE',
    name: 'iShares Nasdaq 100 UCITS ETF EUR Acc',
    shortName: 'iShares Nasdaq 100 ETF',
    vehicle: 'ETF',
    block: 'SATELITE',
    themeKey: 'NASDAQ_100',
    themeLabel: 'EE.UU. Tecnología / Growth',
    gdeltQuery: '"Nasdaq 100" OR "US tech stocks"',
    edgarCiks: ['0000789019', '0001045810'],
    income: 'Accumulation',
    currency: 'EUR',
    transferable: false,
    equivalentFundIsin: 'LU1681038243',
  },
  {
    isin: 'IE00B4L5Y983',
    yahooTicker: 'IWDA.AS',
    name: 'iShares Core MSCI World UCITS ETF',
    shortName: 'iShares MSCI World ETF',
    vehicle: 'ETF',
    block: 'NUCLEO',
    themeKey: 'MSCI_WORLD',
    themeLabel: 'Global Desarrollados',
    gdeltQuery: '"MSCI World" OR "global equity ETF"',
    income: 'Accumulation',
    currency: 'EUR',
    transferable: false,
    equivalentFundIsin: 'IE00BYX5NX33',
  },
  {
    isin: 'IE00B3RBWM25',
    yahooTicker: 'VWRL.DE',
    name: 'Vanguard FTSE All-World UCITS ETF Dist',
    shortName: 'Vanguard All-World Dist ETF',
    vehicle: 'ETF',
    block: 'NUCLEO',
    themeKey: 'ALL_WORLD_DIST',
    themeLabel: 'Global Reparto Dividendos',
    gdeltQuery: '"FTSE All-World" OR "global dividend ETF"',
    income: 'Distribution',
    currency: 'EUR',
    transferable: false,
    equivalentFundIsin: null,
  },
  {
    isin: 'IE00BM67HT60',
    yahooTicker: 'XDWT.DE',
    name: 'Xtrackers MSCI World Information Technology UCITS ETF',
    shortName: 'Xtrackers World Tech ETF',
    vehicle: 'ETF',
    block: 'SATELITE',
    themeKey: 'WORLD_TECH',
    themeLabel: 'Tecnología Global',
    gdeltQuery: '"artificial intelligence" AND ("data center" OR "semiconductor")',
    edgarCiks: ['0000789019', '0001652044'],
    secondOrderOf: 'AI_CAPEX',
    income: 'Accumulation',
    currency: 'EUR',
    transferable: false,
    equivalentFundIsin: null,
  },
  {
    isin: 'IE00BMC38736',
    yahooTicker: 'VVSM.DE',
    name: 'VanEck Semiconductor UCITS ETF',
    shortName: 'VanEck Semiconductor ETF',
    vehicle: 'ETF',
    block: 'SATELITE',
    themeKey: 'SEMICONDUCTORS',
    themeLabel: 'Semiconductores (2.º orden Capex IA)',
    gdeltQuery: '"semiconductor" OR "AI chips"',
    edgarCiks: ['0001045810', '0000002488'],
    secondOrderOf: 'AI_CAPEX',
    income: 'Accumulation',
    currency: 'EUR',
    transferable: false,
    equivalentFundIsin: null,
  },
  {
    isin: 'IE00BM67HQ30',
    yahooTicker: 'XDWU.DE',
    name: 'Xtrackers MSCI World Utilities UCITS ETF',
    shortName: 'Xtrackers World Utilities ETF',
    vehicle: 'ETF',
    block: 'SATELITE',
    themeKey: 'WORLD_UTILITIES',
    themeLabel: 'Redes Eléctricas y Utilities (2.º orden)',
    gdeltQuery: '"power grid" OR "electric utilities" OR "data center power"',
    edgarCiks: ['0000753308'],
    secondOrderOf: 'GRID_INFRA',
    income: 'Accumulation',
    currency: 'EUR',
    transferable: false,
    equivalentFundIsin: null,
  },
  {
    isin: 'IE00BM67HK77',
    yahooTicker: 'XDWH.DE',
    name: 'Xtrackers MSCI World Health Care UCITS ETF',
    shortName: 'Xtrackers World Health Care ETF',
    vehicle: 'ETF',
    block: 'SATELITE',
    themeKey: 'WORLD_HEALTH',
    themeLabel: 'Salud Global',
    gdeltQuery: '"healthcare sector" OR "biotech ETF"',
    income: 'Accumulation',
    currency: 'EUR',
    transferable: false,
    equivalentFundIsin: null,
  },
  {
    isin: 'IE00BM67HM91',
    yahooTicker: 'XDWE.DE',
    name: 'Xtrackers MSCI World Energy UCITS ETF',
    shortName: 'Xtrackers World Energy ETF',
    vehicle: 'ETF',
    block: 'SATELITE',
    themeKey: 'WORLD_ENERGY',
    themeLabel: 'Energía Global',
    gdeltQuery: '"oil and gas" OR "energy sector ETF"',
    edgarCiks: ['0000034088'],
    income: 'Accumulation',
    currency: 'EUR',
    transferable: false,
    equivalentFundIsin: null,
  },
  {
    isin: 'IE00B579F325',
    yahooTicker: 'SGLD.L',
    name: 'Invesco Physical Gold ETC',
    shortName: 'Invesco Physical Gold ETC',
    vehicle: 'ETF',
    block: 'SATELITE',
    themeKey: 'GOLD',
    themeLabel: 'Oro Físico / Cobertura',
    gdeltQuery: '"gold price" OR "gold ETF"',
    income: 'Accumulation',
    currency: 'USD',
    transferable: false,
    equivalentFundIsin: null,
  },
  {
    isin: 'IE0007987708',
    name: 'Vanguard European Stock Index Fund EUR Acc',
    shortName: 'Vanguard Europa (Fondo)',
    vehicle: 'FONDO',
    block: 'NUCLEO',
    themeKey: 'MSCI_EUROPE',
    themeLabel: 'Europa Desarrollada',
    gdeltQuery: '"European stocks" OR "Eurostoxx"',
    income: 'Accumulation',
    currency: 'EUR',
    transferable: true,
    equivalentFundIsin: 'IE0007987708',
  },
  {
    isin: 'IE0031786696',
    name: 'Vanguard Emerging Markets Stock Index Fund EUR Acc',
    shortName: 'Vanguard Emergentes (Fondo)',
    vehicle: 'FONDO',
    block: 'SATELITE',
    themeKey: 'MSCI_EM',
    themeLabel: 'Mercados Emergentes',
    gdeltQuery: '"emerging markets stocks"',
    income: 'Accumulation',
    currency: 'EUR',
    transferable: true,
    equivalentFundIsin: 'IE0031786696',
  },
  {
    isin: 'FR0000989626',
    name: 'Groupama Trésorerie IC EUR Acc',
    shortName: 'Groupama Monetario (Refugio)',
    vehicle: 'FONDO',
    block: 'REFUGIO',
    themeKey: 'CASH_MONETARIO',
    themeLabel: 'Refugio Monetario €STR',
    income: 'Accumulation',
    currency: 'EUR',
    transferable: true,
    equivalentFundIsin: 'FR0000989626',
  },
];

// ----------------------------------------------------------------------------
// PARSEO, ISIN Y NORMALIZACIÓN (FUND-ONBOARDING)
// ----------------------------------------------------------------------------
export function decimal(raw: unknown): number | null {
  const value = String(raw ?? '')
    .trim()
    .replace(/[\s\u00a0\u202f]/g, '');
  let normalized = value;
  if (/^[+-]?\d{1,3}(?:\.\d{3})+,\d+$/.test(value)) {
    normalized = value.replaceAll('.', '').replace(',', '.');
  } else if (/^[+-]?\d{1,3}(?:,\d{3})+\.\d+$/.test(value)) {
    normalized = value.replaceAll(',', '');
  } else {
    normalized = value.replace(',', '.');
  }
  if (!/^[+-]?(?:\d+(?:\.\d+)?|\.\d+)$/.test(normalized)) return null;
  const result = Number(normalized);
  return Number.isFinite(result) ? result : null;
}

const isinPattern = /^[A-Z]{2}[A-Z0-9]{9}\d$/;
export function normalizeIsin(value: unknown): string | null {
  const isin = String(value ?? '').trim().toUpperCase();
  if (!isinPattern.test(isin)) return null;
  const digits = Array.from(isin, (char) =>
    /[A-Z]/.test(char) ? String(char.charCodeAt(0) - 55) : char,
  ).join('');
  const checksum = [...digits].reverse().reduce((acc, digit, i) => {
    const n = Number(digit) * (i % 2 ? 2 : 1);
    return acc + (n > 9 ? n - 9 : n);
  }, 0);
  return checksum % 10 === 0 ? isin : null;
}

export const mismatchedTickers = new Set<string>([
  '0P00000RQD.F',
  '0P0001CLDK.F',
  '0P0001CLDM.F',
  '0P00000RQC.F',
  '0P00000RQ7.F',
  '0P00000RQ8.F',
  '0P00000RQB.F',
  '0P00000M7V.F',
  '0P0001CLDL.F',
]);

export const finite = Number.isFinite;
const round = (x: number) => (finite(x) ? +x.toFixed(4) : null);
const round2 = (x: number) => (finite(x) ? Math.round(x * 100) / 100 : null);
const sumArr = (list: number[]) => list.reduce((s, n) => s + n, 0);
const meanArr = (a: number[]) => sumArr(a) / a.length;
const sdArr = (a: number[]) => {
  const m = meanArr(a);
  return Math.sqrt(sumArr(a.map((v) => (v - m) ** 2)) / (a.length - 1));
};

export const madridDate = (date: Date = new Date()): string =>
  date.toLocaleDateString('sv-SE', { timeZone: 'Europe/Madrid' });

export const isValidIsoDate = (date: unknown): date is string =>
  typeof date === 'string' &&
  /^\d{4}-\d\d-\d\d$/.test(date) &&
  finite(Date.parse(`${date}T00:00:00Z`)) &&
  new Date(`${date}T00:00:00Z`).toISOString().slice(0, 10) === date;

export const isHedgedText = (text: unknown): boolean =>
  /\b(?:hedged|hdg|cubiert[oa])\b/i.test(String(text || ''));

export const isEtfProduct = (fund: any = {}, productMeta: any = {}): boolean =>
  Boolean(fund.isETF) ||
  /ETF|COTIZAD/i.test(String(productMeta.tipo_producto || '')) ||
  /\bETF\b/i.test(String(fund.name || '')) ||
  /ETF/i.test(String(fund.productType || ''));

export function quotePatch(fund: FundRecord, data: any, now = Date.now()): Record<string, any> {
  const patch: Record<string, any> = {};
  const warnings: string[] = [];
  const expectedCurrency = fund.purchaseCurrency || 'EUR';
  const isinMatches = !data?.isin || !fund?.isin || data.isin === fund.isin;
  const hedgedMatches = !data?.name || !fund?.name || isHedgedText(data.name) === isHedgedText(fund.name);
  const incomeMatches = !data?.income || data.income === 'Accumulation' || !fund.income || fund.income === data.income;

  if (!isinMatches) warnings.push(`ISIN distinto (${data.isin} frente a ${fund.isin})`);
  if (!hedgedMatches) warnings.push('Cobertura distinta entre ficha y posición');
  if (data?.income && data.income !== 'Accumulation' && (!fund.income || fund.income === 'Accumulation')) {
    warnings.push('La ficha consultada no corresponde a clase de acumulación');
  }

  const todayStr = madridDate(new Date(now));
  const validDate = isValidIsoDate(data?.navDate) && data.navDate <= todayStr;
  if (data?.navDate && !validDate) warnings.push(`Fecha de valoración inválida o futura (${data.navDate})`);
  if (data?.navCurrency && data.navCurrency !== expectedCurrency) {
    warnings.push(`Divisa distinta (${data.navCurrency} frente a ${expectedCurrency})`);
  }

  if (
    isinMatches &&
    hedgedMatches &&
    incomeMatches &&
    data?.navCurrent > 0 &&
    validDate &&
    data.navDate >= (fund.navDate || '') &&
    data.navCurrency === expectedCurrency
  ) {
    Object.assign(patch, {
      navCurrent: data.navCurrent,
      navDate: data.navDate,
      navCurrency: data.navCurrency,
      quoteSource: data.quoteSource || fund.quoteSource || null,
      quoteFetchedAt: data.fetchedAt || new Date(now).toISOString(),
    });
    if (data.navCurrency === 'EUR' && (fund.units || 0) > 0 && fund.valuationSource !== 'manual') {
      patch.currentValueEur = Math.round((fund.units || 0) * data.navCurrent * 100) / 100;
      patch.valuationPending = false;
    }
  }
  if (isinMatches && hedgedMatches && data?.terPct != null && (fund.terPct == null || ['Morningstar', 'Financial Times'].includes(fund.feeSource || ''))) {
    Object.assign(patch, {
      terPct: data.terPct,
      feeSource: data.feeSource,
      feeUpdatedAt: data.fetchedAt || new Date(now).toISOString(),
    });
  }
  if (isinMatches && hedgedMatches && data?.cagr3yPct != null) {
    Object.assign(patch, { cagr3yPct: data.cagr3yPct, cagrPending: false });
  }
  if (isinMatches && hedgedMatches && data?.return1yPct != null) {
    patch.return1yPct = data.return1yPct;
  }
  if (warnings.length) patch.quoteWarning = warnings.join(' · ');
  else if (Object.keys(patch).length) patch.quoteWarning = null;
  return patch;
}

export function validateFundValuation(fund: FundRecord, now = Date.now()): FundRecord {
  if (fund.valuationSource === 'manual') {
    const validManual = Number.isFinite(fund.currentValueEur) && fund.currentValueEur >= 0;
    return {
      ...fund,
      valuationPending: !validManual,
      valuationReason: validManual
        ? `Confirmada manualmente${fund.valuationConfirmedAt ? ' (' + madridDate(new Date(fund.valuationConfirmedAt)) + ')' : ''}`
        : 'Valoración manual inválida',
      navAgeDays: null,
    };
  }
  if (fund.valuationPending === true) {
    return {
      ...fund,
      valuationPending: true,
      valuationReason:
        fund.valuationReason ||
        ((fund.purchaseCurrency ?? 'EUR') !== 'EUR'
          ? 'Compra en otra divisa sin valoración en EUR confirmada'
          : 'Valoración automática pendiente'),
      navAgeDays: null,
    };
  }
  if (!fund.navDate) {
    return { ...fund, valuationPending: true, valuationReason: 'Falta fecha de valoración (navDate)', navAgeDays: null };
  }
  if (!isValidIsoDate(fund.navDate)) {
    return { ...fund, valuationPending: true, valuationReason: `Fecha de valoración inválida (${fund.navDate})`, navAgeDays: null };
  }
  const todayStr = madridDate(new Date(now));
  const todayDayMs = Date.parse(`${todayStr}T00:00:00Z`);
  const navDayMs = Date.parse(`${fund.navDate}T00:00:00Z`);
  const ageDays = Math.round((todayDayMs - navDayMs) / DAY_MS);
  if (ageDays < 0) {
    return { ...fund, valuationPending: true, valuationReason: `Fecha de valoración futura (${fund.navDate})`, navAgeDays: ageDays };
  }
  if (ageDays > 8) {
    return { ...fund, valuationPending: true, valuationReason: `Cotización con ${ageDays} días (> 8 días)`, navAgeDays: ageDays };
  }
  return {
    ...fund,
    valuationPending: false,
    valuationReason: `Cotización vigente (${fund.navDate}, ${ageDays} d)`,
    navAgeDays: ageDays,
  };
}

// ----------------------------------------------------------------------------
// MOTOR CUANTITATIVO (MATH ENGINE)
// ----------------------------------------------------------------------------
export function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

export function computeTierWeightsFromSliders(sliderAltoPct: number, sliderMedioVsBajoPct: number): Record<RiskTier, number> {
  const alto = clamp(Math.round(Number(sliderAltoPct) || 0), 0, 100);
  const remainder = 100 - alto;
  const medio = Math.round((remainder * clamp(Number(sliderMedioVsBajoPct) || 0, 0, 100)) / 100);
  const bajo = Math.max(0, remainder - medio);
  return { ALTO: alto, MEDIO: medio, BAJO: bajo };
}

export function calculateSpanishIrpfTax(latentGainEur: number, priorBaseEur = 0): number {
  if (!(latentGainEur > 0)) return 0;
  let remaining = latentGainEur;
  let skip = Math.max(0, Number(priorBaseEur) || 0);
  let tax = 0;
  const brackets = [
    { limit: 6000, rate: 0.19 },
    { limit: 44000, rate: 0.21 },
    { limit: 150000, rate: 0.23 },
    { limit: 100000, rate: 0.27 },
    { limit: Infinity, rate: 0.3 },
  ];
  for (const b of brackets) {
    if (remaining <= 0) break;
    const avail = Math.max(0, b.limit - skip);
    skip = Math.max(0, skip - b.limit);
    const taxable = Math.min(remaining, avail);
    tax += taxable * b.rate;
    remaining -= taxable;
  }
  return Math.round(tax * 100) / 100;
}

export function calculateSpanishIrpfSaved(
  latentGainEur: number,
  brokerId: string,
  isTaxExempt: boolean | null = null,
  priorBaseEur = 0,
): number {
  const exempt = isTaxExempt === true && getBrokerMeta(brokerId).spanishTaxExempt;
  return exempt ? calculateSpanishIrpfTax(latentGainEur, priorBaseEur) : 0;
}

export function estimateFifoSaleTax(fund: any, amountEur: number, priorBaseEur = 0) {
  const val = Math.max(0, Number(fund?.currentValueEur) || 0);
  const amt = Math.min(val, Math.max(0, Number(amountEur) || 0));
  if (!(amt > 0) || !(val > 0)) return { fifoCostEur: 0, fifoGainEur: 0, taxEur: 0, effectiveTaxRatePct: 0, fifoUsed: false };
  const validLots = Array.isArray(fund?.lots) ? fund.lots.filter((l: any) => Number(l?.units) > 0 && Number(l?.costEur ?? l?.investedEur) >= 0) : [];
  let fifoCostEur = 0;
  let fifoUsed = false;
  if (validLots.length) {
    const sorted = [...validLots].sort((a, b) => String(a.fiscalDate || a.date || '9999-99-99').localeCompare(String(b.fiscalDate || b.date || '9999-99-99')));
    const sumUnits = sorted.reduce((s, l) => s + Number(l.units), 0);
    const totalUnits = Number(fund.units) > 0 ? Math.max(Number(fund.units), sumUnits) : sumUnits;
    let remUnits = totalUnits * (amt / val);
    if (remUnits > 0 && sumUnits >= remUnits - 1e-4) {
      fifoUsed = true;
      for (const l of sorted) {
        if (remUnits <= 1e-8) break;
        const u = Number(l.units);
        const take = Math.min(u, remUnits);
        fifoCostEur += Number(l.costEur ?? l.investedEur ?? 0) * (take / u);
        remUnits -= take;
      }
    }
  }
  if (!fifoUsed) fifoCostEur = Math.max(0, Number(fund?.investedEur) || 0) * (amt / val);
  fifoCostEur = Math.round(fifoCostEur * 100) / 100;
  const fifoGainEur = Math.round(Math.max(0, amt - fifoCostEur) * 100) / 100;
  const taxEur = calculateSpanishIrpfTax(fifoGainEur, priorBaseEur);
  const effectiveTaxRatePct = Math.round((taxEur / amt) * 10000) / 100;
  return { fifoCostEur, fifoGainEur, taxEur, effectiveTaxRatePct, fifoUsed };
}

export function evaluateSwedroe525Band(currentWeightPct: number, targetWeightPct: number) {
  const safeTarget = Math.max(0, Number(targetWeightPct) || 0);
  const tolerancePct = Math.min(5, safeTarget * 0.25);
  const triggered = Math.abs(currentWeightPct - safeTarget) > tolerancePct + 1e-10;
  return { tolerancePct, triggered };
}

export function estimateOutOfMarketDragEur(
  amountEur: number,
  fromGestora: string | undefined,
  toGestora: string | undefined,
  targetCagrPct: number | null | undefined,
  isCash: boolean,
): number {
  if (isCash || amountEur <= 0) return 0;
  const gFrom = String(fromGestora || '').toLowerCase();
  const gTo = String(toGestora || '').toLowerCase();
  const daysOut = gFrom && gTo && gFrom === gTo ? 1 : 4.5;
  const g = clamp(Number(targetCagrPct ?? 8) / 100, -0.35, 0.25);
  const transit = Math.max(0, amountEur * Math.expm1(Math.log1p(g) * (daysOut / 252)));
  const isharesLegs = (gFrom === 'ishares' ? 1 : 0) + (gTo === 'ishares' ? 1 : 0);
  const swing = amountEur * 0.0012 * isharesLegs;
  return Math.round((transit + swing) * 100) / 100;
}

export function computeCompositeQualityMomentumScore(fund: FundRecord): number {
  const num = (v: unknown, fb: number) => (v != null && Number.isFinite(Number(v)) ? Number(v) : fb);
  const pendingRisk = Boolean(fund.marketMetricsPending || (fund.sharpe3y === 0 && fund.volatilityPct === 0 && fund.maxDrawdownPct === 0));
  const cagr3y = fund.cagrPending ? 7 : num(fund.cagr3yPct, 0);
  const ret1y = fund.cagrPending ? cagr3y : num(fund.return1yPct, cagr3y);
  const sharpe = pendingRisk ? 0.8 : num(fund.sharpe3y, 0.8);
  const dd = pendingRisk ? -14 : num(fund.maxDrawdownPct, -14);
  const ter = num(fund.terPct, 0.15);
  const td = fund.trackingDifferencePct != null && Number.isFinite(Number(fund.trackingDifferencePct)) ? Number(fund.trackingDifferencePct) : null;
  const effCost = Math.max(0, (td != null ? Math.max(ter, -td) : ter) + Math.max(0, Number(getBrokerMeta(fund.broker).custodyPct) || 0));

  const cagr3yScore = clamp(30 + cagr3y * 3.5, 0, 100);
  const ret1yScore = clamp(30 + ret1y * 2.5, 0, 100);
  const riskAdjScore = clamp(sharpe * 55 - Math.max(0, Math.abs(dd) - 10) * 1.5, 0, 100);
  const feeScore = clamp(100 - effCost * 200, 15, 100);
  return Math.round((0.45 * cagr3yScore + 0.2 * ret1yScore + 0.25 * riskAdjScore + 0.1 * feeScore) * 10) / 10;
}

export function calculateFeeProjection(
  currentValueEur: number,
  terPct: number | null | undefined,
  brokerId: string,
  expectedCagrPct: number | null | undefined,
  trackingDifferencePct: number | null = null,
  benchmarkCagrPct: number | null = null,
) {
  const meta = getBrokerMeta(brokerId);
  const custody = Math.max(0, Number(meta.custodyPct) || 0);
  const feePending = terPct == null || !Number.isFinite(Number(terPct));
  if (feePending) {
    return {
      feePending: true,
      totalAnnualRatePct: custody > 0 ? Math.round(custody * 100) / 100 : null,
      fee1yEur: null as number | null,
      fee3yEur: null as number | null,
      fee5yEur: null as number | null,
      fee10yEur: null as number | null,
      compoundLoss10yEur: null as number | null,
    };
  }
  const ter = Math.max(0, Number(terPct));
  const tdLag = trackingDifferencePct != null && Number(trackingDifferencePct) < 0 ? Math.abs(Number(trackingDifferencePct)) : 0;
  const totalRatePct = Math.max(ter, tdLag) + custody;
  const r = clamp(totalRatePct / 100, 0, 0.99);
  const gNav = clamp(
    (expectedCagrPct != null && Number.isFinite(Number(expectedCagrPct)) ? Number(expectedCagrPct) : 8) / 100,
    -0.35,
    0.25,
  );
  const g =
    benchmarkCagrPct != null && Number.isFinite(Number(benchmarkCagrPct))
      ? clamp(Number(benchmarkCagrPct) / 100, -0.35, 0.25)
      : clamp((1 + gNav) / Math.max(0.01, 1 - ter / 100) - 1, -0.35, 0.3);

  const acc = (years: number) => {
    let sum = 0;
    const netF = (1 + g) * (1 - r);
    for (let t = 0; t < years; t++) sum += currentValueEur * Math.pow(netF, t) * (1 + g) * r;
    return Math.round(sum * 100) / 100;
  };
  const gross10 = currentValueEur * Math.pow(1 + g, 10);
  const net10 = currentValueEur * Math.pow((1 + g) * (1 - r), 10);

  return {
    feePending: false,
    totalAnnualRatePct: Math.round(totalRatePct * 100) / 100,
    fee1yEur: acc(1),
    fee3yEur: acc(3),
    fee5yEur: acc(5),
    fee10yEur: acc(10),
    compoundLoss10yEur: Math.round((gross10 - net10) * 100) / 100,
  };
}

export function apportion(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!sum) return weights.map(() => 0);
  const raw = weights.map((w) => (total * w) / sum);
  const amounts = raw.map(Math.floor);
  const left = total - amounts.reduce((a, b) => a + b, 0);
  const order = raw.map((v, i) => ({ i, fraction: v % 1 })).sort((a, b) => b.fraction - a.fraction);
  for (const { i } of order.slice(0, left)) amounts[i]++;
  return amounts;
}

export function computeTargetWeightsForFunds(
  funds: FundRecord[],
  sliders: SlidersConfig,
  modeConfig: ModeConfig,
): Map<string, number> {
  const tiers = computeTierWeightsFromSliders(sliders.sliderAltoPct, sliders.sliderMedioVsBajoPct);
  const byTier: Record<RiskTier, FundRecord[]> = { ALTO: [], MEDIO: [], BAJO: [] };
  funds.forEach((f) => {
    const t: RiskTier = f.riskTier === 'MEDIO' || f.riskTier === 'BAJO' ? f.riskTier : 'ALTO';
    byTier[t].push(f);
  });

  const manual = modeConfig.targetWeights;
  if (manual) {
    if (
      funds.some((f) => !Number.isFinite(manual[f.id]) || manual[f.id] < 0) ||
      Math.abs(funds.reduce((v, f) => v + manual[f.id], 0) - 100) > 1e-8
    ) {
      throw new Error('Los pesos deben sumar el 100 %.');
    }
    return new Map(funds.map((f) => [f.id, manual[f.id]]));
  }
  const weights = new Map<string, number>(funds.map((f) => [f.id, 0]));
  const limits: Record<RiskTier, number> = {
    ALTO: modeConfig.targetAltoCount ?? 5,
    MEDIO: modeConfig.targetMedioCount ?? 2,
    BAJO: Infinity,
  };
  for (const tier of ['ALTO', 'MEDIO', 'BAJO'] as RiskTier[]) {
    const list = byTier[tier];
    const selected = list
      .map((f) => ({ id: f.id, score: Math.max(10, computeCompositeQualityMomentumScore(f)) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, limits[tier]);
    const bps = apportion(tiers[tier] * 100, selected.map((f) => f.score));
    selected.forEach((f, i) => weights.set(f.id, bps[i] / 100));
  }
  return weights;
}

export function analyzePortfolioPositions(funds: FundRecord[], sliders: SlidersConfig, modeConfig: ModeConfig) {
  const totalPortfolioEur = funds.reduce((s, f) => s + Number(f.currentValueEur || 0), 0);
  const liquidEur = modeConfig.mode === 'FONDO_MAS_LIQUIDO' ? Math.max(0, Number(modeConfig.liquidCapitalEur || 0)) : 0;
  const targetCapitalEur = totalPortfolioEur + (modeConfig.periodCash ?? liquidEur);
  const targetWeights = computeTargetWeightsForFunds(funds, sliders, modeConfig);
  const topByTier = (t: RiskTier) => {
    const p = funds
      .filter((f) => (f.riskTier || 'ALTO') === t && !f.cagrPending)
      .sort((a, b) => b.cagr3yPct - a.cagr3yPct)
      .slice(0, 3);
    return p.length ? p.reduce((s, f) => s + Number(f.cagr3yPct || 0), 0) / p.length : 0;
  };
  const tierTopAvg: Record<RiskTier, number> = { ALTO: topByTier('ALTO'), MEDIO: topByTier('MEDIO'), BAJO: topByTier('BAJO') };
  const threshold = Number(sliders.driftThresholdPct || 3.0);

  return funds.map((position) => {
    const rawWeightPct = (Math.max(0, Number(position.currentValueEur) || 0) / (totalPortfolioEur || 1)) * 100;
    const currentWeightPct = Math.round(rawWeightPct * 10) / 10;
    const targetWeightPct = targetWeights.get(position.id) ?? 0;
    const rawDriftPct = rawWeightPct - targetWeightPct;
    const driftPct = Math.round(rawDriftPct * 10) / 10;
    const targetEur = (targetWeightPct / 100) * targetCapitalEur;
    const driftEur = Math.round((targetEur - position.currentValueEur) * 100) / 100;
    const pnlEur = Math.round((position.currentValueEur - position.investedEur) * 100) / 100;
    const pnlPct = position.investedEur > 0 ? Math.round((pnlEur / position.investedEur) * 1000) / 10 : 0;
    const fees = calculateFeeProjection(
      position.currentValueEur,
      position.terPct,
      position.broker,
      position.cagr3yPct,
      position.trackingDifferencePct ?? null,
      position.benchmarkCagr3yPct ?? null,
    );
    const qmScore = computeCompositeQualityMomentumScore(position);
    const isExcessSlot = targetWeightPct === 0 && position.currentValueEur > 0;
    const useSwedroe = modeConfig.rebalanceBandMode !== 'FIXED';
    const swedroe = evaluateSwedroe525Band(rawWeightPct, targetWeightPct);
    const needsRebalance = isExcessSlot || (useSwedroe ? swedroe.triggered : Math.abs(rawDriftPct) >= threshold);

    const feeRate = fees.totalAnnualRatePct ?? 0.2;
    const bogScore = Math.round(
      clamp(74 + (!fees.feePending && feeRate <= 0.15 ? 6 : 0) + clamp((position.sharpe3y || 0) * 16, 0, 18) - Math.min(35, Math.abs(driftPct) * 5.5), 18, 97),
    );
    const bogLabel = isExcessSlot
      ? 'Objetivo 0 % en el reparto actual'
      : !needsRebalance
        ? 'Mantener'
        : driftPct > 0
          ? 'Reequilibrar Exceso'
          : 'Aportar / Recibir';

    const cagrGap = Math.round(((tierTopAvg[position.riskTier || 'ALTO'] ?? 0) - position.cagr3yPct) * 100) / 100;
    const momScore = Math.round(clamp(qmScore - (isExcessSlot ? 18 : 0) - Math.max(0, cagrGap * 1.4), 15, 98));
    const momLabel = isExcessSlot
      ? 'Objetivo 0 % en el reparto actual'
      : position.riskTier === 'ALTO' && cagrGap >= 4.0 && position.cagr3yPct < 10.5
        ? 'Traspaso Parcial'
        : position.riskTier === 'ALTO' && position.cagr3yPct >= 13.0 && driftEur > 250
          ? 'Líder Momentum'
          : 'Mantener';
    const diff = momScore - bogScore;
    const bogDir = needsRebalance ? -Math.sign(rawDriftPct) : 0;
    const momDir = isExcessSlot || momLabel.includes('Traspaso') ? -1 : momLabel.includes('Líder') ? 1 : 0;
    const consensusLevel = bogDir * momDir < 0 || Math.abs(diff) >= 18 ? 'DIVERGENTE' : bogDir === momDir && Math.abs(diff) <= 12 ? 'ALTO' : 'MEDIO';

    return {
      position,
      currentWeightPct,
      targetWeightPct,
      driftPct,
      driftEur,
      pnlEur,
      pnlPct,
      fees,
      qmScore,
      isExcessSlot,
      needsRebalance,
      scoreAhora: Math.round((bogScore + momScore) / 2),
      original: { score: bogScore, actionLabel: bogLabel },
      tactica: { score: momScore, actionLabel: momLabel },
      comparativa: { consensusLevel, scoreDiffText: diff > 0 ? '+' + diff : String(diff) },
    };
  });
}

export function calculateGlobalSummary(analyzed: any[], sliders: SlidersConfig, modeConfig: ModeConfig) {
  const totalCurrentValueEur = Math.round(analyzed.reduce((s, a) => s + a.position.currentValueEur, 0) * 100) / 100;
  const totalInvestedEur = Math.round(analyzed.reduce((s, a) => s + a.position.investedEur, 0) * 100) / 100;
  const liquidCapitalEur = modeConfig.mode === 'FONDO_MAS_LIQUIDO' ? Math.max(0, Number(modeConfig.liquidCapitalEur || 0)) : 0;
  const totalCapitalWithLiquidEur = Math.round((totalCurrentValueEur + liquidCapitalEur) * 100) / 100;
  const totalPnlEur = Math.round((totalCurrentValueEur - totalInvestedEur) * 100) / 100;
  const totalPnlPct = totalInvestedEur > 0 ? Math.round((totalPnlEur / totalInvestedEur) * 10000) / 100 : 0;
  const denom = Math.max(1, totalCurrentValueEur);

  let weightedCagr3yPct = 0;
  let weightedTerPct = 0;
  let cagrCapital = 0;
  let feeCapital = 0;
  let totalFees1yEur = 0;
  let totalFees3yEur = 0;
  let totalFees10yEur = 0;
  let totalCompoundFeeDrag10yEur = 0;
  let knownFeeFundCount = 0;
  let rebalanceAlertCount = 0;
  let maxAbsDriftPct = 0;
  const tierEur: Record<RiskTier, number> = { ALTO: 0, MEDIO: 0, BAJO: 0 };
  const actualFundCounts: Record<RiskTier, number> = { ALTO: 0, MEDIO: 0, BAJO: 0 };

  analyzed.forEach((a) => {
    const p: FundRecord = a.position;
    const w = p.currentValueEur / denom;
    if (!p.cagrPending) {
      weightedCagr3yPct += p.cagr3yPct * w;
      cagrCapital += w;
    }
    if (!a.fees.feePending) {
      weightedTerPct += a.fees.totalAnnualRatePct * w;
      feeCapital += w;
      totalFees1yEur += a.fees.fee1yEur;
      totalFees3yEur += a.fees.fee3yEur;
      totalFees10yEur += a.fees.fee10yEur;
      totalCompoundFeeDrag10yEur += a.fees.compoundLoss10yEur;
      knownFeeFundCount++;
    }
    if (a.needsRebalance) rebalanceAlertCount++;
    if (Math.abs(a.driftPct) > maxAbsDriftPct) maxAbsDriftPct = Math.abs(a.driftPct);
    tierEur[p.riskTier] = (tierEur[p.riskTier] || 0) + p.currentValueEur;
    if (p.currentValueEur > 1) actualFundCounts[p.riskTier] = (actualFundCounts[p.riskTier] || 0) + 1;
  });

  const feesIncomplete = analyzed.some(({ position }) => position.terPct == null);
  return {
    totalCurrentValueEur,
    totalInvestedEur,
    liquidCapitalEur,
    totalCapitalWithLiquidEur,
    totalPnlEur,
    totalPnlPct,
    cagrFundCount: analyzed.filter((a) => a.position.currentValueEur > 0 && !a.position.cagrPending).length,
    weightedCagr3yPct: Math.round((weightedCagr3yPct / (cagrCapital || 1)) * 100) / 100,
    weightedTerPct: feeCapital > 0 ? Math.round((weightedTerPct / feeCapital) * 100) / 100 : null,
    feesIncomplete,
    knownFeeFundCount,
    totalFeeFundCount: analyzed.length,
    totalFees1yEur: knownFeeFundCount > 0 ? Math.round(totalFees1yEur) : null,
    totalFees3yEur: knownFeeFundCount > 0 ? Math.round(totalFees3yEur) : null,
    totalFees10yEur: knownFeeFundCount > 0 ? Math.round(totalFees10yEur) : null,
    totalCompoundFeeDrag10yEur: knownFeeFundCount > 0 ? Math.round(totalCompoundFeeDrag10yEur) : null,
    rebalanceAlertCount,
    maxAbsDriftPct: Math.round(maxAbsDriftPct * 10) / 10,
    actualFundCounts,
    actualTierWeights: (() => {
      const a = Math.round((tierEur.ALTO / denom) * 100);
      const m = Math.round((tierEur.MEDIO / denom) * 100);
      return totalCurrentValueEur > 0 ? { ALTO: a, MEDIO: m, BAJO: Math.max(0, 100 - a - m) } : { ALTO: 0, MEDIO: 0, BAJO: 0 };
    })(),
    targetTierWeights: computeTierWeightsFromSliders(sliders.sliderAltoPct, sliders.sliderMedioVsBajoPct),
  };
}

export function computeRegionalExposureXRay(analyzed: any[]) {
  const total = Math.max(1, analyzed.reduce((s, a) => s + Math.max(0, a.position.currentValueEur), 0));
  const b = { us: 0, eu: 0, jp: 0, em: 0, pac: 0, rf: 0 };
  for (const a of analyzed) {
    const v = Math.max(0, a.position.currentValueEur);
    const txt = (a.position.name + ' ' + (a.position.region || '')).toLowerCase();
    if (a.position.riskTier === 'BAJO' || txt.includes('monetario') || txt.includes('bond')) b.rf += v;
    else if (txt.includes('all-world') || txt.includes('acwi')) { b.us += v * 0.62; b.eu += v * 0.15; b.jp += v * 0.06; b.pac += v * 0.06; b.em += v * 0.11; }
    else if (txt.includes('small') && txt.includes('europ')) b.eu += v;
    else if (txt.includes('small') && (txt.includes('u.s.') || txt.includes('russell'))) b.us += v;
    else if (txt.includes('small')) { b.us += v * 0.62; b.eu += v * 0.15; b.jp += v * 0.12; b.pac += v * 0.11; }
    else if (txt.includes('world')) { b.us += v * 0.7; b.eu += v * 0.16; b.jp += v * 0.06; b.pac += v * 0.08; }
    else if (txt.includes('500') || txt.includes('u.s.') || txt.includes('nasdaq')) b.us += v;
    else if (txt.includes('emerg')) b.em += v;
    else if (txt.includes('pacific')) b.pac += v;
    else if (txt.includes('japan')) b.jp += v;
    else if (txt.includes('europ')) b.eu += v;
    else { b.us += v * 0.65; b.eu += v * 0.2; b.jp += v * 0.15; }
  }
  const row = (region: string, eur: number, cap: number) => {
    const pct = Math.round((eur / total) * 1000) / 10;
    return { region, pct, eur: Math.round(eur), cap, status: pct > cap + 12 ? 'EXCESO' : pct > cap ? 'ALTO' : 'OK' };
  };
  return [
    row('EE.UU.', b.us, 55),
    row('Europa', b.eu, 25),
    row('Japón', b.jp, 12),
    row('Emergentes', b.em, 15),
    row('Pacífico', b.pac, 12),
    row('RF / Monetario', b.rf, 40),
  ];
}

export function computeWithdrawalPlan4Pct(totalEur: number, ratePct: number, analyzed: any[]) {
  const annualEur = Math.round((totalEur * ratePct) / 100);
  const ranked = [...analyzed]
    .map((a) => ({ a, tax: estimateFifoSaleTax(a.position, Math.min(Math.max(0, a.position.currentValueEur || 0), Math.max(1, annualEur))) }))
    .sort((x, y) => y.a.driftPct * 2 - y.tax.effectiveTaxRatePct * 0.6 - (x.a.driftPct * 2 - x.tax.effectiveTaxRatePct * 0.6))
    .slice(0, 3);
  return {
    annualEur,
    monthlyEur: Math.round(annualEur / 12),
    order: ranked.map(({ a, tax }) => ({
      name: a.position.shortName,
      irpfEstPct: Math.round(tax.effectiveTaxRatePct * 10) / 10,
    })),
  };
}

export function generateIpsMarkdown(summary: any, analyzed: any[], mc: ModeConfig, sl: SlidersConfig): string {
  return `# IPS Bogleheads España (${new Date().toISOString().slice(0, 10)})
- Capital Total: ${summary.totalCapitalWithLiquidEur} € · Modo: ${mc.mode} · DCA: ${mc.dcaMonths || 1}m
- Asignación: Alto ${summary.targetTierWeights.ALTO}% (máx ${mc.targetAltoCount}) · Medio ${summary.targetTierWeights.MEDIO}% (máx ${mc.targetMedioCount}) · Bajo ${summary.targetTierWeights.BAJO}%
- Banda Reequilibrio: ${mc.rebalanceBandMode || 'SWEDROE_5_25'} · Sliders: ${sl.sliderAltoPct}/${sl.sliderMedioVsBajoPct}
- Regla Divisa: RV EUR sin cubrir · RF siempre EUR Hedged · Comprobar el plazo de traspaso con el bróker
${analyzed.map((a) => `- ${a.position.shortName} (${a.position.isin}): Obj ${a.targetWeightPct}% · TER ${a.position.terPct ?? 'Pendiente'}%`).join('\n')}`;
}

// ----------------------------------------------------------------------------
// MOTOR QUANT (ELEGIBILIDAD FISCAL, TD/TE, CATÁLOGO, TWR/XIRR, DIAGNÓSTICOS)
// ----------------------------------------------------------------------------
export const indexId = (name: unknown): string =>
  String(name || '')
    .toUpperCase()
    .replace(/S&P/g, 'SP')
    .replace(/[^A-Z0-9]+/g, ' ')
    .replace(/\bNET (TOTAL RETURN|RETURN|TR)\b/g, 'NR')
    .replace(/\bINDEX\b/g, '')
    .trim()
    .replace(/ EUR$/, '')
    .trim()
    .replace(/ +/g, '_');

export function evaluateTransferEligibility({
  fund = {},
  product = null,
  isDestination = false,
  now = Date.now(),
  modeConfig = {},
}: {
  fund?: any;
  product?: any;
  isDestination?: boolean;
  now?: number;
  modeConfig?: any;
} = {}) {
  const reasons: string[] = [];
  const meta = product?.m || {};
  const est = product?.s || {};
  const broker = fund.broker || '';
  const brokerMeta = getBrokerMeta(broker);
  const etf = isEtfProduct(fund, meta) || Boolean(product?.etf);

  if (etf) reasons.push('ETF excluido del régimen de traspasos');
  if (broker !== 'MyInvestor' || !brokerMeta.spanishTaxExempt) {
    reasons.push('Entidad sin traspaso automático soportado (solo MyInvestor)');
  }
  if (fund.traspasable_es === false || meta.traspasable_es === false) reasons.push('Fondo marcado como no traspasable');
  if (meta.disponible === false) reasons.push('Fondo no disponible según catálogo');
  if (product && meta.tipo_producto !== 'FONDO_INDEXADO') reasons.push('Producto no clasificado como FONDO_INDEXADO');
  if (product && est.politica_dividendos && est.politica_dividendos !== 'ACUMULACION') {
    reasons.push('Clase no de acumulación');
  }
  if (fund.income && fund.income !== 'Accumulation' && fund.income !== 'ACUMULACION') {
    reasons.push('Clase de reparto o no verificada');
  }

  const purchaseCur = fund.purchaseCurrency ?? 'EUR';
  const quoteCur = est.divisa_cotizacion ?? 'EUR';
  if (purchaseCur !== 'EUR' || quoteCur !== 'EUR') reasons.push('Divisa distinta de EUR');

  const fiscalEligible =
    !etf &&
    broker === 'MyInvestor' &&
    Boolean(brokerMeta.spanishTaxExempt) &&
    fund.traspasable_es !== false &&
    meta.traspasable_es !== false &&
    (!product || (meta.tipo_producto === 'FONDO_INDEXADO' && est.politica_dividendos === 'ACUMULACION'));

  const verified = modeConfig?.verifiedFunds?.[fund.isin];
  const manualActive = Boolean(
    verified && finite(verified.at) && verified.at <= now && now - verified.at < 7 * DAY_MS && finite(verified.minimum) && verified.minimum >= 0,
  );

  if (product) {
    if (!product.transferable) reasons.push('Traspasabilidad sin acreditar en catálogo o confirmación');
    if (isDestination && !product.eligible) reasons.push(...(product.failed || []).map((f: string) => `Filtro catálogo: ${f}`));
  } else {
    reasons.push('Sin ficha ni confirmación vigente en el catálogo');
  }

  const allowedSource = Boolean(
    fiscalEligible && product?.transferable && meta.disponible === true && purchaseCur === 'EUR' && quoteCur === 'EUR',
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

function buildPriceSeriesMap(rows: PriceRow[] = []): Map<string, number> {
  const prices = new Map<string, number>();
  for (const { date, nav, close } of rows) {
    const val = nav ?? close;
    if (!isValidIsoDate(date) || !(val != null && finite(val) && val > 0)) continue;
    prices.set(date, val);
  }
  return prices;
}

function commonMonthlyReturns(maps: Array<Map<string, number>>, now: number): number[][] {
  const month = (date: string) => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7)) - 1;
  const end = month(new Date(now).toISOString()) - 1;
  const byMonth = maps.map((m) => {
    const mm = new Map<number, number>();
    for (const d of [...m.keys()].sort()) if (Number(d.slice(8)) >= 21) mm.set(month(d), m.get(d)!);
    return mm;
  });
  const common: number[] = [];
  for (let i = end; byMonth.every((mm) => mm.has(i)) && common.length <= 60; i--) common.unshift(i);
  return byMonth.map((mm) => common.slice(1).map((mKey, i) => mm.get(mKey)! / mm.get(common[i])! - 1));
}

export function tracking(nav: PriceRow[], benchmark: PriceRow[], now = Date.now()) {
  const [a, b] = commonMonthlyReturns([buildPriceSeriesMap(nav), buildPriceSeriesMap(benchmark)], now);
  const cagr = (r: number[], y: number) => r.slice(-12 * y).reduce((p, x) => p * (1 + x), 1) ** (1 / y);
  const td = (y: number) => (a.length >= 12 * y ? round(100 * (cagr(a, y) - cagr(b, y))) : null);
  return {
    td_1y: td(1),
    td_3y: td(3),
    td_5y: td(5),
    te_3y: a.length >= 36 ? round(100 * Math.sqrt(12) * sdArr(a.map((x, i) => x - b[i]).slice(-36))) : null,
  };
}

function pearsonCorrelation(a: number[], b: number[]): number | null {
  if (!a || !b || a.length < 36 || a.length !== b.length) return null;
  const ma = meanArr(a);
  const mb = meanArr(b);
  let num = 0;
  let da = 0;
  let db = 0;
  for (let i = 0; i < a.length; i++) {
    const xa = a[i] - ma;
    const xb = b[i] - mb;
    num += xa * xb;
    da += xa * xa;
    db += xb * xb;
  }
  if (da <= 1e-18 || db <= 1e-18) return null;
  return round(clamp(num / Math.sqrt(da * db), -1, 1));
}

function computeRiskMetrics(held: any[], total: number, rf: number, now: number) {
  if (!total || held.some((p) => !p.series?.length)) return null;
  const rows = commonMonthlyReturns(held.map((p) => buildPriceSeriesMap(p.series)), now);
  if (rows[0].length < 36) return null;
  const monthly = rows[0].map((_, t) => sumArr(held.map((p, i) => (rows[i][t] * p.value) / total)));
  const sigma = sdArr(monthly);
  let v = 1;
  let peak = 1;
  let dd = 0;
  for (const r of monthly) {
    v *= 1 + r;
    peak = Math.max(peak, v);
    dd = Math.min(dd, v / peak - 1);
  }
  return {
    months: monthly.length,
    volatility_annual_pct: round(100 * Math.sqrt(12) * sigma),
    sharpe_ratio: sigma > 1e-12 ? round(Math.sqrt(12) * (meanArr(monthly) - ((1 + rf / 100) ** (1 / 12) - 1)) / sigma) : null,
    max_drawdown_pct: round(dd * 100),
    methodology: 'Estimación histórica aplicando pesos actuales constantes sobre cierres mensuales comunes (no refleja trayectorias con cambios de peso).',
  };
}

function solveXirr(flows: Array<{ date: string; amount: number }>): number | null {
  if (flows.length < 2) return null;
  const t0 = Date.parse(`${flows[0].date}T00:00:00Z`);
  const tEnd = Date.parse(`${flows.at(-1)!.date}T00:00:00Z`);
  const spanDays = (tEnd - t0) / DAY_MS;
  if (!(spanDays > 0)) return null;
  const netSum = flows.reduce((s, f) => s + f.amount, 0);
  if (Math.abs(netSum) < 0.005) return 0;
  if (spanDays < 30) return null;

  const npv = (rate: number) => {
    const base = 1 + rate;
    if (!(base > 0)) return Infinity;
    let total = 0;
    for (const f of flows) {
      const yrs = (Date.parse(`${f.date}T00:00:00Z`) - t0) / (365.25 * DAY_MS);
      total += f.amount * Math.pow(base, -yrs);
    }
    return total;
  };

  let lo = -0.99;
  let hi = 10.0;
  let fLo = npv(lo);
  let fHi = npv(hi);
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

export function computePersonalPerformance(
  funds: FundRecord[] = [],
  operationsLedger: any[] = [],
  now = Date.now(),
  valuationPending = false,
) {
  const todayStr = madridDate(new Date(now));
  const totalCostEur = round2(sumArr(funds.map((f) => Math.max(0, Number(f.investedEur) || 0)))) || 0;
  const endingValueEur = round2(sumArr(funds.map((f) => Math.max(0, Number(f.currentValueEur) || 0)))) || 0;
  const gainEur = round2(endingValueEur - totalCostEur) || 0;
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
  const flowsByDate = new Map<string, number>();
  const addFlow = (date: string, amount: number) => {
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
    ...dates.map((date) => ({ date, amount: -flowsByDate.get(date)! })),
    { date: todayStr, amount: endingValueEur },
  ];
  const spanDays = (Date.parse(`${todayStr}T00:00:00Z`) - Date.parse(`${dates[0]}T00:00:00Z`)) / DAY_MS;
  let xirrPct = solveXirr(xirrFlows);
  const xirrReason = xirrPct == null ? (spanDays < 30 ? 'Plazo < 30 días (pendiente de anualizar).' : 'Sin solución convergente.') : null;

  let twrPeriodPct: number | null = null;
  let twrAnnualizedPct: number | null = null;
  let twrReason: string | null = null;

  if (dates.length === 1) {
    if (Math.abs(gainEur) < 0.005) {
      twrPeriodPct = 0;
      twrAnnualizedPct = 0;
      xirrPct = 0;
    } else {
      twrPeriodPct = periodReturnPct;
      if (spanDays >= 30 && twrPeriodPct != null && 1 + twrPeriodPct / 100 > 0) {
        twrAnnualizedPct = round2((Math.pow(1 + twrPeriodPct / 100, 365.25 / spanDays) - 1) * 100);
      } else {
        twrReason = 'Plazo < 30 días (rentabilidad del periodo calculada, sin anualizar).';
      }
    }
  } else {
    const activeCashOps = (operationsLedger || []).filter(
      (o) => o.status === 'ACTIVE' && (o.proposal?.fromIsin === 'CASH-EUR' || o.proposal?.operationType === 'APORTACION_LIQUIDO') && o.beforeSlice?.funds,
    );
    const valBeforeByDate = new Map<string, number>();
    for (const op of activeCashOps) {
      if (isValidIsoDate(op.toDate)) {
        const prevTotal = sumArr(op.beforeSlice.funds.map((f: any) => Math.max(0, Number(f.currentValueEur) || 0)));
        if (!valBeforeByDate.has(op.toDate)) valBeforeByDate.set(op.toDate, prevTotal);
      }
    }
    let factor = 1;
    let prevEndVal = flowsByDate.get(dates[0])!;
    let canChain = true;
    for (let i = 1; i < dates.length; i++) {
      const d = dates[i];
      const flowAmt = flowsByDate.get(d)!;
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

export function product(entity: any, limit = 1000, now = Date.now()) {
  const { isin, nombre: name, myinvestor_meta: m = {}, clasificacion: c = {}, estructura: s = {}, costes_y_replica: k = {} } = entity;
  const asset = c.clase_activo || '';
  const index = indexId(c.indice_referencia_id);
  const small = /SMALL|PEQUEN/.test(asset + ' ' + index);
  const min = m.inversion_minima_eur;
  const etf = /ETF|COTIZAD/i.test(m.tipo_producto) || /\bETF\b/i.test(name);
  const transferable = m.traspasable_es === true && !etf && /^FONDO/.test(m.tipo_producto);
  const cap = small || /EMERG/.test(asset) ? 0.65 : 0.45;
  const checks: Record<string, boolean> = {
    identificacion: !!normalizeIsin(isin) && !!name && !!index && !!asset,
    disponibilidad: m.disponible === true,
    minimo: finite(min) && min >= 0 && min <= limit,
    indexado: m.tipo_producto === 'FONDO_INDEXADO',
    traspasable: transferable,
    acumulacion: s.politica_dividendos === 'ACUMULACION',
    TER: finite(k.ter) && k.ter >= 0 && k.ter <= cap,
    patrimonio: finite(s.aum_eur) && s.aum_eur >= (small || c.nicho === true ? 50 : 100),
    antiguedad: finite(s.antiguedad_meses) && s.antiguedad_meses >= 12,
  };
  const failed = Object.keys(checks).filter((key) => !checks[key]);
  const indexCompatible = (!c.divisa_indice || c.divisa_indice === s.divisa_cotizacion) && (c.indice_cubierto == null || c.indice_cubierto === s.divisa_cubierta);
  const comparable = (c.variante_indice ? c.variante_indice === 'NET_RETURN' : /_NR$/.test(index)) && indexCompatible;
  const measured =
    entity.nav_history_daily && entity.benchmark_history_daily && comparable
      ? tracking(entity.nav_history_daily, entity.benchmark_history_daily, now)
      : {};
  const data: any = { ...k, ...measured };
  if (!comparable) data.td_1y = data.td_3y = data.td_5y = data.te_3y = null;
  if (!finite((measured as any).te_3y) && k.frecuencia_te !== 'MENSUAL_36') data.te_3y = null;
  const cost = finite(k.ter) && finite(k.costes_transaccion_kid) ? k.ter + k.costes_transaccion_kid : null;
  return {
    isin,
    name,
    asset,
    index,
    group: [index, s.divisa_cotizacion, s.divisa_cubierta].join('/'),
    min,
    transferable,
    etf,
    failed,
    eligible: !failed.length,
    cost,
    data,
    c,
    s,
    m,
    score: null as number | null,
    components: undefined as any,
    entity,
  };
}

function scoreProduct(p: any, minimum: number | undefined) {
  const { data: k, s, c, cost } = p;
  const short = !finite(k.td_3y);
  const td = short ? k.td_1y : k.td_3y;
  const replicaMap: Record<string, number> = { FISICA_COMPLETA: 70, FISICA_MUESTREO: c.numero_valores > 1500 ? 70 : 60, SINTETICA: 35 };
  const replica = replicaMap[k.metodo_replica];
  if (
    ![td, k.te_3y, cost, minimum, replica, s.aum_eur, s.antiguedad_meses].every(finite) ||
    k.te_3y < 0 ||
    typeof k.prestamo_valores !== 'boolean' ||
    (k.prestamo_valores && !finite(k.ingreso_prestamo_pct))
  ) {
    return;
  }
  const points = {
    td: Math.max(0, clamp(100 + td * 250, 0, 100) - (short ? 10 : 0)),
    ter: clamp(100 - 300 * (cost - (minimum as number) - 0.03), 0, 100),
    te: clamp(100 - 400 * (k.te_3y - 0.05), 0, 100),
    aum: clamp(40 + (60 * Math.log10(s.aum_eur / 100)) / Math.log10(20), 0, 100),
    estructura: replica + (s.antiguedad_meses >= 36 ? 20 : 10) + (!k.prestamo_valores || k.ingreso_prestamo_pct >= 70 ? 10 : 0),
  };
  p.components = points;
  p.score = round(0.4 * points.td + 0.25 * points.ter + 0.15 * points.te + 0.1 * points.aum + 0.1 * points.estructura);
}

export function rankCatalog(entities: any[], limit = 1000, now = Date.now()) {
  const products = entities.map((e) => product(e, limit, now));
  const floors = new Map<string, number>();
  for (const p of products) {
    if (p.eligible && finite(p.cost)) {
      floors.set(p.group, Math.min(floors.get(p.group) ?? Infinity, p.cost as number));
    }
  }
  for (const p of products) {
    if (p.eligible || p.etf) scoreProduct(p, floors.get(p.group));
  }
  return new Map(products.map((p) => [p.isin, p]));
}

function findAlternative(a: any, products: any[], cfg: any, catalog: Map<string, any>, now: number, rejected: any[]) {
  if (!a.index || !a.s?.divisa_cotizacion || typeof a.s?.divisa_cubierta !== 'boolean') return;
  const elig = evaluateTransferEligibility({ fund: a.fund, product: catalog.get(a.isin), now, modeConfig: cfg });
  const taxableSwitch = a.etf || !getBrokerMeta(a.fund?.broker).spanishTaxExempt;
  if (!taxableSwitch && !elig.allowedSource) return;
  const b = products.find((p) => p.group === a.group && p.isin !== a.isin && p.eligible && finite(p.score) && p.min <= a.value);
  if (!b || (!finite(a.score) && !finite(a.data?.td_3y))) return;
  const delta = finite(a.score) ? round(b.score - a.score) : null;
  const gain = [b.data.td_3y, a.data.td_3y].every(finite) ? round(b.data.td_3y - a.data.td_3y) : null;
  if (gain != null && gain <= 0) {
    rejected.push({ current_isin: a.isin, recommended_isin: b.isin, reason: `Sin mejora de réplica neta (${gain} pp/año)` });
    return;
  }
  if ((delta ?? 0) < 8 && (gain ?? 0) < 0.08) return;
  const expRet = finite(cfg.expectedReturnPct) ? cfg.expectedReturnPct : finite(a.fund?.cagr3yPct) && a.fund.cagr3yPct > 0 ? clamp(a.fund.cagr3yPct, 2, 12) : 7;
  const base = 1 + expRet / 100;
  const old = base + a.data.td_3y / 100;
  const next = base + b.data.td_3y / 100;
  const gFrom = String(a.entity?.gestora || a.fund?.gestora || '').toLowerCase();
  const gTo = String(b.entity?.gestora || '').toLowerCase();
  const daysOutEst = gFrom && gTo && gFrom === gTo ? 1 : 4.5;
  const isharesLegs = (gFrom === 'ishares' ? 1 : 0) + (gTo === 'ishares' ? 1 : 0);
  const swingEstEur = round2(a.value * 0.0012 * isharesLegs);
  const switchDragEur = estimateOutOfMarketDragEur(a.value, gFrom, gTo, (next - 1) * 100, false);
  const expectedAnnualGainEur = gain != null ? round2(a.value * (gain / 100)) : null;
  const paybackYears = expectedAnnualGainEur && expectedAnnualGainEur > 0 ? round(switchDragEur / expectedAnnualGainEur) : null;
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
  const swap = {
    current_fund_id: a.fund.id,
    current_broker: a.fund.broker,
    current_isin: a.isin,
    current_name: a.name,
    recommended_isin: b.isin,
    recommended_name: b.name,
    amount_eur: a.value,
    score_delta: delta,
    td_improvement_pct: gain,
    cost_breakdown: costBreakdown,
    reason: [
      delta != null && `Diferencia de puntuación de ${delta} puntos (solo comparativa de catálogo)`,
      gain != null && `Diferencia estimada de réplica de ${gain} pp anuales (no garantizada)`,
    ]
      .filter(Boolean)
      .join('. '),
  };
  if (!taxableSwitch) {
    const net15 = gain == null ? null : round2(a.value * (next ** 15 - old ** 15) - switchDragEur);
    if (net15 != null && net15 <= 0) {
      rejected.push({ current_isin: a.isin, recommended_isin: b.isin, reason: 'Sin ahorro neto estimado tras costes de cambio' });
      return;
    }
    return { ...swap, type: 'DIRECT_SWAP_TAX_FREE', projected_savings_15y_eur: net15 };
  }
  if (!((gain ?? 0) > 0 && old > 0 && finite(a.fund.investedEur))) return;
  const fifo = estimateFifoSaleTax(a.fund, a.value, cfg.priorBaseEur);
  const spread = a.etf ? round2(a.value * ((cfg.satelliteConfig?.estimatedSpreadPct ?? 0.15) / 100) + (cfg.satelliteConfig?.brokerCommissionEur ?? 0)) || 0 : 0;
  const custodyGain = Math.max(0, getBrokerMeta(a.fund?.broker).custodyPct || 0);
  const effOld = old - custodyGain / 100;
  const totalCost = fifo.taxEur + switchDragEur + spread;
  const horizon = cfg.horizonYears ?? 15;
  const years = totalCost <= 0 ? 0 : totalCost < a.value && effOld > 0 && next > effOld ? Math.log(a.value / (a.value - totalCost)) / Math.log(next / effOld) : Infinity;
  const netHorizon = effOld > 0 ? round2((a.value - totalCost) * (next ** horizon) - a.value * (effOld ** horizon)) : null;
  if (years < horizon) {
    return { ...swap, type: a.etf ? 'TAXABLE_ETF_SALE' : 'TAXABLE_BROKER_SWITCH', tax_estimate_eur: fifo.taxEur, fifo_gain_eur: fifo.fifoGainEur, effective_tax_rate_pct: fifo.effectiveTaxRatePct, custody_savings_pct: custodyGain, breakeven_years: round(years), projected_savings_15y_eur: netHorizon };
  }
  rejected.push({ current_isin: a.isin, recommended_isin: b.isin, reason: 'Venta ETF sin recuperación neta en el horizonte configurado' });
}

function overlapMaps(a?: Record<string, number>, b?: Record<string, number>): number | null {
  if (!a || !b || !Object.keys(a).length || !Object.keys(b).length) return null;
  return round(sumArr(Object.entries(a).map(([k, v]) => Math.min(v, b[k] ?? 0))));
}

function aggregateWeightedMap(held: any[], total: number, getter: (h: any) => Record<string, number> | null | undefined) {
  const acc = new Map<string, number>();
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
      .sort((a, b) => (b.pct || 0) - (a.pct || 0)),
  };
}

export function diagnostics(funds: FundRecord[], catalog: Map<string, any>, cfg: any, now = Date.now(), operationsLedger: any[] = []) {
  const held = funds
    .filter((f) => f.currentValueEur > 0)
    .map((fund) => {
      const p = catalog.get(fund.isin);
      const ter = fund.terPct !== undefined ? fund.terPct : p?.data.ter;
      return {
        ...p,
        fund,
        isin: fund.isin,
        name: fund.name,
        value: fund.currentValueEur,
        ter,
        td: p?.data.td_3y,
        series: p?.entity.nav_history_daily ?? fund.nav_history_daily,
      };
    });
  const total = sumArr(held.map((p) => p.value));
  const alerts: any[] = [];
  const overlaps: any[] = [];
  const correlations: any[] = [];
  const pending = funds.some((f) => f.valuationPending);
  const feesIncomplete = held.some((p) => p.ter == null);
  const weighted = (k: string) =>
    !pending && total && held.every((p) => finite(p[k])) ? round(sumArr(held.map((p) => p.value * p[k])) / total) : null;

  for (const [i, a] of held.entries()) {
    if (a.asset) {
      if (a.asset.startsWith('RF') && a.s.divisa_cubierta === false && a.entity.exposicion_no_eur_pct > 20) {
        alerts.push({ code: 'CURRENCY_RISK_BONDS', isin: a.isin, fundId: a.fund.id });
      }
      if (a.asset.startsWith('RV') && a.s.divisa_cubierta === true) {
        alerts.push({ code: 'UNNECESSARY_HEDGE_COST', isin: a.isin, fundId: a.fund.id });
      }
    }
    for (const b of held.slice(i + 1)) {
      if (a.fund.id === b.fund.id) continue;
      if (a.asset && b.asset) {
        const geo = overlapMaps(a.entity.exposicion_geografica, b.entity.exposicion_geografica);
        const sector = overlapMaps(a.entity.exposicion_sectorial, b.entity.exposicion_sectorial);
        const sameIndex = Boolean(a.index && a.index === b.index);
        const pair = {
          isins: [a.isin, b.isin],
          fundIds: [a.fund.id, b.fund.id],
          geographic_pct: geo,
          sector_pct: sector,
          same_index: sameIndex,
          overlap_kind: sameIndex ? 'MISMO_INDICE' : 'SIMILITUD_GEO_SECTOR',
        };
        overlaps.push(pair);
        const ids = [a.index, b.index];
        if (
          (a.asset === b.asset && Math.max(geo ?? 0, sector ?? 0) > 60) ||
          sameIndex ||
          (ids.includes('MSCI_WORLD_NR') && ids.includes('SP_500_NR')) ||
          (ids.includes('MSCI_ACWI_NR') && ids.includes('MSCI_EMERGING_MARKETS_NR'))
        ) {
          alerts.push({ code: 'OVERLAP', ...pair });
        }
      }
      if (a.series?.length && b.series?.length) {
        const [ra, rb] = commonMonthlyReturns([buildPriceSeriesMap(a.series), buildPriceSeriesMap(b.series)], now);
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
    if (finite(noEur)) return { EUR: round2(100 - noEur) || 0, 'No EUR': round2(noEur) || 0 };
    return { [cur]: 100 };
  });

  const riskMetrics = pending ? null : computeRiskMetrics(held, total, cfg.riskFreePct ?? 2.85, now);
  const personalPerformance = computePersonalPerformance(funds, operationsLedger, now, pending);
  const products = [...catalog.values()].sort((a, b) => (b.score ?? -1) - (a.score ?? -1));
  const rejectedAlternatives: any[] = [];
  const swaps = pending ? [] : held.map((a) => findAlternative(a, products, cfg, catalog, now, rejectedAlternatives)).filter(Boolean);

  return {
    portfolio_summary: {
      total_value_eur: pending ? null : +total.toFixed(2),
      weighted_ter_pct: weighted('ter'),
      fees_incomplete: feesIncomplete,
      known_fee_funds: funds.filter((f) => f.terPct != null).length,
      total_fee_funds: funds.length,
      annual_cost_eur: weighted('ter') == null ? null : +sumArr(held.map((p) => (p.ter * p.value) / 100)).toFixed(2),
      weighted_td_3y_pct: weighted('td'),
      portfolio_score: weighted('score'),
      risk_metrics: riskMetrics,
      risk_unavailable_reason: pending
        ? 'Valoración pendiente en cartera.'
        : riskMetrics
          ? null
          : 'Se requieren al menos 36 cierres mensuales comunes continuos.',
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
    portfolio_alerts: alerts,
    overlaps,
    catalog: products.map(({ isin, name, index, score, components, failed, data, min, m }) => ({
      isin,
      name,
      index,
      score,
      components,
      failed,
      td_3y: data.td_3y,
      te_3y: data.te_3y,
      min,
      evidenceSource: m?.evidenceSource || null,
    })),
  };
}
