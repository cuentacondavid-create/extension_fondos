// ============================================================================
// SERVER.TS · SERVIDOR EXPRESS + VITE MIDDLEWARE (PUERTO 3000)
// API REST completa del Gestor de Fondos Indexados v4.7.0
// ============================================================================
import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {
  BROKERS_CATALOG,
  CANDIDATE_FUNDS,
  computeRegionalExposureXRay,
  computeWithdrawalPlan4Pct,
  DEFAULT_SATELLITE_CONFIG,
  generateIpsMarkdown,
  getBrokerMeta,
  normalizeIsin,
  validateFundValuation,
} from './src/engine/core.ts';
import {
  applyOperationInMemory,
  evaluateCounterfactualHorizons,
  makeReview,
  portfolioKey,
  telegramReport,
  undoOperationInMemory,
  validateFundRecord,
  validateFundsArray,
  WEEK_MS,
} from './src/engine/strategies.ts';
import {
  analyze,
  catalogFor,
  commitOperationBundle,
  getBogleheadsLiveFeed,
  getTelegramStatus,
  importCatalog,
  importSatelliteData,
  loadCounterfactuals,
  loadPortfolioState,
  loadSatelliteCache,
  lookupFundByIsin,
  lookupHistoricalNav,
  mergeMarketUpdates,
  recoverPendingJournal,
  refreshCatalog,
  reviewMarketData,
  savePortfolioState,
  scheduledSlot,
  sendReport,
  syncAllFundsWithYahoo,
  syncSatelliteFeeds,
} from './src/engine/feeds.ts';

const parsedPort = Number(process.env.PORT || 3000);
const PORT = Number.isInteger(parsedPort) && parsedPort > 0 && parsedPort <= 65535 ? parsedPort : 3000;
const HOST = (process.env.HOST || '127.0.0.1').trim() || '127.0.0.1';
const isProd = process.env.NODE_ENV === 'production';

let reviewing: Promise<void> | null = null;
function refreshWeeklyReview() {
  if (process.env.GF_OFFLINE === '1') return Promise.resolve();
  if (reviewing) return reviewing;
  const state = loadPortfolioState();
  const previous = state.weeklyReview;
  const key = portfolioKey(state);
  if (previous?.key === key && Date.now() - previous.at < WEEK_MS) return Promise.resolve();
  reviewing = makeReview(state, previous, Date.now(), reviewMarketData, catalogFor(state).catalog)
    .then((review) => {
      const current = loadPortfolioState();
      if (portfolioKey(current) === key) {
        current.weeklyReview = review;
        savePortfolioState(current);
      }
    })
    .catch((error) => console.warn('[Revisión semanal]', error?.message || error))
    .finally(() => {
      reviewing = null;
    });
  return reviewing;
}

function buildFullSnapshot(state = loadPortfolioState(), now = Date.now()) {
  const source = catalogFor(state, now);
  const satFeed = loadSatelliteCache();
  const snap = analyze(state, now, source, satFeed);
  const { analyzed, summary } = snap;
  const navByIsin = new Map(state.funds.filter((f) => (f.navCurrent || 0) > 0).map((f) => [f.isin, f.navCurrent!]));
  const counterfactuals = loadCounterfactuals().map((c: any) => {
    const fNow = navByIsin.get(c.fromIsin);
    const tNow = navByIsin.get(c.toIsin);
    if (!(c.fromEntryNav > 0 && c.toEntryNav > 0 && fNow && fNow > 0 && tNow && tNow > 0)) return c;
    const actual = Math.round(c.amountTransferredEur * (tNow / c.toEntryNav) * 100) / 100;
    const oldVal = Math.round(c.amountTransferredEur * (fNow / c.fromEntryNav) * 100) / 100;
    return {
      ...c,
      actualValueNowEur: actual,
      counterfactualOldFundValueEur: oldVal,
      netAlphaGeneratedEur: Math.round((actual - oldVal) * 100) / 100,
    };
  });
  const counterfactualStudy = evaluateCounterfactualHorizons(counterfactuals, state.funds, state.weeklyReview?.histories, source.catalog, now);
  const bogleheadsAudit = {
    xray: computeRegionalExposureXRay(analyzed),
    withdrawal4Pct: computeWithdrawalPlan4Pct(summary.totalCapitalWithLiquidEur, 4.0, analyzed),
    ipsMarkdown: generateIpsMarkdown(summary, analyzed, state.modeConfig, state.sliders),
  };
  const { botToken, chatId, ...telegram } = state.telegramConfig;
  const safeLedger = (state.operationsLedger || []).map(({ beforeSlice: _b, ...entry }: any) => entry);
  const safeState = {
    ...state,
    operationsLedger: safeLedger,
    processedRequests: undefined,
    weeklyReview: state.weeklyReview
      ? {
          ...state.weeklyReview,
          histories: undefined,
        }
      : null,
    telegramConfig: { ...telegram, hasBotToken: Boolean(botToken), hasChatId: Boolean(chatId) },
  };
  const telegramStatus = getTelegramStatus(state.telegramConfig, undefined, now);
  return {
    state: safeState,
    ...snap,
    realHistories: state.weeklyReview?.histories || null,
    telegramPreview: telegramReport(snap),
    telegramStatus,
    counterfactuals,
    counterfactualStudy,
    bogleheadsAudit,
    candidates: CANDIDATE_FUNDS,
    brokers: BROKERS_CATALOG.map((b) => b.id),
  };
}

