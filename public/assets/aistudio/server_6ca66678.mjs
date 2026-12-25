// ============================================================================
// SERVER.MJS · SERVIDOR LINUX NATIVO NODE.JS (CERO DEPENDENCIAS NPM)
// Sirve la aplicación completa en http://127.0.0.1:4500 + Scheduler 24/7
// ============================================================================
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadPortfolioState, savePortfolioState, loadCounterfactuals, saveCounterfactuals, commitOperationBundle, recoverPendingJournal, scheduledSlot, sendReport, getTelegramStatus } from './storage-notify.mjs';
import { applyOperationInMemory, undoOperationInMemory, validateFundRecord, validateFundsArray } from './operations.mjs';
import { computeRegionalExposureXRay, computeWithdrawalPlan4Pct, generateIpsMarkdown } from './math-engine.mjs';
import { deductCash } from './proposals-engine.mjs';
import { analyze, validateFundValuation } from './analysis.mjs';
import { catalogFor, refreshCatalog, importCatalog } from './public-catalog.mjs';
import { evaluateCounterfactualHorizons } from './study.mjs';
import { telegramReport } from './telegram.mjs';
import { syncAllFundsWithYahoo, mergeMarketUpdates, getBogleheadsLiveFeed, lookupFundByIsin, lookupHistoricalNav, reviewMarketData, loadSatelliteCache, syncSatelliteFeeds, importSatelliteData } from './market-feeds.mjs';
import { makeReview, portfolioKey, WEEK } from './weekly-review.mjs';
import './fund-onboarding.js';
import { CANDIDATE_FUNDS, BROKERS_CATALOG, DEFAULT_SATELLITE_CONFIG, getBrokerMeta } from './config-seed.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STATIC_FILES = new Set(['index.html', 'styles.css', 'app-ui.js', 'app-sections.js', 'app-plan.js', 'app-charts.js', 'app-satellite.js', 'fund-onboarding.js', 'app-help.js']);
const PORT = Number(process.env.GF_PORT || 4500);
const HOST = process.env.GF_HOST || '127.0.0.1';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
};