function activeProposal(snap: any, p: any) {
  return snap.proposals.find((a: any) => ['id', 'amountEur', 'fromIsin', 'toIsin', 'fromFundId', 'toFundId'].every((k) => a[k] === p[k]));
}

function checkRevision(state: any, expectedRevision: unknown) {
  if (expectedRevision != null && Number(expectedRevision) !== Number(state.revision || 0)) {
    const err: any = new Error('La cartera cambió en otra ventana o proceso. Actualiza antes de guardar.');
    err.status = 409;
    throw err;
  }
}

let syncingQuotes: Promise<any> | null = null;
async function syncAndSaveQuotes(snapshot = true) {
  if (syncingQuotes) return syncingQuotes;
  syncingQuotes = (async () => {
  const { updates, errors } = await syncAllFundsWithYahoo(loadPortfolioState().funds);
  const current = loadPortfolioState();
  const { funds, syncedCount, warnings } = mergeMarketUpdates(current.funds, updates);
  current.funds = funds;
  if (syncedCount || warnings.length) {
    current.revision = (Number(current.revision) || 0) + 1;
    savePortfolioState(current);
  }
  const allErrors = [...errors, ...warnings];
  if (snapshot) return { ...buildFullSnapshot(current), syncedCount, errors: allErrors };
  return null;
  })().finally(() => { syncingQuotes = null; });
  return syncingQuotes;
}

function isOriginAllowed(req: express.Request): boolean {
  const origin = req.headers.origin;
  if (!origin) return true;
  try {
    const originHost = new URL(origin).host;
    const reqHost = String(req.headers['x-forwarded-host'] || req.headers.host || '').split(',')[0].trim();
    if (originHost === reqHost) return true;
    if (origin.startsWith('chrome-extension://')) {
      const tok = process.env.GF_BRIDGE_TOKEN;
      return !tok || req.headers['x-gf-bridge-token'] === tok;
    }
    const originHostname = new URL(origin).hostname;
    if (originHostname === 'localhost' || originHostname === '127.0.0.1') return true;
    return false;
  } catch {
    return false;
  }
}