function sendJson(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

function readJsonBody(req,max=1024*1024) {
  return new Promise((resolve, reject) => {
    let raw = '';
    let settled = false;
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      if (settled) return;
      raw += chunk;
      if (Buffer.byteLength(raw, 'utf8') > max) {
        settled = true;
        req.destroy();
        reject(new Error('Payload demasiado grande'));
      }
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        resolve(raw ? JSON.parse(raw) : {});
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

let reviewing;
function refreshWeeklyReview() {
  if (process.env.GF_OFFLINE==='1') return;
  if (reviewing) return reviewing;
  const state = loadPortfolioState();
  const previous = state.weeklyReview;
  const key = portfolioKey(state);
  if (previous?.key === key && Date.now()-previous.at < WEEK) return;
  reviewing = makeReview(state, previous, Date.now(), reviewMarketData, catalogFor(state).catalog).then(review => {
    const current = loadPortfolioState();
    if (portfolioKey(current) === key) {
      current.weeklyReview = review;
      savePortfolioState(current);
    }
  }).catch(error => console.error('[Revisión semanal]',error.message)).finally(()=>{ reviewing = null; });
  return reviewing;
}

function buildFullSnapshot(state, now = Date.now()) {
  const source = catalogFor(state, now);
  const satFeed = loadSatelliteCache();
  const snap=analyze(state, now, source, satFeed);
  const {analyzed,summary}=snap;
  const navByIsin = new Map(state.funds.filter((f) => f.navCurrent > 0).map((f) => [f.isin, f.navCurrent]));
  const counterfactuals = loadCounterfactuals().map((c) => {
    const fNow = navByIsin.get(c.fromIsin), tNow = navByIsin.get(c.toIsin);
    if (!(c.fromEntryNav > 0 && c.toEntryNav > 0 && fNow > 0 && tNow > 0)) return c;
    const actual = Math.round(c.amountTransferredEur * (tNow / c.toEntryNav) * 100) / 100;
    const oldVal = Math.round(c.amountTransferredEur * (fNow / c.fromEntryNav) * 100) / 100;
    return { ...c, actualValueNowEur: actual, counterfactualOldFundValueEur: oldVal, netAlphaGeneratedEur: Math.round((actual - oldVal) * 100) / 100 };
  });
  const counterfactualStudy = evaluateCounterfactualHorizons(counterfactuals, state.funds, state.weeklyReview?.histories, source.catalog, now);
  const bogleheadsAudit = {
    xray: computeRegionalExposureXRay(analyzed),
    withdrawal4Pct: computeWithdrawalPlan4Pct(summary.totalCapitalWithLiquidEur, 4.0, analyzed),
    ipsMarkdown: generateIpsMarkdown(summary, analyzed, state.modeConfig, state.sliders),
  };
  const {botToken,chatId,...telegram}=state.telegramConfig;
  const safeLedger=(state.operationsLedger||[]).map(({beforeSlice,...entry})=>entry);
  const safeState = {...state,operationsLedger:safeLedger,processedRequests:undefined,
    weeklyReview:state.weeklyReview && {...state.weeklyReview,histories:undefined},
    telegramConfig:{...telegram,hasBotToken:!!botToken,hasChatId:!!chatId}};
  const telegramStatus = getTelegramStatus(state.telegramConfig, undefined, now);
  return { state: safeState, ...snap, telegramPreview:telegramReport(snap), telegramStatus, counterfactuals, counterfactualStudy, bogleheadsAudit, candidates: CANDIDATE_FUNDS,brokers:BROKERS_CATALOG.map(b=>b.id) };
}

function activeProposal(snap,p) {
  return snap.proposals.find(a=>['id','amountEur','fromIsin','toIsin','fromFundId','toFundId'].every(k=>a[k]===p[k]));
}

function checkRevision(state, expectedRevision) {
  if (expectedRevision != null && Number(expectedRevision) !== Number(state.revision || 0)) {
    const err = Error('La cartera cambió en otra ventana o proceso. Actualiza antes de guardar.');
    err.status = 409;
    throw err;
  }
}

async function syncAndSaveQuotes(snapshot=true) {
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
}

const server = http.createServer(async (req, res) => {
  try {
    const urlObj = new URL(req.url, `http://${HOST}:${PORT}`);
    const pathname = urlObj.pathname;

    if (pathname.startsWith('/api/') && ![HOST,'localhost','127.0.0.1'].includes(req.headers.host?.split(':')[0]))
      return sendJson(res,403,{error:'Servidor desconocido.'});
    if (req.method!=='GET' && req.headers.origin && req.headers.origin!=='http://'+req.headers.host)
      return sendJson(res,403,{error:'Origen no autorizado.'});
    if (pathname === '/api/v1/portfolio/analyze-and-rebalance' && ['GET','POST'].includes(req.method)) {
      const state=loadPortfolioState();
      if (req.method==='POST') {
        const {targetWeights,monthly_contribution_eur:cash}=await readJsonBody(req);
        if (targetWeights) state.modeConfig.targetWeights=targetWeights;
        if (cash!==undefined) {
          if (!Number.isFinite(cash) || cash<0) return sendJson(res,400,{error:'Aportación inválida.'});
          Object.assign(state.modeConfig,{mode:'FONDO_MAS_LIQUIDO',liquidCapitalEur:cash,dcaMonths:1,period:null});
        }
      }
      try { return sendJson(res,200,analyze(state).analysis); }
      catch (error) {return sendJson(res,400,{error:error.message});}
    }
    if (pathname==='/api/catalog' && req.method==='POST') {
      const rows=await readJsonBody(req,32*1024*1024);
      try {importCatalog(rows);} catch (err) {return sendJson(res,400,{error:err.message});}
      return sendJson(res,200,buildFullSnapshot(loadPortfolioState()));
    }
    if (pathname === '/api/health') {
      return sendJson(res, 200, { ok: true, version: '4.7.0', host: HOST, port: PORT, dir: __dirname });
    }

    if (pathname === '/api/state' && req.method === 'GET') {
      return sendJson(res, 200, buildFullSnapshot(loadPortfolioState()));
    }

    if (pathname === '/api/fund-lookup' && req.method === 'GET') {
      const { isin, morningstarId, currency, date } = Object.fromEntries(urlObj.searchParams);
      try {
        const cur = currency || 'EUR';
        const data = await lookupFundByIsin(isin, morningstarId, cur);
        if (date && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
          if (data.navDate === date && data.navCurrent > 0) {
            Object.assign(data, { historicalNav: data.navCurrent, historicalDate: data.navDate, historicalCurrency: cur, historicalSource: data.quoteSource });
          } else {
            const hist = await lookupHistoricalNav(data.isin, cur, date, data.ftXid);
            if (hist) Object.assign(data, hist);
          }
        }
        return sendJson(res, 200, data);
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (pathname === '/api/funds' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const { expectedRevision, ...rawFund } = body || {};
      let fund;
      try {
        fund = validateFundRecord(rawFund);
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
      if (!/^fund-[0-9]+-[a-z0-9]+$/.test(fund.id) || ![fund.investedEur, fund.units, fund.purchasePrice].every((n) => Number.isFinite(n) && n > 0)) {
        return sendJson(res, 400, { error: 'Revisa los datos del fondo.' });
      }
      const state = loadPortfolioState();
      try { checkRevision(state, expectedRevision); } catch (err) { return sendJson(res, err.status || 409, { error: err.message }); }
      if (!state.funds.some((item) => item.id === fund.id)) {
        state.modeConfig.targetWeights=null;
        state.funds.push({ ...fund, custodyFeePct: getBrokerMeta(fund.broker).custodyPct });
        state.revision = (Number(state.revision) || 0) + 1;
        savePortfolioState(state);
      }
      return sendJson(res, 200, buildFullSnapshot(state));
    }

    if (pathname === '/api/funds' && req.method === 'PATCH') {
      const { id, field, value, expectedRevision } = await readJsonBody(req);
      const state = loadPortfolioState();
      try { checkRevision(state, expectedRevision); } catch (err) { return sendJson(res, err.status || 409, { error: err.message }); }
      const fund = state.funds.find((item) => item.id === id);
      if (!fund) return sendJson(res, 404, { error: 'El fondo ya no está en la cartera.' });
      if (field === 'valuationMode' && value === 'auto') {
        fund.valuationSource = 'auto';
        delete fund.valuationConfirmedAt;
        if ((fund.purchaseCurrency ?? 'EUR') === 'EUR' && fund.units > 0 && fund.navCurrent > 0) {
          fund.currentValueEur = Math.round(fund.units * fund.navCurrent * 100) / 100;
        }
        const checked = validateFundValuation({ ...fund, valuationPending: false }, Date.now());
        fund.valuationPending = checked.valuationPending;
        fund.valuationReason = checked.valuationReason;
        state.revision = (Number(state.revision) || 0) + 1;
        savePortfolioState(state);
        return sendJson(res, 200, buildFullSnapshot(state));
      }
      const isFee = field === 'terPct';
      if (!['investedEur', 'currentValueEur', 'terPct'].includes(field) ||
          !(isFee && value === null) && (!Number.isFinite(value) || value < 0 || (isFee && value > 100))) {
        return sendJson(res, 400, { error: 'Introduce un valor válido.' });
      }
      fund[field] = value;
      if (field === 'investedEur' && Array.isArray(fund.lots) && fund.lots.length) {
        const oldSum = fund.lots.reduce((s, l) => s + Number(l.costEur ?? l.investedEur ?? 0), 0);
        const totalCents = Math.round(value * 100);
        let accCents = 0;
        fund.lots = fund.lots.map((l, i) => {
          const isLast = i === fund.lots.length - 1;
          const prev = Number(l.costEur ?? l.investedEur ?? 0);
          const c = isLast
            ? Math.max(0, totalCents - accCents)
            : oldSum > 0 ? Math.round((totalCents * prev) / oldSum) : Math.round(totalCents / fund.lots.length);
          accCents += c;
          const eur = c / 100;
          return {
            ...l,
            costEur: eur,
            investedEur: eur,
            buyNav: l.units > 0 ? eur / l.units : l.buyNav,
            incompleteHistory: fund.lots.length > 1 ? true : Boolean(l.incompleteHistory),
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
      return sendJson(res, 200, buildFullSnapshot(state));
    }

    if (pathname === '/api/state' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const allowedTop = new Set(['funds', 'sliders', 'modeConfig', 'telegramConfig', 'expectedRevision']);
      if (!body || typeof body !== 'object' || Array.isArray(body) || Object.keys(body).some((k) => !allowedTop.has(k))) {
        return sendJson(res, 400, { error: 'Campos no permitidos en la petición.' });
      }
      const current = loadPortfolioState();
      try { checkRevision(current, body.expectedRevision); } catch (err) { return sendJson(res, err.status || 409, { error: err.message }); }
      let validatedFunds = current.funds;
      if (body.funds !== undefined) {
        try { validatedFunds = validateFundsArray(body.funds); }
        catch (err) { return sendJson(res, 400, { error: err.message }); }
      }
      const next = {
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
        telegramConfig: body.telegramConfig ? { ...current.telegramConfig, ...body.telegramConfig, botToken: body.telegramConfig.botToken || current.telegramConfig?.botToken || '' } : current.telegramConfig,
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
      if (!Number.isFinite(satCfg.coreTargetPct) || !Number.isFinite(satCfg.satelliteTargetPct) ||
          satCfg.coreTargetPct < 50 || satCfg.coreTargetPct > 95 || satCfg.satelliteTargetPct < 5 || satCfg.satelliteTargetPct > 50 ||
          Math.abs(satCfg.coreTargetPct + satCfg.satelliteTargetPct - 100) > 0.05 ||
          !Number.isInteger(satCfg.topK) || satCfg.topK < 1 || satCfg.topK > 5 ||
          !Number.isInteger(satCfg.buyIntervalDays) || satCfg.buyIntervalDays < 3 || satCfg.buyIntervalDays > 60 ||
          !Number.isFinite(satCfg.estimatedSpreadPct) || satCfg.estimatedSpreadPct < 0 || satCfg.estimatedSpreadPct > 5 ||
          !Number.isFinite(satCfg.brokerCommissionEur) || satCfg.brokerCommissionEur < 0 || satCfg.brokerCommissionEur > 100 ||
          !Number.isFinite(satCfg.dividendDropThresholdPct) || satCfg.dividendDropThresholdPct < 1 || satCfg.dividendDropThresholdPct > 80 ||
          !Number.isFinite(satCfg.dividendOverdueFactor) || satCfg.dividendOverdueFactor < 1.1 || satCfg.dividendOverdueFactor > 4) {
        return sendJson(res, 400, { error: 'Parámetros Núcleo-Satélite inválidos.' });
      }
      satCfg.excludeLastMonthInMomentum = Boolean(satCfg.excludeLastMonthInMomentum);
      if (![next.modeConfig.confirmationWeeks, next.modeConfig.cooldownDays].every(Number.isInteger) ||
          next.modeConfig.confirmationWeeks < 2 || next.modeConfig.confirmationWeeks > 12 ||
          next.modeConfig.cooldownDays < 7 || next.modeConfig.cooldownDays > 365) return sendJson(res,400,{error:'Confirmaciones: 2 a 12 semanas. Espera: 7 a 365 días.'});
      const cfg=next.modeConfig;
      if (body.funds || body.sliders?.sliderAltoPct!=null || body.sliders?.sliderMedioVsBajoPct!=null) cfg.targetWeights=null;
      const invalid=(v,min,max)=>!Number.isFinite(v) || v<min || v>max;
      if (invalid(cfg.targetAltoCount,1,10) || invalid(cfg.targetMedioCount,0,6) ||
          !Number.isInteger(cfg.targetAltoCount) || !Number.isInteger(cfg.targetMedioCount) ||
          invalid(next.sliders.sliderAltoPct,0,100) || invalid(next.sliders.sliderMedioVsBajoPct,0,100) ||
          invalid(next.sliders.driftThresholdPct,1,10) || !['SWEDROE_5_25','FIXED'].includes(cfg.rebalanceBandMode) ||
          !['CARTERA_SOLO','FONDO_MAS_LIQUIDO'].includes(cfg.mode))
        return sendJson(res,400,{error:'Configuración de riesgo inválida.'});
      if (cfg.liquidCapitalEur!==current.modeConfig.liquidCapitalEur || cfg.dcaMonths!==current.modeConfig.dcaMonths) cfg.period=null;
      else cfg.period=current.modeConfig.period;
      if (![1,2].includes(next.telegramConfig.dailyReports) || !Number.isInteger(cfg.dcaMonths) ||
          cfg.dcaMonths<1 || cfg.dcaMonths>24 || !Number.isFinite(cfg.liquidCapitalEur) || cfg.liquidCapitalEur<0 ||
          !Number.isSafeInteger(Math.round(cfg.liquidCapitalEur*100)) ||
          Object.values(cfg.verifiedFunds??{}).some(v=>!Number.isFinite(v.minimum) || v.minimum<0 || !Number.isFinite(v.at) || v.at>Date.now()+60000))
        return sendJson(res,400,{error:'Revisa el efectivo, los mínimos y la frecuencia.'});
      try {analyze(next);} catch(error) {return sendJson(res,400,{error:error.message});}
      savePortfolioState(next);
      refreshWeeklyReview();
      return sendJson(res, 200, buildFullSnapshot(next));
    }

    if ((pathname === '/api/apply-proposal' || pathname === '/api/confirm-settlement') && req.method === 'POST') {
      const body = await readJsonBody(req);
      const isSettlementRoute = pathname === '/api/confirm-settlement';
      const proposal = body?.proposal || (body?.toIsin ? body : null);
      const mode = isSettlementRoute || body?.mode === 'CONFIRMED_SETTLEMENT' ? 'CONFIRMED_SETTLEMENT' : 'ESTIMATE';
      const clientRequestId = body?.clientRequestId ? String(body.clientRequestId) : null;
      const replaceOpId = body?.replaceOpId ? String(body.replaceOpId) : null;
      const state = loadPortfolioState();
      const cfs = loadCounterfactuals();

      if (clientRequestId && (state.processedRequests || []).some((r) => r.key === clientRequestId)) {
        return sendJson(res, 200, { ...buildFullSnapshot(state), idempotentReplay: true });
      }
      try { checkRevision(state, body?.expectedRevision); } catch (err) { return sendJson(res, err.status || 409, { error: err.message }); }

      let verifiedProposal = proposal;
      if (!replaceOpId) {
        if (!proposal?.toIsin || !Number.isFinite(Number(proposal.amountEur)) || Number(proposal.amountEur) <= 0) {
          return sendJson(res, 400, { error: 'Propuesta inválida.' });
        }
        const snap = buildFullSnapshot(state);
        const active = activeProposal(snap, proposal);
        if (active && active.fromIsin !== 'CASH-EUR' && snap.proposals.some((p) => p.fromIsin === 'CASH-EUR')) {
          return sendJson(res, 409, { error: 'Registra primero las aportaciones y revisa el saldo pendiente.' });
        }
        if (!active) return sendJson(res, 409, { error: 'La propuesta ha cambiado o ya se ha registrado. Actualiza la cartera.' });
        verifiedProposal = active;
      }

      try {
        const resOp = applyOperationInMemory(state, cfs, {
          proposal: verifiedProposal,
          mode,
          settlement: body?.settlement || null,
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
          refreshWeeklyReview();
        }
        return sendJson(res, 200, { ...buildFullSnapshot(resOp.state), opId: resOp.opId, idempotentReplay: resOp.idempotentReplay });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (pathname === '/api/undo-operation' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const state = loadPortfolioState();
      const cfs = loadCounterfactuals();
      try { checkRevision(state, body?.expectedRevision); } catch (err) { return sendJson(res, err.status || 409, { error: err.message }); }
      try {
        const resUndo = undoOperationInMemory(state, cfs, String(body?.opId || ''));
        commitOperationBundle({
          opId: `undo_${resUndo.undoneOpId}`,
          beforeState: state,
          beforeCounterfactuals: cfs,
          nextState: resUndo.state,
          nextCounterfactuals: resUndo.counterfactuals,
        });
        refreshWeeklyReview();
        return sendJson(res, 200, buildFullSnapshot(resUndo.state));
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (pathname === '/api/sync-yahoo' && req.method === 'POST') {
      const state = loadPortfolioState();
      await Promise.all([refreshWeeklyReview(), refreshCatalog(), syncSatelliteFeeds(state.funds, { force: true }).catch(() => null)]);
      const result = await syncAndSaveQuotes();
      return sendJson(res, 200, result);
    }

    if (pathname === '/api/sync-satellite' && req.method === 'POST') {
      const satRes = await syncSatelliteFeeds(loadPortfolioState().funds, { force: true });
      return sendJson(res, 200, { ...buildFullSnapshot(loadPortfolioState()), satelliteSync: { syncedCount: satRes.syncedCount, errors: satRes.errors } });
    }

    if (pathname === '/api/satellite-data' && req.method === 'POST') {
      const body = await readJsonBody(req, 16 * 1024 * 1024);
      try {
        const imported = importSatelliteData(body);
        return sendJson(res, 200, { ...buildFullSnapshot(loadPortfolioState()), importedCount: imported.importedCount });
      } catch (err) {
        return sendJson(res, 400, { error: err.message });
      }
    }

    if (pathname === '/api/bogleheads' && req.method === 'GET') {
      const force = urlObj.searchParams.get('force') === '1';
      const feed = await getBogleheadsLiveFeed(force);
      return sendJson(res, 200, feed);
    }

    if (pathname === '/api/telegram/send' && req.method === 'POST') {
      const body = await readJsonBody(req);
      const state = loadPortfolioState();
      const snap = buildFullSnapshot(state);
      const active=body.proposal && activeProposal(snap,body.proposal);
      if (body.proposal && !active) return sendJson(res,409,{error:'Actualiza la propuesta antes de enviar.'});
      const result=await sendReport(state.telegramConfig,telegramReport(snap,active));
      return sendJson(res, 200, result);
    }

    // Static files from root (whitelist prevents exposing config/state JSONs)
    const safeRel = pathname === '/' ? 'index.html' : pathname.replace(/^\/+/, '');
    if (STATIC_FILES.has(safeRel)) {
      const filePath = path.join(__dirname, safeRel);
      if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
        const ext = path.extname(filePath);
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
        return fs.createReadStream(filePath).pipe(res);
      }
    }

    res.writeHead(404);
    res.end('Not found');
  } catch (err) {
    sendJson(res, 500, { ok: false, error: err.message });
  }
});

// Cada franja se registra en disco tras confirmar la entrega. Horario peninsular.
let running=false, lastSync=Date.now(), checkedSlot;
async function tick() {
  if (running) return;
  running=true;
  try {
    const slot=scheduledSlot(loadPortfolioState().telegramConfig);
    if ((slot && slot!==checkedSlot) || Date.now()-lastSync>=12*3600000) {
      checkedSlot=slot;
      lastSync=Date.now();
      await Promise.allSettled([refreshWeeklyReview(),refreshCatalog(),syncAndSaveQuotes(false),syncSatelliteFeeds(loadPortfolioState().funds, { force: false }),getBogleheadsLiveFeed()]);
    }
    if (slot) {
      const state=loadPortfolioState();
      const result=await sendReport(state.telegramConfig,telegramReport(analyze(state)),slot);
      if (!result.ok) console.warn(result.detail);
    }
  } catch (err) { console.error('[Gestor de Fondos]',err.message); }
  finally {running=false;}
}

const recovered = recoverPendingJournal();
if (recovered.recovered) console.warn('[Recuperación journal]', recovered.action, recovered.opId);

server.listen(PORT, HOST, () => {
  if (process.env.GF_OFFLINE!=='1') {
    refreshWeeklyReview();
    refreshCatalog().catch(()=>console.warn("Revisa el catálogo."));
    tick();
    setInterval(tick,60000);
  }
  console.log('Gestor de Fondos · http://'+HOST+':'+PORT);
});