async function start() {
  const recovered = recoverPendingJournal();
  if (recovered.recovered) console.warn('[Recuperación journal]', recovered.action, recovered.opId);

  const app = express();
  app.set('trust proxy', 1);

  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin?.startsWith('chrome-extension://')) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-GF-Bridge-Token');
      res.setHeader('Access-Control-Allow-Private-Network', 'true');
      if (req.method === 'OPTIONS') return res.sendStatus(204);
    }
    if (req.method !== 'GET' && !isOriginAllowed(req)) {
      return res.status(403).json({ error: 'Origen no autorizado.' });
    }
    next();
  });

  app.post('/api/catalog', express.json({ limit: '32mb' }), (req, res) => {
    try {
      importCatalog(req.body);
      return res.json(buildFullSnapshot());
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || String(err) });
    }
  });

  app.post('/api/satellite-data', express.json({ limit: '16mb' }), (req, res) => {
    try {
      const imported = importSatelliteData(req.body);
      return res.json({ ...buildFullSnapshot(), importedCount: imported.importedCount });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || String(err) });
    }
  });

  app.use(express.json({ limit: '1mb' }));

  app.post('/api/bridge/sync-positions', (req, res) => {
    const broker = String(req.body?.broker || 'MyInvestor').trim();
    const list = req.body?.positions;
    if (!Array.isArray(list) || !list.length) return res.status(400).json({ error: 'Sin posiciones válidas.' });
    const state = loadPortfolioState();
    const now = Date.now();
    const today = new Date(now).toISOString().slice(0, 10);
    let updated = 0;
    let created = 0;
    let verifiedCount = 0;
    for (const raw of list) {
      const isin = normalizeIsin(raw?.isin);
      if (!isin) continue;
      const val = Number(raw?.currentValueEur);
      const inv = Number(raw?.investedEur);
      const units = Number(raw?.units);
      const nav = Number(raw?.navCurrent);
      const fund = state.funds.find((f) => f.isin === isin && f.broker === broker);
      if (fund) {
        if (Number.isFinite(val) && val >= 0) {
          fund.currentValueEur = Math.round(val * 100) / 100;
          fund.valuationPending = false;
          fund.valuationSource = 'manual';
          fund.valuationConfirmedAt = new Date(now).toISOString();
          fund.valuationReason = `Sincronizado vía extensión ${broker}`;
        }
        if (Number.isFinite(inv) && inv >= 0) fund.investedEur = Math.round(inv * 100) / 100;
        if (Number.isFinite(units) && units > 0) fund.units = Math.round(units * 1e6) / 1e6;
        if (Number.isFinite(nav) && nav > 0) {
          fund.navCurrent = nav;
          fund.navDate = raw?.navDate || today;
          fund.quoteSource = `Extensión ${broker}`;
        }
        updated++;
      } else if (Number.isFinite(val) && val > 0) {
        const cand = CANDIDATE_FUNDS.find((c) => c.isin === isin);
        const rVal = Math.round(val * 100) / 100;
        const rInv = Number.isFinite(inv) && inv >= 0 ? Math.round(inv * 100) / 100 : rVal;
        const name = String(raw?.name || cand?.name || isin).slice(0, 180);
        state.modeConfig.targetWeights = null;
        state.funds.push({
          id: `fund-${now}-${Math.random().toString(36).slice(2, 6)}`,
          isin,
          name,
          shortName: (cand?.shortName || name).slice(0, 48),
          gestora: cand?.gestora,
          region: cand?.region,
          broker,
          riskTier: cand?.riskTier || 'ALTO',
          terPct: cand?.terPct ?? null,
          investedEur: rInv,
          currentValueEur: rVal,
          units: Number.isFinite(units) && units > 0 ? Math.round(units * 1e6) / 1e6 : undefined,
          navCurrent: Number.isFinite(nav) && nav > 0 ? nav : undefined,
          navDate: raw?.navDate || today,
          purchaseCurrency: 'EUR',
          cagr3yPct: cand?.cagr3yPct ?? 0,
          cagrPending: cand?.cagr3yPct == null,
          marketMetricsPending: true,
          valuationPending: false,
          valuationSource: 'manual',
          valuationConfirmedAt: new Date(now).toISOString(),
          valuationReason: `Sincronizado vía extensión ${broker}`,
          custodyFeePct: getBrokerMeta(broker).custodyPct,
        });
        created++;
      }
      if (broker === 'MyInvestor' && raw?.verified !== false) {
        const min = Number(raw?.minimum);
        state.modeConfig.verifiedFunds = { ...(state.modeConfig.verifiedFunds || {}), [isin]: { minimum: Number.isFinite(min) && min >= 0 ? min : 0, at: now } };
        verifiedCount++;
      }
    }
    if (updated || created || verifiedCount) {
      state.revision = (Number(state.revision) || 0) + 1;
      savePortfolioState(state);
    }
    return res.json({ ok: true, updated, created, verifiedCount, snapshot: buildFullSnapshot(state) });
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, version: '4.7.0', port: PORT, dir: process.cwd() });
  });

  app.get('/api/state', (_req, res) => {
    try {
      res.json(buildFullSnapshot());
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || String(err) });
    }
  });

  app.all('/api/v1/portfolio/analyze-and-rebalance', (req, res) => {
    if (!['GET', 'POST'].includes(req.method)) return res.status(405).json({ error: 'Método no permitido.' });
    const state = loadPortfolioState();
    if (req.method === 'POST') {
      const { targetWeights, monthly_contribution_eur: cash } = req.body || {};
      if (targetWeights) state.modeConfig.targetWeights = targetWeights;
      if (cash !== undefined) {
        if (!Number.isFinite(cash) || cash < 0) return res.status(400).json({ error: 'Aportación inválida.' });
        Object.assign(state.modeConfig, { mode: 'FONDO_MAS_LIQUIDO', liquidCapitalEur: cash, dcaMonths: 1, period: null });
      }
    }
    try {
      return res.json(analyze(state).analysis);
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || String(err) });
    }
  });

  app.get('/api/fund-lookup', async (req, res) => {
    const isin = String(req.query.isin || '');
    const morningstarId = req.query.morningstarId ? String(req.query.morningstarId) : undefined;
    const currency = String(req.query.currency || 'EUR');
    const date = req.query.date ? String(req.query.date) : '';
    try {
      const data: any = await lookupFundByIsin(isin, morningstarId, currency);
      if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
        if (data.navDate === date && (data.navCurrent || 0) > 0) {
          Object.assign(data, {
            historicalNav: data.navCurrent,
            historicalDate: data.navDate,
            historicalCurrency: currency,
            historicalSource: data.quoteSource,
          });
        } else {
          const hist = await lookupHistoricalNav(data.isin, currency, date, data.ftXid);
          if (hist) Object.assign(data, hist);
        }
      }
      return res.json(data);
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || String(err) });
    }
  });

  app.post('/api/funds', (req, res) => {
    const { expectedRevision, ...rawFund } = req.body || {};
    let fund: any;
    try {
      fund = validateFundRecord(rawFund);
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || String(err) });
    }
    if (!/^fund-[0-9]+-[a-z0-9]+$/.test(fund.id) || ![fund.investedEur, fund.units, fund.purchasePrice].every((n) => Number.isFinite(n) && n > 0)) {
      return res.status(400).json({ error: 'Revisa los datos del fondo.' });
    }
    const state = loadPortfolioState();
    try {
      checkRevision(state, expectedRevision);
    } catch (err: any) {
      return res.status(err.status || 409).json({ error: err.message });
    }
    if (!state.funds.some((item) => item.id === fund.id)) {
      state.modeConfig.targetWeights = null;
      state.funds.push({ ...fund, custodyFeePct: getBrokerMeta(fund.broker).custodyPct });
      state.revision = (Number(state.revision) || 0) + 1;
      savePortfolioState(state);
    }
    return res.json(buildFullSnapshot(state));
  });

  app.patch('/api/funds', (req, res) => {
    const { id, field, value, expectedRevision } = req.body || {};
    const state = loadPortfolioState();
    try {
      checkRevision(state, expectedRevision);
    } catch (err: any) {
      return res.status(err.status || 409).json({ error: err.message });
    }
    const fund = state.funds.find((item) => item.id === id);
    if (!fund) return res.status(404).json({ error: 'El fondo ya no está en la cartera.' });

    if (field === 'valuationMode' && value === 'auto') {
      fund.valuationSource = 'auto';
      delete fund.valuationConfirmedAt;
      if ((fund.purchaseCurrency ?? 'EUR') === 'EUR' && (fund.units || 0) > 0 && (fund.navCurrent || 0) > 0) {
        fund.currentValueEur = Math.round(fund.units! * fund.navCurrent! * 100) / 100;
      }
      const checked = validateFundValuation({ ...fund, valuationPending: false }, Date.now());
      fund.valuationPending = checked.valuationPending;
      fund.valuationReason = checked.valuationReason;
      state.revision = (Number(state.revision) || 0) + 1;
      savePortfolioState(state);
      return res.json(buildFullSnapshot(state));
    }

    const isFee = field === 'terPct';
    if (!['investedEur', 'currentValueEur', 'terPct'].includes(field) || (!(isFee && value === null) && (!Number.isFinite(value) || value < 0 || (isFee && value > 100)))) {
      return res.status(400).json({ error: 'Introduce un valor válido.' });
    }
    (fund as any)[field] = value;

    if (field === 'investedEur' && Array.isArray(fund.lots) && fund.lots.length) {
      const oldSum = fund.lots.reduce((s, l) => s + Number(l.costEur ?? l.investedEur ?? 0), 0);
      const totalCents = Math.round(value * 100);
      let accCents = 0;
      fund.lots = fund.lots.map((l, i) => {
        const isLast = i === fund.lots!.length - 1;
        const prev = Number(l.costEur ?? l.investedEur ?? 0);
        const c = isLast
          ? Math.max(0, totalCents - accCents)
          : oldSum > 0
            ? Math.round((totalCents * prev) / oldSum)
            : Math.round(totalCents / fund.lots!.length);
        accCents += c;
        const eur = c / 100;
        return {
          ...l,
          costEur: eur,
          investedEur: eur,
          buyNav: l.units > 0 ? eur / l.units : l.buyNav,
          incompleteHistory: fund.lots!.length > 1 ? true : Boolean(l.incompleteHistory),
        };
      });
    }
    if (field === 'currentValueEur') {
      fund.valuationPending = false;
      fund.valuationSource = 'manual';
      fund.valuationConfirmedAt = new Date().toISOString();
      fund.valuationReason = 'Confirmada manualmente';
    }
    if (isFee) {
      fund.feeSource = value === null ? null : 'Manual';
      fund.feeUpdatedAt = value === null ? null : new Date().toISOString();
    }
    state.revision = (Number(state.revision) || 0) + 1;
    savePortfolioState(state);
    return res.json(buildFullSnapshot(state));
  });

  app.post('/api/state', (req, res) => {
    const body = req.body;
    const allowedTop = new Set(['funds', 'sliders', 'modeConfig', 'telegramConfig', 'expectedRevision']);
    if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((k) => !allowedTop.has(k))) {
      return res.status(400).json({ error: 'Campos no permitidos en la petición.' });
    }
    const current = loadPortfolioState();
    try {
      checkRevision(current, body.expectedRevision);
    } catch (err: any) {
      return res.status(err.status || 409).json({ error: err.message });
    }
    let validatedFunds = current.funds;
    if (body.funds !== undefined) {
      try {
        validatedFunds = validateFundsArray(body.funds);
      } catch (err: any) {
        return res.status(400).json({ error: err?.message || String(err) });
      }
    }
    const next: any = {
      ...current,
      funds: validatedFunds,
      sliders: body.sliders ? { ...current.sliders, ...body.sliders } : current.sliders,
      modeConfig: body.modeConfig
        ? {
            ...current.modeConfig,
            ...body.modeConfig,
            satelliteConfig: body.modeConfig.satelliteConfig
              ? { ...DEFAULT_SATELLITE_CONFIG, ...current.modeConfig?.satelliteConfig, ...body.modeConfig.satelliteConfig }
              : { ...DEFAULT_SATELLITE_CONFIG, ...current.modeConfig?.satelliteConfig },
          }
        : current.modeConfig,
      telegramConfig: body.telegramConfig
        ? {
            ...current.telegramConfig,
            ...body.telegramConfig,
            botToken: body.telegramConfig.botToken || current.telegramConfig?.botToken || '',
            chatId: body.telegramConfig.chatId || current.telegramConfig?.chatId || '',
            hasBotToken: undefined,
            hasChatId: undefined,
          }
        : current.telegramConfig,
      revision: (Number(current.revision) || 0) + 1,
    };

    const satCfg = next.modeConfig.satelliteConfig || DEFAULT_SATELLITE_CONFIG;
    if (body.modeConfig?.satelliteConfig) {
      if (body.modeConfig.satelliteConfig.coreTargetPct != null && body.modeConfig.satelliteConfig.satelliteTargetPct == null) {
        satCfg.satelliteTargetPct = Math.round((100 - Number(satCfg.coreTargetPct)) * 100) / 100;
      } else if (body.modeConfig.satelliteConfig.satelliteTargetPct != null && body.modeConfig.satelliteConfig.coreTargetPct == null) {
        satCfg.coreTargetPct = Math.round((100 - Number(satCfg.satelliteTargetPct)) * 100) / 100;
      }
    }
    if (
      !Number.isFinite(satCfg.coreTargetPct) ||
      !Number.isFinite(satCfg.satelliteTargetPct) ||
      satCfg.coreTargetPct < 50 ||
      satCfg.coreTargetPct > 95 ||
      satCfg.satelliteTargetPct < 5 ||
      satCfg.satelliteTargetPct > 50 ||
      Math.abs(satCfg.coreTargetPct + satCfg.satelliteTargetPct - 100) > 0.05 ||
      !Number.isInteger(satCfg.topK) ||
      satCfg.topK < 1 ||
      satCfg.topK > 5 ||
      !Number.isInteger(satCfg.buyIntervalDays) ||
      satCfg.buyIntervalDays < 3 ||
      satCfg.buyIntervalDays > 60 ||
      !Number.isFinite(satCfg.estimatedSpreadPct) ||
      satCfg.estimatedSpreadPct < 0 ||
      satCfg.estimatedSpreadPct > 5 ||
      !Number.isFinite(satCfg.brokerCommissionEur) ||
      satCfg.brokerCommissionEur < 0 ||
      satCfg.brokerCommissionEur > 100 ||
      !Number.isFinite(satCfg.dividendDropThresholdPct) ||
      satCfg.dividendDropThresholdPct < 1 ||
      satCfg.dividendDropThresholdPct > 80 ||
      !Number.isFinite(satCfg.dividendOverdueFactor) ||
      satCfg.dividendOverdueFactor < 1.1 ||
      satCfg.dividendOverdueFactor > 4
    ) {
      return res.status(400).json({ error: 'Parámetros Núcleo-Satélite inválidos.' });
    }
    satCfg.excludeLastMonthInMomentum = Boolean(satCfg.excludeLastMonthInMomentum);
    if (
      ![next.modeConfig.confirmationWeeks, next.modeConfig.cooldownDays].every(Number.isInteger) ||
      next.modeConfig.confirmationWeeks < 2 ||
      next.modeConfig.confirmationWeeks > 12 ||
      next.modeConfig.cooldownDays < 7 ||
      next.modeConfig.cooldownDays > 365
    ) {
      return res.status(400).json({ error: 'Confirmaciones: 2 a 12 semanas. Espera: 7 a 365 días.' });
    }
    const cfg = next.modeConfig;
    if (body.funds || body.sliders?.sliderAltoPct != null || body.sliders?.sliderMedioVsBajoPct != null) {
      cfg.targetWeights = null;
    }
    const invalid = (v: number, min: number, max: number) => !Number.isFinite(v) || v < min || v > max;
    if (
      invalid(cfg.targetAltoCount, 1, 10) ||
      invalid(cfg.targetMedioCount, 0, 6) ||
      !Number.isInteger(cfg.targetAltoCount) ||
      !Number.isInteger(cfg.targetMedioCount) ||
      invalid(next.sliders.sliderAltoPct, 0, 100) ||
      invalid(next.sliders.sliderMedioVsBajoPct, 0, 100) ||
      invalid(next.sliders.driftThresholdPct, 1, 10) ||
      !['SWEDROE_5_25', 'FIXED'].includes(cfg.rebalanceBandMode) ||
      !['CARTERA_SOLO', 'FONDO_MAS_LIQUIDO'].includes(cfg.mode)
    ) {
      return res.status(400).json({ error: 'Configuración de riesgo inválida.' });
    }
    if (cfg.liquidCapitalEur !== current.modeConfig.liquidCapitalEur || cfg.dcaMonths !== current.modeConfig.dcaMonths) {
      cfg.period = null;
    } else {
      cfg.period = current.modeConfig.period;
    }
    if (
      ![1, 2].includes(next.telegramConfig.dailyReports) ||
      !Number.isInteger(cfg.dcaMonths) ||
      cfg.dcaMonths < 1 ||
      cfg.dcaMonths > 24 ||
      !Number.isFinite(cfg.liquidCapitalEur) ||
      cfg.liquidCapitalEur < 0 ||
      !Number.isSafeInteger(Math.round(cfg.liquidCapitalEur * 100)) ||
      Object.values<any>(cfg.verifiedFunds ?? {}).some(
        (v) => !Number.isFinite(v.minimum) || v.minimum < 0 || !Number.isFinite(v.at) || v.at > Date.now() + 60000,
      )
    ) {
      return res.status(400).json({ error: 'Revisa el efectivo, los mínimos y la frecuencia.' });
    }
    try {
      analyze(next);
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || String(err) });
    }
    savePortfolioState(next);
    refreshWeeklyReview().catch(() => null);
    return res.json(buildFullSnapshot(next));
  });

  const handleProposalOp = (isSettlementRoute: boolean) => (req: express.Request, res: express.Response) => {
    const body = req.body || {};
    const proposal = body.proposal || (body.toIsin ? body : null);
    const mode = isSettlementRoute || body.mode === 'CONFIRMED_SETTLEMENT' ? 'CONFIRMED_SETTLEMENT' : 'ESTIMATE';
    const clientRequestId = body.clientRequestId ? String(body.clientRequestId) : null;
    const replaceOpId = body.replaceOpId ? String(body.replaceOpId) : null;
    const state = loadPortfolioState();
    const cfs = loadCounterfactuals();

    if (clientRequestId && (state.processedRequests || []).some((r) => r.key === clientRequestId)) {
      return res.json({ ...buildFullSnapshot(state), idempotentReplay: true });
    }
    try {
      checkRevision(state, body.expectedRevision);
    } catch (err: any) {
      return res.status(err.status || 409).json({ error: err.message });
    }

    let verifiedProposal = proposal;
    if (!replaceOpId) {
      if (!proposal?.toIsin || !Number.isFinite(Number(proposal.amountEur)) || Number(proposal.amountEur) <= 0) {
        return res.status(400).json({ error: 'Propuesta inválida.' });
      }
      const snap = buildFullSnapshot(state);
      const active = activeProposal(snap, proposal);
      if (active && active.fromIsin !== 'CASH-EUR' && snap.proposals.some((p: any) => p.fromIsin === 'CASH-EUR')) {
        return res.status(409).json({ error: 'Registra primero las aportaciones y revisa el saldo pendiente.' });
      }
      if (!active) return res.status(409).json({ error: 'La propuesta ha cambiado o ya se ha registrado. Actualiza la cartera.' });
      verifiedProposal = active;
    }

    try {
      const resOp = applyOperationInMemory(state, cfs, {
        proposal: verifiedProposal,
        mode,
        settlement: body.settlement || null,
        clientRequestId,
        replaceOpId,
        candidateCatalog: CANDIDATE_FUNDS,
      });
      if (!resOp.idempotentReplay) {
        commitOperationBundle({
          opId: resOp.opId,
          beforeState: state,
          beforeCounterfactuals: cfs,
          nextState: resOp.state,
          nextCounterfactuals: resOp.counterfactuals,
        });
        refreshWeeklyReview().catch(() => null);
      }
      return res.json({ ...buildFullSnapshot(resOp.state), opId: resOp.opId, idempotentReplay: resOp.idempotentReplay });
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || String(err) });
    }
  };

  app.post('/api/apply-proposal', handleProposalOp(false));
  app.post('/api/confirm-settlement', handleProposalOp(true));

  app.post('/api/undo-operation', (req, res) => {
    const body = req.body || {};
    const state = loadPortfolioState();
    const cfs = loadCounterfactuals();
    try {
      checkRevision(state, body.expectedRevision);
    } catch (err: any) {
      return res.status(err.status || 409).json({ error: err.message });
    }
    try {
      const resUndo = undoOperationInMemory(state, cfs, String(body.opId || ''));
      commitOperationBundle({
        opId: `undo_${resUndo.undoneOpId}`,
        beforeState: state,
        beforeCounterfactuals: cfs,
        nextState: resUndo.state,
        nextCounterfactuals: resUndo.counterfactuals,
      });
      refreshWeeklyReview().catch(() => null);
      return res.json(buildFullSnapshot(resUndo.state));
    } catch (err: any) {
      return res.status(400).json({ error: err?.message || String(err) });
    }
  });

  app.post('/api/sync-yahoo', async (_req, res) => {
    try {
      const state = loadPortfolioState();
      await Promise.allSettled([refreshWeeklyReview(), refreshCatalog(), syncSatelliteFeeds(state.funds, { force: true })]);
      const result = await syncAndSaveQuotes(true);
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || String(err) });
    }
  });

  app.post('/api/sync-satellite', async (_req, res) => {
    try {
      const satRes = await syncSatelliteFeeds(loadPortfolioState().funds, { force: true });
      res.json({ ...buildFullSnapshot(), satelliteSync: { syncedCount: satRes.syncedCount, errors: satRes.errors } });
    } catch (err: any) {
      res.status(500).json({ error: err?.message || String(err) });
    }
  });

  app.get('/api/bogleheads', async (req, res) => {
    try {
      const force = req.query.force === '1';
      res.json(await getBogleheadsLiveFeed(force));
    } catch (err: any) {
      res.status(500).json({ error: err?.message || String(err) });
    }
  });

  app.post('/api/telegram/send', async (req, res) => {
    try {
      const body = req.body || {};
      const state = loadPortfolioState();
      const snap = buildFullSnapshot(state);
      const active = body.proposal ? activeProposal(snap, body.proposal) : undefined;
      if (body.proposal && !active) return res.status(409).json({ error: 'Actualiza la propuesta antes de enviar.' });
      const result = await sendReport(state.telegramConfig, telegramReport(snap, active));
      res.json(result);
    } catch (err: any) {
      res.status(500).json({ error: err?.message || String(err) });
    }
  });

  // Frontend serving: Vite middleware in dev, dist/ static in production
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') return next();
      if (req.path === '/api' || req.path.startsWith('/api/')) {
        return res.status(404).json({ error: 'Endpoint API no encontrado.' });
      }
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) return res.sendFile(indexHtml);
      return res.status(404).send('Build not found');
    });
  }

  let tgTimer: ReturnType<typeof setInterval> | null = null;
  if (process.env.GF_OFFLINE !== '1') {
    const checkTg = async () => {
      try {
        const state = loadPortfolioState();
        const slot = scheduledSlot(state.telegramConfig);
        if (!slot) return;
        const snap = buildFullSnapshot(state);
        const sat = snap.summary?.satelliteAlerts || {};
        const hasDrift = snap.proposals.length > 0 || (snap.summary?.maxAbsDriftPct || 0) >= (state.telegramConfig.driftThresholdPct ?? 3) || (sat.sellCount || 0) > 0 || (sat.dividendCount || 0) > 0;
        if (hasDrift) await sendReport(state.telegramConfig, telegramReport(snap), slot);
      } catch (err: any) {
        console.warn('[Telegram programado]', err?.message || err);
      }
    };
    tgTimer = setInterval(checkTg, 5 * 60 * 1000);
    tgTimer.unref();
  }

  const server = app.listen(PORT, HOST, () => {
    console.log(`Gestor de Fondos Indexados v4.7.0 · http://${HOST}:${PORT} (${isProd ? 'producción' : 'desarrollo'})`);
  });

  server.on('error', (err: any) => {
    console.error('Error en el servidor HTTP:', err?.message || err);
    process.exit(1);
  });

  let shuttingDown = false;
  const shutdown = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[${signal}] Cerrando servidor de forma ordenada...`);
    if (tgTimer) clearInterval(tgTimer);
    const forceTimer = setTimeout(() => {
      console.warn('Tiempo de espera agotado; forzando cierre.');
      process.exit(1);
    }, 7000);
    forceTimer.unref();
    server.close((err) => {
      clearTimeout(forceTimer);
      if (err) {
        console.error('Error al cerrar el servidor HTTP:', err);
        process.exit(1);
      }
      process.exit(0);
    });
    if (typeof server.closeIdleConnections === 'function') {
      server.closeIdleConnections();
    }
  };

  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
}

start().catch((err) => {
  console.error('Error iniciando el servidor:', err);
  process.exit(1);
});
