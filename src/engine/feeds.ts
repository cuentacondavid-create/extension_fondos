// ============================================================================
// SRC/ENGINE/FEEDS.TS · PERSISTENCIA ATÓMICA, CATÁLOGO, FEEDS DE MERCADO,
// ANÁLISIS INTEGRAL Y TELEGRAM (SOLO SERVIDOR NODE.JS)
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import {
  analyzePortfolioPositions,
  calculateGlobalSummary,
  CANDIDATE_FUNDS,
  DAY_MS,
  decimal,
  DEFAULT_MODE_CONFIG,
  DEFAULT_SATELLITE_CONFIG,
  DEFAULT_SLIDERS,
  DEFAULT_TELEGRAM_CONFIG,
  diagnostics,
  INITIAL_COUNTERFACTUALS,
  INITIAL_FUNDS,
  madridDate,
  mismatchedTickers,
  normalizeIsin,
  quotePatch,
  rankCatalog,
  SATELLITE_UNIVERSE,
  validateFundValuation,
  type FundRecord,
  type PortfolioState,
  type PriceRow,
} from './core.ts';
import {
  dueSlot,
  evaluateCoreSatellite,
  periodBudget,
  portfolioKey,
  rebalance,
  resolvePlanStateLabel,
  reviewProposal,
  runStrategyComparisonStudy,
  validateList,
  WEEK_MS,
} from './strategies.ts';

const DATA_DIR = path.resolve(process.cwd(), 'data');

function ensureDataDir(): string {
  if (!fs.existsSync(DATA_DIR)) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
  }
  return DATA_DIR;
}

const dataPath = (name: string) => path.join(ensureDataDir(), name);

const STATE_FILE = () => dataPath('portfolio-state.json');
const CF_FILE = () => dataPath('counterfactual-history.json');
const TG_META_FILE = () => dataPath('telegram-meta.json');
const JOURNAL_FILE = () => dataPath('operation-journal.json');
const CATALOG_CACHE_FILE = () => dataPath('catalog-cache.json');
const YAHOO_CACHE_FILE = () => dataPath('yahoo-cache.json');
const BH_CACHE_FILE = () => dataPath('bogleheads-cache.json');
const SAT_CACHE_FILE = () => dataPath('satellite-cache.json');

const CACHE_TTL_MS = 6 * 3600 * 1000;
const SATELLITE_TTL_MS = CACHE_TTL_MS;
const LOOKUP_TTL_MS = 5 * 60 * 1000;
const CONCURRENCY_LIMIT = 6;

const DEFAULT_BOGLEHEADS_FALLBACK = {
  ok: true,
  fetchedAt: '2026-12-22T08:45:34.706Z',
  nextRefreshHours: 6,
  fromCache: true,
  articles: [
    { source: 'GUIA_BLOG', title: 'Comparativa de fondos indexados (2025)', link: 'https://bogleheads.es/comparativa-indexados-2024', publishedAt: '2025-01-23' },
    { source: 'GUIA_BLOG', title: 'Piloto automático, de verdad', link: 'https://bogleheads.es/pilot-automatico-de-verdad', publishedAt: '2021-08-12' },
    { source: 'GUIA_BLOG', title: 'Comparativa de gestoras', link: 'https://bogleheads.es/comparativa-de-gestoras', publishedAt: '2021-01-22' },
    { source: 'GUIA_BLOG', title: 'Diferencia entre clase Inversor y clase Institucional', link: 'https://bogleheads.es/diferencia-entre-clase-inversor-y-clase-institucional', publishedAt: '2020-12-25' },
    { source: 'GUIA_BLOG', title: '¿Es buen momento para invertir?', link: 'https://bogleheads.es/es-buen-momento-para-invertir', publishedAt: '2020-12-22' },
  ],
  forumTopics: [
    { source: 'FORO_ESPANA', title: 'Que MCSI WORLD coger?', link: 'https://bogleheads.es/foro/viewtopic.php?p=24109#p24109', publishedAt: '2026-12-21' },
    { source: 'FORO_ESPANA', title: 'Bienvenida y presentaciones', link: 'https://bogleheads.es/foro/viewtopic.php?p=24108#p24108', publishedAt: '2026-12-19' },
    { source: 'FORO_ESPANA', title: 'Openbank- Traspaso de PP con 5% de bonificación', link: 'https://bogleheads.es/foro/viewtopic.php?p=24105#p24105', publishedAt: '2026-12-16' },
    { source: 'FORO_ESPANA', title: 'Carteras personales', link: 'https://bogleheads.es/foro/viewtopic.php?p=24100#p24100', publishedAt: '2026-12-13' },
  ],
};

// ----------------------------------------------------------------------------
// 1. PERSISTENCIA ATÓMICA, JOURNAL DE DOS FASES Y TELEGRAM
// ----------------------------------------------------------------------------
export function atomicWriteJson(filePath: string, payload: unknown): void {
  const dir = path.dirname(filePath);
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2, 6)}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload), { mode: 0o600, flag: 'wx' });
  fs.renameSync(tmpPath, filePath);
}

function loadJson<T>(file: string, initial: T, valid: (data: any) => boolean): T {
  if (!fs.existsSync(file)) atomicWriteJson(file, initial);
  const data = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!valid(data)) throw new Error('Formato inválido en ' + path.basename(file) + '. Se conserva el original.');
  return data;
}

export function normalizeLoadedState(state: Partial<PortfolioState>): PortfolioState {
  const envToken = process.env.GF_TELEGRAM_BOT_TOKEN || '';
  const envChat = process.env.GF_TELEGRAM_CHAT_ID || '';
  const rawTg = state.telegramConfig || DEFAULT_TELEGRAM_CONFIG;
  const botToken = rawTg.botToken || envToken;
  const chatId = rawTg.chatId || envChat;

  return {
    weeklyReview: null,
    rotationDates: {},
    revision: 0,
    operationsLedger: [],
    processedRequests: [],
    funds: Array.isArray(state.funds) ? state.funds : INITIAL_FUNDS,
    ...state,
    sliders: { ...DEFAULT_SLIDERS, ...state.sliders },
    modeConfig: {
      ...DEFAULT_MODE_CONFIG,
      ...state.modeConfig,
      satelliteConfig: {
        ...DEFAULT_SATELLITE_CONFIG,
        ...state.modeConfig?.satelliteConfig,
      },
    },
    telegramConfig: {
      ...DEFAULT_TELEGRAM_CONFIG,
      ...rawTg,
      botToken,
      chatId,
    },
  };
}

export function loadPortfolioState(stateFile = STATE_FILE()): PortfolioState {
  const state = loadJson(
    stateFile,
    {
      funds: INITIAL_FUNDS,
      sliders: DEFAULT_SLIDERS,
      modeConfig: DEFAULT_MODE_CONFIG,
      telegramConfig: DEFAULT_TELEGRAM_CONFIG,
    },
    (s) => Array.isArray(s?.funds),
  );
  return normalizeLoadedState(state);
}

export const savePortfolioState = (state: PortfolioState, stateFile = STATE_FILE()) => atomicWriteJson(stateFile, state);
export const loadCounterfactuals = (cfFile = CF_FILE()): any[] => loadJson(cfFile, INITIAL_COUNTERFACTUALS, Array.isArray);
export const saveCounterfactuals = (list: any[], cfFile = CF_FILE()) => atomicWriteJson(cfFile, list);

export function commitOperationBundle({
  stateFile = STATE_FILE(),
  cfFile = CF_FILE(),
  journalFile = JOURNAL_FILE(),
  opId,
  beforeState,
  beforeCounterfactuals,
  nextState,
  nextCounterfactuals,
}: {
  stateFile?: string;
  cfFile?: string;
  journalFile?: string;
  opId: string;
  beforeState: PortfolioState;
  beforeCounterfactuals: any[];
  nextState: PortfolioState;
  nextCounterfactuals: any[];
}) {
  atomicWriteJson(journalFile, {
    status: 'PREPARED',
    opId,
    preparedAt: Date.now(),
    beforeState,
    beforeCounterfactuals,
    nextState,
    nextCounterfactuals,
  });
  atomicWriteJson(stateFile, nextState);
  atomicWriteJson(cfFile, nextCounterfactuals);
  atomicWriteJson(journalFile, { status: 'COMMITTED', opId, committedAt: Date.now() });
}

export function recoverPendingJournal({
  stateFile = STATE_FILE(),
  cfFile = CF_FILE(),
  journalFile = JOURNAL_FILE(),
} = {}) {
  if (!fs.existsSync(journalFile)) return { recovered: false };
  try {
    const journal = JSON.parse(fs.readFileSync(journalFile, 'utf8'));
    if (journal?.status !== 'PREPARED') return { recovered: false };
    const curState = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : null;
    const stateCommitted = Boolean(
      curState &&
        (curState.revision === journal.nextState?.revision ||
          (curState.operationsLedger || []).some((o: any) => o.opId === journal.opId)),
    );
    if (stateCommitted) {
      atomicWriteJson(cfFile, journal.nextCounterfactuals);
      atomicWriteJson(journalFile, { status: 'COMMITTED', opId: journal.opId, recoveredAt: Date.now(), action: 'completed_cf' });
      return { recovered: true, action: 'completed_cf', opId: journal.opId };
    }
    atomicWriteJson(stateFile, journal.beforeState);
    atomicWriteJson(cfFile, journal.beforeCounterfactuals);
    atomicWriteJson(journalFile, { status: 'ROLLED_BACK', opId: journal.opId, recoveredAt: Date.now(), action: 'rolled_back' });
    return { recovered: true, action: 'rolled_back', opId: journal.opId };
  } catch (err: any) {
    return { recovered: false, error: err?.message || String(err) };
  }
}

function readMeta(metaFile = TG_META_FILE()): Record<string, any> {
  if (!fs.existsSync(metaFile)) return {};
  try {
    return JSON.parse(fs.readFileSync(metaFile, 'utf8')) || {};
  } catch {
    return {};
  }
}

export function getTelegramStatus(cfg: any = {}, metaFile = TG_META_FILE(), now = Date.now()) {
  const meta = readMeta(metaFile);
  if (!cfg.botToken || !cfg.chatId) return { status: 'UNCONFIGURED', label: 'Sin configurar', ...meta };
  if (now < (meta.retryUntilMs || 0)) return { status: 'FAILED', label: 'En espera (reintento)', ...meta };
  if (meta.lastStatus === 'FAILED') return { status: 'FAILED', label: 'Fallido', ...meta };
  const slotNow = dueSlot(cfg, meta, new Date(now));
  if (slotNow) return { status: 'PENDING', label: 'Pendiente de envío', pendingSlot: slotNow, ...meta };
  if (meta.lastStatus === 'SENT' || meta.lastSentAt) return { status: 'SENT', label: 'Enviado', ...meta };
  return { status: 'PENDING', label: 'Pendiente', ...meta };
}

export const scheduledSlot = (cfg: any, metaFile = TG_META_FILE(), now = new Date()) => dueSlot(cfg, readMeta(metaFile), now);

let sendingTelegram = false;
export async function sendReport(
  cfg: any,
  text: string,
  slot: string | null = null,
  post: typeof fetch = fetch,
  metaFile = TG_META_FILE(),
  nowDate = new Date(),
) {
  if (!cfg.botToken || !cfg.chatId) {
    return {
      ok: false,
      status: 'FAILED',
      detail: 'Configura GF_TELEGRAM_BOT_TOKEN y GF_TELEGRAM_CHAT_ID en las variables de entorno del servidor.',
    };
  }
  if (sendingTelegram) return { ok: false, status: 'PENDING', detail: 'Ya hay un envío en curso.' };
  const meta = readMeta(metaFile);
  if (slot && slot !== dueSlot(cfg, meta, nowDate)) return { ok: false, status: 'PENDING', detail: 'Fuera del horario de envío.' };
  const now = nowDate.getTime();
  if (now < (meta.retryUntilMs || 0)) return { ok: false, status: 'FAILED', detail: 'Telegram ha pedido esperar antes del próximo envío.' };
  sendingTelegram = true;
  try {
    const res = await post('https://api.telegram.org/bot' + cfg.botToken + '/sendMessage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(8500),
      body: JSON.stringify({ chat_id: cfg.chatId, text, disable_web_page_preview: true }),
    });
    const data: any = await res.json().catch(() => ({}));
    if (res.ok && data.ok) {
      atomicWriteJson(metaFile, {
        ...meta,
        lastSentAt: now,
        lastAttemptAt: now,
        lastStatus: 'SENT',
        lastDetail: 'Mensaje entregado en Telegram.',
        retryUntilMs: 0,
        ...(slot ? { lastSlot: slot } : {}),
      });
      return { ok: true, status: 'SENT', detail: 'Mensaje entregado en Telegram.' };
    }
    const seconds = res.status === 429 ? Math.max(5, Number(data.parameters?.retry_after) || 30) : 900;
    const detail = 'Telegram HTTP ' + res.status + '. Espera ' + seconds + ' segundos.';
    atomicWriteJson(metaFile, { ...meta, lastAttemptAt: now, lastStatus: 'FAILED', lastDetail: detail, retryUntilMs: now + seconds * 1000 });
    return { ok: false, status: 'FAILED', detail };
  } catch {
    const detail = 'No se pudo confirmar la entrega en Telegram.';
    atomicWriteJson(metaFile, { ...meta, lastAttemptAt: now, lastStatus: 'FAILED', lastDetail: detail, retryUntilMs: now + 900000 });
    return { ok: false, status: 'FAILED', detail };
  } finally {
    sendingTelegram = false;
  }
}

// ----------------------------------------------------------------------------
// 2. CATÁLOGO PÚBLICO V3
// ----------------------------------------------------------------------------
let catalogMem: any = null;
let catalogMtime: number | null = null;

function readCatalogCache(): Record<string, any> {
  const file = CATALOG_CACHE_FILE();
  const stat = fs.statSync(file, { throwIfNoEntry: false });
  if (!stat) return {};
  if (catalogMtime !== stat.mtimeMs) {
    try {
      catalogMem = JSON.parse(fs.readFileSync(file, 'utf8'));
    } catch {
      catalogMem = {};
    }
    catalogMtime = stat.mtimeMs;
  }
  return catalogMem || {};
}

const CATALOG_SOURCES: Record<string, number> = { catalog: 7, master: 30, kid: 90, series: 1, exposure: 30 };
const CATALOG_SECTIONS = ['myinvestor_meta', 'clasificacion', 'estructura', 'costes_y_replica'];

function mergeCatalogEntity(a: any, b: any) {
  const result = { ...a, ...b };
  for (const k of CATALOG_SECTIONS) result[k] = { ...a?.[k], ...b?.[k] };
  return result;
}

export function importCatalog(input: unknown) {
  const rows = validateList(input);
  atomicWriteJson(CATALOG_CACHE_FILE(), { ...readCatalogCache(), catalog: { at: Date.now(), rows } });
  catalogMtime = null;
}

export async function refreshCatalog() {
  for (const [source, days] of Object.entries(CATALOG_SOURCES)) {
    const url = process.env['GF_' + source.toUpperCase() + '_URL'];
    if (!url || Date.now() - (readCatalogCache()[source]?.at || 0) < days * DAY_MS) continue;
    try {
      if (new URL(url).protocol !== 'https:') throw new Error('Usa HTTPS');
      const last = readCatalogCache()[source]?.at;
      const response = await fetch(url, { signal: AbortSignal.timeout(25000), redirect: 'error' });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      const rows = validateList(await response.json());
      if (readCatalogCache()[source]?.at !== last) continue;
      atomicWriteJson(CATALOG_CACHE_FILE(), { ...readCatalogCache(), [source]: { at: Date.now(), rows } });
      catalogMtime = null;
    } catch {
      console.warn('Sin actualización del catálogo', source);
    }
  }
}

const CATALOG_FACTS: Array<[string, string, number, number, number, boolean]> = [
  ['IE00B18GC888', 'RF_GLOBAL', 1560, 154, 0.15, true],
  ['IE0032126645', 'RV_DESARROLLADA', 4190, 290, 0.1, false],
  ['IE0031786696', 'RV_EMERGENTE', 2020, 154, 0.23, false],
  ['IE00BYX5N771', 'RV_DESARROLLADA', 344.4273, 104, 0.1, false],
  ['IE00B42W4L06', 'RV_SMALL_CAP', 3200, 190, 0.29, false],
  ['IE0007201266', 'RV_DESARROLLADA', 1450, 240, 0.16, false],
  ['IE00BYX5NX33', 'RV_DESARROLLADA', 8600, 104, 0.12, false],
  ['IE0007987708', 'RV_DESARROLLADA', 3900, 290, 0.12, false],
  ['IE00BYX5M476', 'RV_EMERGENTE', 1800, 104, 0.2, false],
  ['IE0007286036', 'RV_DESARROLLADA', 2300, 270, 0.16, false],
  ['LU1681038243', 'RV_DESARROLLADA', 2900, 96, 0.23, false],
  ['IE00BYX5MX67', 'RV_DESARROLLADA', 7400, 104, 0.06, false],
  ['IE00B03HD191', 'RV_DESARROLLADA', 17500, 260, 0.18, false],
  ['IE00BH65QP47', 'RF_GLOBAL', 4100, 130, 0.15, true],
  ['FR0000989626', 'RF_MONETARIO', 6200, 260, 0.11, false],
];

export function catalogFor(state: PortfolioState, now = Date.now()) {
  const cache = readCatalogCache();
  const entities = new Map<string, any>();
  for (const [isin, asset, aum, months, ter, hedge] of CATALOG_FACTS) {
    const f = [...INITIAL_FUNDS, ...CANDIDATE_FUNDS].find((item) => item.isin === isin);
    if (!f) continue;
    entities.set(isin, {
      isin,
      nombre: f.name,
      gestora: f.gestora,
      as_of: '2026-12-16',
      myinvestor_meta: { tipo_producto: 'FONDO_INDEXADO', inversion_minima_eur: 1 },
      clasificacion: { clase_activo: asset, indice_referencia_id: f.benchmarkName },
      estructura: { aum_eur: aum, antiguedad_meses: months, divisa_cubierta: hedge, divisa_cotizacion: 'EUR', politica_dividendos: 'ACUMULACION' },
      costes_y_replica: { ter },
    });
  }
  const expired = Boolean(cache.catalog && now - cache.catalog.at > 7 * DAY_MS);
  for (const source of Object.keys(CATALOG_SOURCES)) {
    const entry = cache[source];
    if (!entry || now - entry.at > CATALOG_SOURCES[source] * DAY_MS) continue;
    for (const row of entry.rows) {
      const item = { ...row };
      if (source !== 'catalog') delete item.myinvestor_meta;
      entities.set(row.isin, mergeCatalogEntity(entities.get(row.isin), item));
    }
  }
  if (state.weeklyReview && now - state.weeklyReview.at < 7 * DAY_MS) {
    for (const [isin, history] of Object.entries(state.weeklyReview.histories ?? {})) {
      if (!entities.has(isin)) entities.set(isin, mergeCatalogEntity({}, { isin }));
      const item = entities.get(isin);
      item.nav_history_daily ??= history;
    }
  }
  for (const fund of state.funds) {
    let item = entities.get(fund.isin);
    if (!item && fund.broker === 'MyInvestor' && !fund.isETF && !/\bETF\b/i.test(fund.name || '')) {
      item = {
        isin: fund.isin,
        nombre: fund.name,
        gestora: fund.gestora,
        myinvestor_meta: { tipo_producto: 'FONDO_INDEXADO', inversion_minima_eur: 1 },
        clasificacion: { clase_activo: fund.riskTier === 'BAJO' ? 'RF_GLOBAL' : 'RV_DESARROLLADA', indice_referencia_id: fund.benchmarkName || fund.region || fund.shortName || fund.name },
        estructura: { divisa_cubierta: /\b(?:hedged|hdg|cubiert[oa])\b/i.test(fund.name || ''), divisa_cotizacion: fund.purchaseCurrency || 'EUR', politica_dividendos: fund.income === 'Distribution' ? 'REPARTO' : 'ACUMULACION' },
        costes_y_replica: { ter: fund.terPct ?? null },
      };
      entities.set(fund.isin, item);
    }
    if (!item) continue;
    if (Number.isFinite(fund.terPct) && (fund.feeSource === 'Manual' || item.costes_y_replica.ter == null || !cache.catalog)) {
      item.costes_y_replica.ter = fund.terPct;
    }
  }
  for (const e of entities.values()) {
    const verified = state.modeConfig.verifiedFunds?.[e.isin];
    const catalogNegative = e.myinvestor_meta.disponible === false || e.myinvestor_meta.traspasable_es === false;
    if (e.myinvestor_meta.disponible === true && e.myinvestor_meta.traspasable_es === true) {
      e.myinvestor_meta.evidenceSource ??= cache.catalog ? 'Catálogo importado' : 'Ficha semilla';
      e.myinvestor_meta.verifiedAt ??= cache.catalog?.at || null;
    }
    if (!catalogNegative && verified && Number.isFinite(verified.at) && verified.at <= now && now - verified.at < 7 * DAY_MS && Number.isFinite(verified.minimum) && verified.minimum >= 0) {
      Object.assign(e.myinvestor_meta, {
        disponible: true,
        traspasable_es: true,
        inversion_minima_eur: verified.minimum,
        evidenceSource: 'Confirmación manual MyInvestor',
        verifiedAt: verified.at,
        expiresAt: verified.at + 7 * DAY_MS,
      });
    }
  }
  return { catalog: rankCatalog([...entities.values()], state.modeConfig.capitalLimitEur ?? 1000, now), expired };
}

// ----------------------------------------------------------------------------
// 3. FEEDS DE MERCADO (YAHOO, MORNINGSTAR, FT, BOGLEHEADS, GDELT, SEC EDGAR)
// ----------------------------------------------------------------------------
const inFlight = new Map<string, Promise<any>>();
const lookupMem = new Map<string, { at: number; data: any }>();
const hostCooldownUntil = new Map<string, number>();
let yahooCacheMem: Record<string, any> | null = null;
let satCacheMem: { updatedAt: string | null; instruments: Record<string, any> } | null = null;

export function clearFeedRuntimeCaches() {
  inFlight.clear();
  lookupMem.clear();
  hostCooldownUntil.clear();
  yahooCacheMem = null;
  satCacheMem = null;
}

export async function mapWithConcurrency<T, R>(items: T[], limit: number, fn: (item: T, idx: number) => Promise<R>): Promise<R[]> {
  const results = new Array<R>(items.length);
  let idx = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (idx < items.length) {
      const cur = idx++;
      results[cur] = await fn(items[cur], cur);
    }
  });
  await Promise.all(workers);
  return results;
}

function checkHostCooldown(url: string) {
  try {
    const host = new URL(url).host;
    const until = hostCooldownUntil.get(host) || 0;
    if (Date.now() < until) {
      const sec = Math.max(1, Math.ceil((until - Date.now()) / 1000));
      throw new Error(`Espera activa del proveedor ${host} (${sec}s)`);
    }
  } catch (err: any) {
    if (err?.message?.startsWith('Espera activa')) throw err;
  }
}

function recordHostResponse(url: string, res: Response) {
  if (!res || res.status !== 429) return;
  try {
    const host = new URL(url).host;
    const ra = res.headers?.get?.('retry-after');
    let waitMs = 60000;
    if (ra) {
      const sec = Number(ra);
      if (Number.isFinite(sec) && sec > 0) waitMs = Math.min(3600000, sec * 1000);
      else {
        const dt = Date.parse(ra);
        if (Number.isFinite(dt) && dt > Date.now()) waitMs = Math.min(3600000, dt - Date.now());
      }
    }
    hostCooldownUntil.set(host, Date.now() + waitMs);
  } catch {
    // ignore
  }
}

async function fetchWithGuard(url: string, opts: RequestInit = {}) {
  checkHostCooldown(url);
  const res = await fetch(url, opts);
  recordHostResponse(url, res);
  return res;
}

function dedupeRun<T>(key: string, ttlMs: number, fn: () => Promise<T>): Promise<T> {
  const cached = lookupMem.get(key);
  if (cached && Date.now() - cached.at < ttlMs) return Promise.resolve(cached.data);
  if (inFlight.has(key)) return inFlight.get(key)!;
  const p = Promise.resolve()
    .then(fn)
    .then((data) => {
      if (ttlMs > 0) lookupMem.set(key, { at: Date.now(), data });
      return data;
    })
    .finally(() => {
      inFlight.delete(key);
    });
  inFlight.set(key, p);
  return p;
}

function readYahooCache() {
  try {
    return (yahooCacheMem ??= JSON.parse(fs.readFileSync(YAHOO_CACHE_FILE(), 'utf8')));
  } catch {
    return (yahooCacheMem = {});
  }
}

export async function fetchYahoo3yMetrics(ticker: string) {
  if (!ticker) throw new Error('Ticker vacío');
  const cache = readYahooCache();
  if (cache[ticker] && Date.now() - cache[ticker].savedAt < CACHE_TTL_MS) {
    return cache[ticker].data;
  }
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1d&range=3y`;
  const res = await fetchWithGuard(url, {
    headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64)' },
    signal: AbortSignal.timeout(8500),
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  const json: any = await res.json();
  const chart = json?.chart?.result?.[0];
  const rawAdj = chart?.indicators?.adjclose?.[0]?.adjclose || [];
  const rawCloses = rawAdj.length ? rawAdj : chart?.indicators?.quote?.[0]?.close || [];
  const rawTs = chart?.timestamp || [];

  const byTs = new Map<number, number>();
  for (let i = 0; i < rawCloses.length; i++) {
    const c = Number(rawCloses[i]);
    const ts = Number(rawTs[i]);
    if (Number.isFinite(c) && c > 0 && Number.isFinite(ts)) byTs.set(ts, c);
  }
  const valid = [...byTs.entries()].sort((a, b) => a[0] - b[0]).map(([ts, close]) => ({ close, ts }));
  if (valid.length < 640 || valid.at(-1)!.ts - valid[0].ts < 1080 * 86400) {
    throw new Error('Serie histórica insuficiente');
  }

  const first = valid[0];
  const last = valid[valid.length - 1];
  const years = Math.max(0.25, (last.ts - first.ts) / (365.25 * 86400));
  const cagr3yPct = Math.round((Math.pow(last.close / first.close, 1 / years) - 1) * 10000) / 100;

  const target1yTs = last.ts - 365.25 * 86400;
  const base1y = valid.find((p) => p.ts >= target1yTs) || valid[0];
  const return1yPct = Math.round((last.close / base1y.close - 1) * 10000) / 100;

  const rets: number[] = [];
  let peak = valid[0].close;
  let maxDd = 0;
  for (let i = 1; i < valid.length; i++) {
    rets.push(valid[i].close / valid[i - 1].close - 1);
    if (valid[i].close > peak) peak = valid[i].close;
    const dd = ((valid[i].close - peak) / peak) * 100;
    if (dd < maxDd) maxDd = dd;
  }
  const rfPct = Number.isFinite(Number(process.env.GF_RF_PCT)) ? Number(process.env.GF_RF_PCT) : 2.85;
  const rfDaily = Math.pow(1 + rfPct / 100, 1 / 252) - 1;
  const mean = rets.reduce((s, v) => s + v, 0) / Math.max(1, rets.length);
  const variance = rets.reduce((s, v) => s + Math.pow(v - mean, 2), 0) / Math.max(1, rets.length - 1);
  const std = Math.sqrt(variance);
  const volatilityPct = Math.round(std * Math.sqrt(252) * 10000) / 100;
  const sharpe3y = std > 1e-9 ? Math.round(((mean - rfDaily) / std) * Math.sqrt(252) * 100) / 100 : 0;

  const data = {
    ticker,
    cagr3yPct,
    return1yPct,
    volatilityPct,
    sharpe3y,
    maxDrawdownPct: Math.round(maxDd * 100) / 100,
    updatedAt: new Date().toISOString(),
  };
  cache[ticker] = { savedAt: Date.now(), data };
  try {
    atomicWriteJson(YAHOO_CACHE_FILE(), cache);
  } catch {
    // ignore cache write failure
  }
  return data;
}

function metricsFromNavRows(rows: Array<{ nav: number; ms: number }>) {
  if (!Array.isArray(rows) || rows.length < 640) return null;
  const last = rows[rows.length - 1];
  const slice = rows.filter((r) => r.ms >= last.ms - 3 * 365.25 * DAY_MS);
  if (slice.length < 640) return null;
  const years = Math.max(0.25, (last.ms - slice[0].ms) / (365.25 * DAY_MS));
  const cagr3yPct = Math.round((Math.pow(last.nav / slice[0].nav, 1 / years) - 1) * 10000) / 100;
  const base1y = slice.find((r) => r.ms >= last.ms - 365.25 * DAY_MS) || slice[0];
  const return1yPct = Math.round((last.nav / base1y.nav - 1) * 10000) / 100;
  const rets: number[] = [];
  let peak = slice[0].nav;
  let maxDd = 0;
  for (let i = 1; i < slice.length; i++) {
    rets.push(slice[i].nav / slice[i - 1].nav - 1);
    if (slice[i].nav > peak) peak = slice[i].nav;
    maxDd = Math.min(maxDd, ((slice[i].nav - peak) / peak) * 100);
  }
  const rfPct = Number.isFinite(Number(process.env.GF_RF_PCT)) ? Number(process.env.GF_RF_PCT) : 2.85;
  const rfDaily = Math.pow(1 + rfPct / 100, 1 / 252) - 1;
  const mean = rets.reduce((s, v) => s + v, 0) / Math.max(1, rets.length);
  const std = Math.sqrt(rets.reduce((s, v) => s + Math.pow(v - mean, 2), 0) / Math.max(1, rets.length - 1));
  return { cagr3yPct, cagrPending: false, return1yPct, volatilityPct: Math.round(std * Math.sqrt(252) * 10000) / 100, sharpe3y: std > 1e-9 ? Math.round(((mean - rfDaily) / std) * Math.sqrt(252) * 100) / 100 : 0, maxDrawdownPct: Math.round(maxDd * 100) / 100, marketMetricsPending: false };
}

export async function syncAllFundsWithYahoo(funds: FundRecord[]) {
  const errors: string[] = [];
  const updates = new Map<string, any>();
  await mapWithConcurrency(funds, CONCURRENCY_LIMIT, async (fund) => {
    try {
      const validIsin = normalizeIsin(fund.isin);
      if (validIsin && (fund.purchaseCurrency || !fund.yahooTicker || mismatchedTickers.has(fund.yahooTicker))) {
        const quote = await lookupFundByIsin(validIsin, fund.morningstarId, fund.purchaseCurrency || 'EUR');
        let metrics = null;
        if ((fund.purchaseCurrency || 'EUR') === 'EUR' && (quote.cagr3yPct == null || fund.marketMetricsPending || !fund.volatilityPct)) {
          const rev = await reviewMarketData(validIsin).catch(() => null);
          if (rev?.rows) metrics = metricsFromNavRows(rev.rows);
        }
        if (quote.navCurrent == null && quote.terPct == null && quote.cagr3yPct == null && !metrics) {
          throw new Error('Ficha no disponible por ISIN');
        }
        updates.set(fund.id, { original: fund, quote, metrics });
        return;
      }
      if (!validIsin || !fund.yahooTicker || mismatchedTickers.has(fund.yahooTicker)) {
        throw new Error('Ticker o ISIN de catálogo sin correspondencia verificada');
      }
      const m = await dedupeRun(`yahoo:${fund.yahooTicker}`, LOOKUP_TTL_MS, () => fetchYahoo3yMetrics(fund.yahooTicker!));
      const { ticker: _t, updatedAt: _u, ...metrics } = m;
      updates.set(fund.id, { original: fund, metrics });
    } catch (err: any) {
      errors.push(`${fund.shortName}: ${err?.message || String(err)}`);
      updates.set(fund.id, { original: fund, error: err?.message || String(err) });
    }
  });
  return { updates, errors };
}

export function mergeMarketUpdates(currentFunds: FundRecord[], updates: Map<string, any>) {
  let syncedCount = 0;
  const warnings: string[] = [];
  const nowIso = new Date().toISOString();
  const funds = currentFunds.map((fund) => {
    const result = updates.get(fund.id);
    if (
      !result ||
      fund.isin !== result.original.isin ||
      fund.yahooTicker !== result.original.yahooTicker ||
      fund.purchaseCurrency !== result.original.purchaseCurrency ||
      fund.morningstarId !== result.original.morningstarId
    ) {
      return fund;
    }
    if (result.error) {
      return { ...fund, lastSyncError: result.error, lastSyncAttemptAt: nowIso };
    }
    const patch = result.quote ? { ...(result.metrics || {}), ...quotePatch(fund, result.quote) } : { ...result.metrics, quoteFetchedAt: nowIso };
    if (patch.quoteWarning) warnings.push(`${fund.shortName}: ${patch.quoteWarning}`);
    if (patch.navCurrent != null || patch.terPct != null || patch.cagr3yPct != null || patch.volatilityPct != null) {
      syncedCount++;
      patch.lastSyncError = null;
    }
    patch.lastSyncAttemptAt = nowIso;
    return { ...fund, ...patch };
  });
  return { funds, syncedCount, warnings };
}

function decodeXml(s: string) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#8211;/g, '–')
    .replace(/&#8217;/g, "'")
    .replace(/<[^>]+>/g, '')
    .trim();
}

function parseXml(xml: string, source: 'GUIA_BLOG' | 'FORO_ESPANA', limit: number) {
  if (!xml) return [];
  const out: Array<{ source: string; title: string; link: string; publishedAt: string }> = [];
  if (source === 'GUIA_BLOG') {
    const blocks = xml.match(/<item>[\s\S]*?<\/item>/gi) || [];
    for (let i = 0; i < Math.min(limit, blocks.length); i++) {
      const title = decodeXml((blocks[i].match(/<title>([\s\S]*?)<\/title>/i) || [])[1] || '');
      const link = decodeXml((blocks[i].match(/<link>([\s\S]*?)<\/link>/i) || [])[1] || '') || 'https://bogleheads.es';
      const dt = (blocks[i].match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || [])[1] || '';
      const dObj = dt ? new Date(dt.trim()) : null;
      if (title) out.push({ source, title, link, publishedAt: dObj && !Number.isNaN(dObj.getTime()) ? dObj.toISOString().slice(0, 10) : '' });
    }
  } else {
    const blocks = xml.match(/<entry>[\s\S]*?<\/entry>/gi) || [];
    const seen = new Set<string>();
    for (let i = 0; i < blocks.length && out.length < limit; i++) {
      let title = decodeXml((blocks[i].match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1] || '');
      title = title.replace(/^[^•]+•\s*/, '').replace(/^Re:\s*/i, '').trim();
      if (!title || seen.has(title.toLowerCase())) continue;
      seen.add(title.toLowerCase());
      const link = decodeXml((blocks[i].match(/<link[^>]*href="([^"]+)"/i) || [])[1] || '') || 'https://bogleheads.es/foro/';
      const publishedAt = ((blocks[i].match(/<updated>([\s\S]*?)<\/updated>/i) || [])[1] || '').slice(0, 10);
      out.push({ source, title, link, publishedAt });
    }
  }
  return out;
}

async function fetchXml(url: string): Promise<string> {
  try {
    const res = await fetchWithGuard(url, { headers: { 'User-Agent': 'GestorFondosLinux/4.7.0' }, signal: AbortSignal.timeout(8000) });
    return res.ok ? await res.text() : '';
  } catch {
    return '';
  }
}

export async function getBogleheadsLiveFeed(force = false) {
  const file = BH_CACHE_FILE();
  try {
    if (!force && fs.existsSync(file)) {
      const cached = JSON.parse(fs.readFileSync(file, 'utf8'));
      if (cached?.payload && Date.now() - cached.savedAt < CACHE_TTL_MS) {
        return { ...cached.payload, fromCache: true };
      }
    }
  } catch {
    // ignore corrupt cache
  }

  const [blogXml, forumXml] = await Promise.all([
    fetchXml('https://bogleheads.es/feed/'),
    fetchXml('https://bogleheads.es/foro/feed'),
  ]);
  const articles = parseXml(blogXml, 'GUIA_BLOG', 5);
  const forumTopics = parseXml(forumXml, 'FORO_ESPANA', 6);
  const liveOk = Boolean(articles.length || forumTopics.length);

  if (!liveOk) {
    try {
      if (fs.existsSync(file)) {
        const cached = JSON.parse(fs.readFileSync(file, 'utf8'));
        if (cached?.payload?.articles?.length || cached?.payload?.forumTopics?.length) {
          return { ...cached.payload, fromCache: true };
        }
      }
    } catch {
      // fallback below
    }
    return { ...DEFAULT_BOGLEHEADS_FALLBACK };
  }

  const payload = {
    ok: true,
    fetchedAt: new Date().toISOString(),
    nextRefreshHours: 6,
    fromCache: false,
    articles,
    forumTopics,
  };
  try {
    atomicWriteJson(file, { savedAt: Date.now(), payload });
  } catch {
    // ignore
  }
  return payload;
}

const plain = (h: string | undefined) =>
  (h || '')
    .replace(/<[^>]*>/g, '')
    .replace(/&(amp|quot|apos|nbsp|#\d{1,6}|#x[\da-f]{1,6});/gi, (e, c) => {
      const m: Record<string, string> = { amp: '&', quot: '"', apos: "'", nbsp: ' ' };
      const k = String(c).toLowerCase();
      if (m[k]) return m[k];
      const v = k.startsWith('#x') ? parseInt(k.slice(2), 16) : Number(k.slice(1));
      return v <= 0x10ffff ? String.fromCodePoint(v) : e;
    })
    .trim();

const tdVal = (h: string, l: string) => plain(h.match(new RegExp(`>${l}</th>\\s*<td\\b[^>]*>([\\s\\S]*?)</td>`, 'i'))?.[1]);

function parseMorningstar(html: string, isin: string) {
  if (plain(html.match(/<tr id="KeyStatsIsin"[^>]*>[\s\S]*?<td[^>]*>([^<]*)<\/td>/i)?.[1]) !== isin) return null;
  const nav = html.match(/<tr id="KeyStatsLatestNav"[^>]*>[\s\S]*?<span class="date">(\d{2})\/(\d{2})\/(\d{4})<\/span><\/th>\s*<td>\s*(EUR|USD|GBP|CHF)\s+([\d,.]+)\s*<\/td>/i);
  return {
    name: plain(html.match(/<span class="securityName">([^<]*)<\/span>/i)?.[1]),
    terPct: decimal(tdVal(html, 'Ongoing Cost').replace('%', '')),
    navCurrent: nav ? decimal(nav[5].replaceAll(',', '')) : null,
    navCurrency: nav?.[4]?.toUpperCase() || null,
    navDate: nav ? `${nav[3]}-${nav[2]}-${nav[1]}` : null,
    cagr3yPct: html.includes('Trailing Returns % (EUR)') ? decimal(tdVal(html, '3 Years Annualised')) : null,
  };
}

function parseFt(html: string, isin: string, cur: string) {
  if (tdVal(html, 'ISIN') !== isin) return null;
  const rq = (l: string) => plain(html.match(new RegExp(`>${l}</span><span class="mod-ui-data-list__value">([\\s\\S]*?)</li>`, 'i'))?.[1]);
  const dt = Date.parse(`${html.match(/Data delayed[^<]*, as of ([A-Z][a-z]{2} \d{1,2} \d{4})\./)?.[1] || ''} UTC`);
  return {
    name: plain(html.match(/<h1 class="mod-tearsheet-overview__header__name[^"]*">([^<]+)<\/h1>/i)?.[1]),
    terPct: decimal(tdVal(html, 'Ongoing charge').replace('%', '')),
    navCurrent: decimal(rq(`Price \\(${cur}\\)`).replaceAll(',', '')),
    navCurrency: cur,
    navDate: Number.isFinite(dt) ? new Date(dt).toISOString().slice(0, 10) : null,
    return1yPct: cur === 'EUR' ? decimal(rq('1 Year change').replace('%', '')) : null,
    region: tdVal(html, 'IMA sector'),
    bondStyle: tdVal(html, 'Investment style \\(bonds\\)').replace(/(Sensitivity|Credit Quality|Interest-Rate)/g, ' $1').trim(),
    income: tdVal(html, 'Income treatment'),
    category: tdVal(html, 'Morningstar category'),
    ftXid: html.match(/&quot;xid&quot;:&quot;(\d+)&quot;/i)?.[1] || null,
  };
}

export async function lookupFundByIsin(rawIsin: string, morningstarId?: string | null, currency = 'EUR') {
  const isin = normalizeIsin(rawIsin);
  if (!isin) throw new Error('Introduce un ISIN válido (12 caracteres).');
  if (!['EUR', 'USD', 'GBP', 'CHF'].includes(currency)) throw new Error('Moneda no admitida.');
  const supplied = String(morningstarId || '').trim();
  const ids: Record<string, string> = {
    IE00B42W4L06: 'F00000PA9N',
    IE0031786696: 'F00000T1HU',
    IE0032126645: 'F0GBR04UOL',
    IE00BYX5NX33: 'F00001019E',
    IE00B03HD191: 'F0GBR052TN',
  };
  const id = supplied.toUpperCase() || ids[isin];
  if (id && !/^(?:F[A-Z0-9]{9}|0P[A-Z0-9]{8})$/.test(id)) {
    throw new Error('El código Morningstar debe tener 10 caracteres.');
  }
  return dedupeRun(`lookup:${isin}:${id || ''}:${currency}`, LOOKUP_TTL_MS, async () => {
    const dl = async <T>(u: string, fn: (h: string) => T): Promise<T | null> => {
      try {
        const r = await fetchWithGuard(u, { signal: AbortSignal.timeout(8500) });
        return r.ok ? fn(await r.text()) : null;
      } catch {
        return null;
      }
    };
    const [ms, ft] = await Promise.all([
      id
        ? dl(
            `https://lt.morningstar.com/1c6qh1t6k9/snapshot/snapshot.aspx?LanguageId=en-GB&BaseCurrencyId=${currency}&CurrencyId=${currency}&id=${id}`,
            (h) => parseMorningstar(h, isin),
          )
        : null,
      dl(`https://markets.ft.markitdigital.com/data/funds/tearsheet/summary?s=${isin}%3A${currency}`, (h) => parseFt(h, isin, currency)),
    ]);
    const q = [
      { data: ms, source: 'Morningstar' },
      { data: ft, source: 'Financial Times' },
    ]
      .filter(({ data }) => data?.navCurrency === currency && (data.navCurrent || 0) > 0 && data.navDate)
      .sort((a, b) => (b.data!.navDate || '').localeCompare(a.data!.navDate || ''))[0];
    return {
      isin,
      name: ms?.name || ft?.name || null,
      region: ft?.region || null,
      income: ft?.income || null,
      terPct: ms?.terPct ?? ft?.terPct ?? null,
      feeSource: ms?.terPct != null ? 'Morningstar' : ft?.terPct != null ? 'Financial Times' : null,
      navCurrent: q?.data?.navCurrent ?? null,
      navCurrency: q?.data?.navCurrency ?? null,
      navDate: q?.data?.navDate ?? null,
      quoteSource: q?.source ?? null,
      fetchedAt: new Date().toISOString(),
      cagr3yPct: ms?.cagr3yPct ?? null,
      return1yPct: ft?.return1yPct ?? null,
      ftXid: ft?.ftXid || null,
      morningstarMismatch: Boolean(supplied && !ms),
    };
  });
}

function ftHistoryRows(html: string): Array<{ date: string; nav: number; ms: number }> {
  const rows: Array<{ date: string; nav: number; ms: number }> = [];
  for (const tr of html.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) || []) {
    const tds = [...tr.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1]);
    if (tds.length < 5) continue;
    const dateText = (tds[0].match(/mod-ui-hide-small-below[^>]*>([^<]+)</i)?.[1] || tds[0].replace(/<[^>]+>/g, '')).trim();
    const ms = Date.parse(`${dateText} UTC`);
    const close = Number(tds[4].replace(/<[^>]+>/g, '').replaceAll(',', '').trim());
    if (Number.isFinite(ms) && Number.isFinite(close) && close > 0) {
      rows.push({ date: new Date(ms).toISOString().slice(0, 10), nav: close, ms });
    }
  }
  return rows;
}

function pickClosestNav(rows: Array<{ date: string; nav: number; ms: number }>, targetDate: string, targetMs: number) {
  if (!rows.length) return null;
  const exact = rows.find((r) => r.date === targetDate);
  if (exact) return exact;
  return [...rows].sort((a, b) => {
    const da = Math.abs(a.ms - targetMs);
    const db = Math.abs(b.ms - targetMs);
    return da !== db ? da - db : a.ms - b.ms;
  })[0];
}

export async function lookupHistoricalNav(isin: string, currency: string, targetDate: string, ftXid?: string | null) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate || '')) return null;
  const targetMs = Date.parse(`${targetDate}T00:00:00Z`);
  if (!Number.isFinite(targetMs) || targetMs > Date.now() + DAY_MS) return null;
  const startMs = targetMs - 7 * DAY_MS;
  const endMs = Math.min(Date.now(), targetMs + 3 * DAY_MS);
  const fmtSlash = (ms: number) => new Date(ms).toISOString().slice(0, 10).replaceAll('-', '/');

  if (ftXid) {
    try {
      const url = `https://markets.ft.markitdigital.com/data/equities/ajax/get-historical-prices?startDate=${encodeURIComponent(fmtSlash(startMs))}&endDate=${encodeURIComponent(fmtSlash(endMs))}&symbol=${encodeURIComponent(ftXid)}`;
      const res = await fetchWithGuard(url, { signal: AbortSignal.timeout(8500), headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (res.ok) {
        const { html = '' }: any = await res.json();
        const best = pickClosestNav(ftHistoryRows(html), targetDate, targetMs);
        if (best) return { historicalNav: best.nav, historicalDate: best.date, historicalCurrency: currency, historicalSource: 'Financial Times' };
      }
    } catch {
      // fallback below
    }
  }

  try {
    const sRes = await fetchWithGuard(`https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(isin)}`, {
      signal: AbortSignal.timeout(7000),
      headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64)' },
    });
    if (sRes.ok) {
      const { quotes = [] }: any = await sRes.json();
      const cand = quotes.find((q: any) => q.symbol && !mismatchedTickers.has(q.symbol) && ['MUTUALFUND', 'ETF'].includes(q.quoteType));
      if (cand) {
        const p1 = Math.floor(startMs / 1000);
        const p2 = Math.ceil(endMs / 1000) + 86400;
        const cRes = await fetchWithGuard(
          `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(cand.symbol)}?period1=${p1}&period2=${p2}&interval=1d`,
          { signal: AbortSignal.timeout(7000), headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64)' } },
        );
        if (cRes.ok) {
          const chart = (await cRes.json())?.chart?.result?.[0];
          if (chart?.meta?.currency === currency) {
            const closes = chart.indicators?.quote?.[0]?.close || [];
            const tsList = chart.timestamp || [];
            const rows: Array<{ date: string; nav: number; ms: number }> = [];
            for (let i = 0; i < tsList.length; i++) {
              const close = Number(closes[i]);
              const ts = Number(tsList[i]);
              if (Number.isFinite(close) && close > 0 && Number.isFinite(ts)) {
                const date = new Date(ts * 1000).toISOString().slice(0, 10);
                rows.push({ date, nav: Math.round(close * 10000) / 10000, ms: Date.parse(`${date}T00:00:00Z`) });
              }
            }
            const best = pickClosestNav(rows, targetDate, targetMs);
            if (best) return { historicalNav: best.nav, historicalDate: best.date, historicalCurrency: currency, historicalSource: 'Yahoo Finance' };
          }
        }
      }
    }
  } catch {
    // ignore
  }
  return null;
}

export async function reviewMarketData(isin: string) {
  const root = 'https://markets.ft.markitdigital.com/data';
  if (!normalizeIsin(isin)) throw new Error('ISIN inválido');
  return dedupeRun(`review:${isin}`, LOOKUP_TTL_MS, async () => {
    const get = async (url: string) => {
      const response = await fetchWithGuard(url, { signal: AbortSignal.timeout(14000) });
      if (!response.ok) throw new Error('Proveedor HTTP ' + response.status);
      return response;
    };
    const page = await get(root + '/funds/tearsheet/summary?s=' + isin + '%3AEUR');
    const f = parseFt(await page.text(), isin, 'EUR');
    if (!f?.ftXid || !((f.navCurrent || 0) > 0) || f.terPct == null || !f.category) {
      throw new Error('Ficha EUR, categoría o gastos pendientes');
    }
    if (f.income !== 'Accumulation') throw new Error('Falta una serie de rentabilidad total de esta clase');
    const date = (ms: number) => new Date(ms).toISOString().slice(0, 10).replaceAll('-', '/');
    const params = new URLSearchParams({ startDate: date(Date.now() - 1880 * DAY_MS), endDate: date(Date.now()), symbol: f.ftXid });
    const result = await get(root + '/equities/ajax/get-historical-prices?' + params);
    const rows = ftHistoryRows(((await result.json()) as any).html).sort((a, b) => a.ms - b.ms);
    const last = rows.at(-1);
    if (!last || Date.now() - last.ms > 8 * DAY_MS || last.ms > Date.now() || rows.length < 650) {
      throw new Error('Serie de tres años incompleta o antigua');
    }
    return { ...f, isin, rows };
  });
}

// ----------------------------------------------------------------------------
// 4. DATOS NÚCLEO-SATÉLITE (CACHE, IMPORTACIÓN Y SYNC)
// ----------------------------------------------------------------------------
const isoOk = (d: unknown) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));

export function loadSatelliteCache(cacheFile = SAT_CACHE_FILE()) {
  if (cacheFile === SAT_CACHE_FILE() && satCacheMem) return satCacheMem;
  try {
    const parsed = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    if (parsed && typeof parsed === 'object' && parsed.instruments && typeof parsed.instruments === 'object') {
      if (cacheFile === SAT_CACHE_FILE()) satCacheMem = parsed;
      return parsed;
    }
  } catch {
    // ignore
  }
  const empty = { updatedAt: null, instruments: {} };
  if (cacheFile === SAT_CACHE_FILE()) satCacheMem = empty;
  return empty;
}

function sanitizeSatelliteEntry(raw: any = {}, fallback: any = {}) {
  const cleanPrices = (arr: any[]): PriceRow[] => {
    const map = new Map<string, PriceRow>();
    for (const r of arr) {
      const close = Number(r?.close ?? r?.nav);
      const adjClose = Number(r?.adjClose ?? close);
      if (isoOk(r?.date) && Number.isFinite(close) && close > 0) {
        map.set(r.date, {
          date: r.date,
          close: Math.round(close * 10000) / 10000,
          adjClose: Number.isFinite(adjClose) && adjClose > 0 ? Math.round(adjClose * 10000) / 10000 : Math.round(close * 10000) / 10000,
        });
      }
    }
    return [...map.values()].sort((a, b) => a.date.localeCompare(b.date));
  };

  const cleanDivs = (arr: any[]) => {
    const map = new Map<string, { date: string; amount: number }>();
    for (const d of arr) {
      const amount = Number(d?.amount);
      if (isoOk(d?.date) && Number.isFinite(amount) && amount > 0) {
        map.set(d.date, { date: d.date, amount: Math.round(amount * 1000000) / 1000000 });
      }
    }
    return [...map.values()].sort((a, b) => a.date.localeCompare(b.date));
  };

  const out: any = { ...fallback };
  if (Array.isArray(raw.prices) && raw.prices.length) out.prices = cleanPrices(raw.prices);
  if (Array.isArray(raw.dividends)) out.dividends = cleanDivs(raw.dividends);
  if (raw.income) out.income = String(raw.income);
  if (raw.priceCurrency) out.priceCurrency = String(raw.priceCurrency).toUpperCase();
  if (raw.source) out.source = String(raw.source);
  if (raw.fetchedAt) out.fetchedAt = String(raw.fetchedAt);
  if (raw.valuation && typeof raw.valuation === 'object') {
    const cur = Number(raw.valuation.current);
    const mean = Number(raw.valuation.histMean);
    const std = Number(raw.valuation.histStd);
    if (Number.isFinite(cur) && Number.isFinite(mean) && Number.isFinite(std) && std > 0) {
      out.valuation = {
        metric: ['CAPE', 'PE', 'PB', 'DY'].includes(raw.valuation.metric) ? raw.valuation.metric : 'CAPE',
        current: cur,
        histMean: mean,
        histStd: std,
        epsRevisionsPct: Number.isFinite(Number(raw.valuation.epsRevisionsPct)) ? Number(raw.valuation.epsRevisionsPct) : undefined,
        r3mPct: Number.isFinite(Number(raw.valuation.r3mPct)) ? Number(raw.valuation.r3mPct) : undefined,
      };
    }
  }
  if (Number.isFinite(Number(raw.capexYoYPct))) out.capexYoYPct = Number(raw.capexYoYPct);
  if (Number.isFinite(Number(raw.netFlowWeeksPositive))) out.netFlowWeeksPositive = Number(raw.netFlowWeeksPositive);
  if (Array.isArray(raw.sharesHistory)) {
    const sh = raw.sharesHistory
      .map((x: any) => ({ shares: Number(x?.shares), nav: Number(x?.nav), date: isoOk(x?.date) ? x.date : undefined }))
      .filter((x: any) => Number.isFinite(x.shares) && Number.isFinite(x.nav) && x.nav > 0);
    if (sh.length >= 2) out.sharesHistory = sh;
  }
  if (Number.isFinite(Number(raw.epsPayoutPct))) out.epsPayoutPct = Number(raw.epsPayoutPct);
  if (raw.saturation && typeof raw.saturation === 'object') {
    out.saturation = { ...(fallback.saturation || {}) };
    if (Number.isFinite(Number(raw.saturation.newLaunches6_12m))) out.saturation.newLaunches6_12m = Number(raw.saturation.newLaunches6_12m);
    if (Number.isFinite(Number(raw.saturation.epsGrowthFwd12mPct))) out.saturation.epsGrowthFwd12mPct = Number(raw.saturation.epsGrowthFwd12mPct);
    if (Number.isFinite(Number(raw.saturation.mediaZScore))) out.saturation.mediaZScore = Number(raw.saturation.mediaZScore);
    if (Number.isFinite(Number(raw.saturation.priceChange12mPct))) out.saturation.priceChange12mPct = Number(raw.saturation.priceChange12mPct);
  }
  if (raw.syncError !== undefined) out.syncError = raw.syncError;
  if (raw.lastSyncAttemptAt) out.lastSyncAttemptAt = raw.lastSyncAttemptAt;
  return out;
}

export function importSatelliteData(rawPayload: any, cacheFile = SAT_CACHE_FILE()) {
  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    throw new Error('Formato de datos satélite inválido.');
  }
  const srcMap = rawPayload.instruments && typeof rawPayload.instruments === 'object' ? rawPayload.instruments : rawPayload;
  const prev = loadSatelliteCache(cacheFile);
  const nextInstruments: Record<string, any> = { ...(prev.instruments || {}) };
  let importedCount = 0;

  for (const [rawKey, entry] of Object.entries<any>(srcMap)) {
    const isin = normalizeIsin(rawKey);
    if (!isin || !entry || typeof entry !== 'object') continue;
    nextInstruments[isin] = sanitizeSatelliteEntry(
      { ...entry, source: entry.source || 'Importación JSON', fetchedAt: entry.fetchedAt || new Date().toISOString(), syncError: null },
      nextInstruments[isin] || {},
    );
    importedCount++;
  }
  if (!importedCount) throw new Error('No se encontraron ISIN válidos en el JSON satélite.');
  const next = { updatedAt: new Date().toISOString(), instruments: nextInstruments };
  atomicWriteJson(cacheFile, next);
  if (cacheFile === SAT_CACHE_FILE()) satCacheMem = next;
  return { ...next, importedCount };
}

async function fetchYahooDailySeriesAndDividends(ticker: string) {
  return dedupeRun(`sat-yahoo:${ticker}`, LOOKUP_TTL_MS, async () => {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1d&range=2y&events=div`;
    const res = await fetchWithGuard(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64)' },
      signal: AbortSignal.timeout(9500),
    });
    if (!res.ok) throw new Error(`Yahoo HTTP ${res.status}`);
    const json: any = await res.json();
    const chart = json?.chart?.result?.[0];
    if (!chart) throw new Error('Respuesta Yahoo vacía');
    const tsList = chart.timestamp || [];
    const closes = chart.indicators?.quote?.[0]?.close || [];
    const adjCloses = chart.indicators?.adjclose?.[0]?.adjclose || [];
    const byDate = new Map<string, PriceRow>();
    for (let i = 0; i < tsList.length; i++) {
      const ts = Number(tsList[i]);
      const close = Number(closes[i] ?? adjCloses[i]);
      const adj = Number(adjCloses[i] ?? close);
      if (!Number.isFinite(ts) || !Number.isFinite(close) || !(close > 0)) continue;
      const date = new Date(ts * 1000).toISOString().slice(0, 10);
      byDate.set(date, {
        date,
        close: Math.round(close * 10000) / 10000,
        adjClose: Number.isFinite(adj) && adj > 0 ? Math.round(adj * 10000) / 10000 : Math.round(close * 10000) / 10000,
      });
    }
    const prices = [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
    const divMap = chart.events?.dividends || {};
    const dividends = Object.values<any>(divMap)
      .map((d) => {
        const dt = Number(d?.date);
        const amt = Number(d?.amount);
        return Number.isFinite(dt) && Number.isFinite(amt) && amt > 0
          ? { date: new Date(dt * 1000).toISOString().slice(0, 10), amount: Math.round(amt * 1000000) / 1000000 }
          : null;
      })
      .filter(Boolean)
      .sort((a: any, b: any) => a.date.localeCompare(b.date));
    if (!prices.length) throw new Error('Yahoo sin serie de cierres diarios');
    return {
      prices,
      dividends,
      priceCurrency: chart.meta?.currency || null,
      source: `Yahoo Finance (${ticker})`,
      fetchedAt: new Date().toISOString(),
    };
  });
}

async function lookupYahooTickerForIsin(isin: string): Promise<string | null> {
  return dedupeRun(`sat-ysearch:${isin}`, LOOKUP_TTL_MS, async () => {
    const res = await fetchWithGuard(`https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(isin)}`, {
      headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64)' },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return null;
    const { quotes = [] }: any = await res.json();
    const eurRe = /\.(DE|AS|MI|PA|MC|F)$/i;
    const valid = quotes.filter((q: any) => q.symbol && !mismatchedTickers.has(q.symbol) && ['ETF', 'MUTUALFUND'].includes(q.quoteType));
    valid.sort((a: any, b: any) => Number(eurRe.test(b.symbol)) - Number(eurRe.test(a.symbol)) || Number(b.quoteType === 'ETF') - Number(a.quoteType === 'ETF'));
    return valid[0]?.symbol || null;
  });
}

async function fetchFtDailySeries(isin: string, currency = 'EUR') {
  const ficha = await lookupFundByIsin(isin, null, currency);
  if (!ficha?.ftXid) return null;
  return dedupeRun(`sat-ft:${ficha.ftXid}`, LOOKUP_TTL_MS, async () => {
    const fmt = (ms: number) => new Date(ms).toISOString().slice(0, 10).replaceAll('-', '/');
    const params = new URLSearchParams({
      startDate: fmt(Date.now() - 560 * DAY_MS),
      endDate: fmt(Date.now()),
      symbol: ficha.ftXid!,
    });
    const res = await fetchWithGuard(`https://markets.ft.markitdigital.com/data/equities/ajax/get-historical-prices?${params}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64)' },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error(`FT histórico HTTP ${res.status}`);
    const rows = ftHistoryRows(((await res.json()) as any).html || '').sort((a, b) => a.ms - b.ms);
    if (!rows.length) return null;
    return {
      prices: rows.map((r) => ({ date: r.date, close: r.nav, adjClose: r.nav })),
      dividends: [],
      income: ficha.income || null,
      priceCurrency: currency,
      source: 'Financial Times',
      fetchedAt: new Date().toISOString(),
    };
  });
}

async function fetchGdeltMediaZScore(query: string): Promise<number | null> {
  if (!query) return null;
  return dedupeRun(`sat-gdelt:${query}`, SATELLITE_TTL_MS, async () => {
    try {
      const url = `https://api.gdeltproject.org/api/v2/doc/doc?query=${encodeURIComponent(query)}&mode=timelinevol&format=json&timespan=3m`;
      const res = await fetchWithGuard(url, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) return null;
      const json: any = JSON.parse(await res.text());
      const series = (json?.timeline?.[0]?.data || []).map((p: any) => Number(p?.value)).filter(Number.isFinite);
      if (series.length < 30) return null;
      const baseline = series.slice(0, -7);
      const recent = series.slice(-7);
      const meanBase = baseline.reduce((s: number, v: number) => s + v, 0) / baseline.length;
      const variance = baseline.reduce((s: number, v: number) => s + Math.pow(v - meanBase, 2), 0) / Math.max(1, baseline.length - 1);
      const std = Math.sqrt(variance);
      if (!(std > 1e-6)) return null;
      const meanRecent = recent.reduce((s: number, v: number) => s + v, 0) / recent.length;
      return Math.round(((meanRecent - meanBase) / std) * 100) / 100;
    } catch {
      return null;
    }
  });
}

async function fetchSecEdgarCapexYoY(ciks: string[] = []): Promise<number | null> {
  if (!Array.isArray(ciks) || !ciks.length) return null;
  const changes = await mapWithConcurrency(ciks.slice(0, 2), 2, async (rawCik) => {
    const cik = String(rawCik || '').replace(/\D/g, '').padStart(10, '0');
    if (!/^\d{10}$/.test(cik) || Number(cik) === 0) return null;
    return dedupeRun(`sat-edgar:${cik}`, SATELLITE_TTL_MS, async () => {
      try {
        const res = await fetchWithGuard(`https://data.sec.gov/api/xbrl/companyfacts/CIK${cik}.json`, {
          headers: { 'User-Agent': 'GestorFondosAppLinux/4.7.0 (local-desktop-portfolio)', Accept: 'application/json' },
          signal: AbortSignal.timeout(9000),
        });
        if (!res.ok) return null;
        const json: any = await res.json();
        const gaap = json?.facts?.['us-gaap'] || {};
        const items = [
          ...(gaap.PaymentsToAcquirePropertyPlantAndEquipment?.units?.USD || []),
          ...(gaap.PaymentsToAcquireProductiveAssets?.units?.USD || []),
        ];
        const byKey = new Map<string, any>();
        for (const it of items) {
          if (!isoOk(it?.start) || !isoOk(it?.end) || !Number.isFinite(Number(it?.val)) || Number(it.val) <= 0) continue;
          const spanDays = (Date.parse(`${it.end}T00:00:00Z`) - Date.parse(`${it.start}T00:00:00Z`)) / DAY_MS;
          if (spanDays < 75 || spanDays > 380) continue;
          const bucket = spanDays <= 115 ? '3M' : spanDays <= 205 ? '6M' : spanDays <= 295 ? '9M' : '12M';
          const key = `${it.end}|${bucket}`;
          const prev = byKey.get(key);
          if (!prev || String(it.filed || '') > String(prev.filed || '')) {
            byKey.set(key, { ...it, spanDays, bucket });
          }
        }
        const sorted = [...byKey.values()].sort((a, b) => b.end.localeCompare(a.end));
        for (const latest of sorted) {
          const latestMs = Date.parse(`${latest.end}T00:00:00Z`);
          const prior = sorted.find((q) => {
            if (q.bucket !== latest.bucket) return false;
            const diff = (latestMs - Date.parse(`${q.end}T00:00:00Z`)) / DAY_MS;
            return diff >= 340 && diff <= 395 && Math.abs(latest.spanDays - q.spanDays) <= 20;
          });
          if (prior && Number(prior.val) > 0) {
            return ((Number(latest.val) - Number(prior.val)) / Number(prior.val)) * 100;
          }
        }
        return null;
      } catch {
        return null;
      }
    });
  });
  const valid = changes.filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  if (!valid.length) return null;
  return Math.round((valid.reduce((s, v) => s + v, 0) / valid.length) * 100) / 100;
}

export async function syncSatelliteFeeds(
  funds: FundRecord[] = [],
  { force = false, cacheFile = SAT_CACHE_FILE(), universe = SATELLITE_UNIVERSE } = {},
) {
  const prev = loadSatelliteCache(cacheFile);
  const targetsByIsin = new Map<string, any>();

  for (const u of universe) {
    const isin = normalizeIsin(u.isin);
    if (isin) targetsByIsin.set(isin, { ...u, isin });
  }
  for (const f of funds) {
    const isin = normalizeIsin(f.isin);
    if (!isin) continue;
    const existing = targetsByIsin.get(isin) || {};
    targetsByIsin.set(isin, {
      ...existing,
      isin,
      yahooTicker: f.yahooTicker || existing.yahooTicker,
      currency: f.purchaseCurrency || existing.currency || 'EUR',
      vehicle: existing.vehicle || (/ETF/i.test(f.name || '') ? 'ETF' : 'FONDO'),
      income: existing.income || f.income,
    });
  }

  const prevTime = prev?.updatedAt ? Date.parse(prev.updatedAt) : 0;
  const allCovered = [...targetsByIsin.keys()].every((isin) => prev.instruments?.[isin]?.prices?.length > 0);
  if (!force && prevTime > 0 && Date.now() - prevTime < CACHE_TTL_MS && allCovered) {
    return { ...prev, fromCache: true, syncedCount: 0, errors: [] as string[] };
  }

  const nextInstruments: Record<string, any> = { ...(prev.instruments || {}) };
  const errors: string[] = [];
  let syncedCount = 0;

  await mapWithConcurrency([...targetsByIsin.values()], CONCURRENCY_LIMIT, async (target) => {
    const prevEntry = prev.instruments?.[target.isin] || {};
    const nowIso = new Date().toISOString();
    try {
      let pricePayload: any = null;
      const ticker =
        target.yahooTicker && !mismatchedTickers.has(target.yahooTicker)
          ? target.yahooTicker
          : target.vehicle === 'ETF'
            ? await lookupYahooTickerForIsin(target.isin)
            : null;

      if (ticker && target.vehicle === 'ETF') {
        pricePayload = await fetchYahooDailySeriesAndDividends(ticker).catch(() => null);
      }
      if (!pricePayload && target.vehicle !== 'ETF') {
        pricePayload = await fetchFtDailySeries(target.isin, target.currency || 'EUR').catch(() => null);
      }
      if (!pricePayload && ticker) {
        pricePayload = await fetchYahooDailySeriesAndDividends(ticker).catch(() => null);
      }
      if (!pricePayload && !ticker) {
        const discovered = await lookupYahooTickerForIsin(target.isin).catch(() => null);
        if (discovered) pricePayload = await fetchYahooDailySeriesAndDividends(discovered).catch(() => null);
      }

      const [mediaZScore, capexYoYPct] = await Promise.all([
        target.gdeltQuery ? fetchGdeltMediaZScore(target.gdeltQuery) : null,
        target.edgarCiks?.length ? fetchSecEdgarCapexYoY(target.edgarCiks) : null,
      ]);

      const patch: any = {
        ...(pricePayload || {}),
        income: target.income || pricePayload?.income || prevEntry.income || null,
        lastSyncAttemptAt: nowIso,
      };
      if (capexYoYPct != null) patch.capexYoYPct = capexYoYPct;
      if (mediaZScore != null) patch.saturation = { ...(prevEntry.saturation || {}), mediaZScore };

      if (!pricePayload && mediaZScore == null && capexYoYPct == null) {
        throw new Error('Sin serie diaria disponible desde Yahoo/FT');
      }

      patch.syncError = null;
      nextInstruments[target.isin] = sanitizeSatelliteEntry(patch, prevEntry);
      syncedCount++;
    } catch (err: any) {
      errors.push(`${target.shortName || target.isin}: ${err?.message || String(err)}`);
      nextInstruments[target.isin] = sanitizeSatelliteEntry({ syncError: err?.message || String(err), lastSyncAttemptAt: nowIso }, prevEntry);
    }
  });

  const payload = { updatedAt: new Date().toISOString(), instruments: nextInstruments };
  try {
    atomicWriteJson(cacheFile, payload);
    if (cacheFile === SAT_CACHE_FILE()) satCacheMem = payload;
  } catch {
    // ignore
  }
  return { ...payload, fromCache: false, syncedCount, errors };
}

// ----------------------------------------------------------------------------
// 5. ANÁLISIS INTEGRAL (PORT DE ANALYSIS.MJS)
// ----------------------------------------------------------------------------
export function analyze(
  state: PortfolioState,
  now = Date.now(),
  source = catalogFor(state, now),
  satelliteFeed = loadSatelliteCache(),
) {
  const { sliders, modeConfig: cfg, weeklyReview: r } = state;
  const funds = state.funds.map((f) => validateFundValuation(f, now));
  const { catalog, expired } = source;
  const valid = Boolean(r && r.key === portfolioKey(state) && now - r.at < WEEK_MS);
  const signal = valid ? r.signal : null;
  const weekly = valid ? reviewProposal(state, now, catalog) : null;
  const candidate = signal?.cash ? catalog.get(signal.toIsin) : null;
  const month = madridDate(new Date(now)).slice(0, 7);
  const periodCash = periodBudget(cfg, month);
  const options = { ...cfg, periodCash };
  const analyzed = analyzePortfolioPositions(funds, sliders, options);
  const summary: any = calculateGlobalSummary(analyzed, sliders, options);
  const extra: any = diagnostics(funds, catalog, cfg, now, state.operationsLedger || []);
  extra.strategy_study = runStrategyComparisonStudy(state, analyzed, catalog, r?.histories, now);
  extra.satellite = evaluateCoreSatellite(state, analyzed, catalog, satelliteFeed, now);
  summary.personalPerformance = extra.portfolio_summary.personal_performance;
  summary.satelliteAlerts = {
    sellCount: extra.satellite.sellAlertsCount,
    dividendCount: extra.satellite.dividendAlertsCount,
    topCandidate: extra.satellite.acquisitionCandidates[0]?.name || null,
  };
  const review = Boolean(signal && !weekly && r.streak < cfg.confirmationWeeks);
  if (cfg.targetWeights) {
    for (const tier of Object.keys(summary.targetTierWeights)) {
      summary.targetTierWeights[tier] = +analyzed.reduce((v: number, a: any) => v + (a.position.riskTier === tier ? a.targetWeightPct : 0), 0).toFixed(2);
    }
  }
  summary.reviewStatus = !valid
    ? 'Revisión pendiente.'
    : r.valuationPending
      ? 'Faltan valoraciones.'
      : weekly
        ? 'Señal semanal confirmada. Se aplican también los filtros del catálogo.'
        : review
          ? `En observación · ${signal.toFundName} (${r.streak}/${cfg.confirmationWeeks} revisiones).`
          : r.signal || r.blocked
            ? 'Operación en espera.'
            : 'Sin cambio semanal confirmado.';

  const gap =
    candidate && !cfg.targetWeights && !funds.some((f) => f.riskTier === signal.tier) ? summary.targetTierWeights[signal.tier] : 0;
  const rows: any[] = [...analyzed];
  if (gap && weekly && candidate?.eligible && periodCash > 0) {
    rows.push({
      position: {
        id: weekly.toFundId,
        isin: signal.toIsin,
        name: signal.toFundName,
        broker: 'MyInvestor',
        riskTier: signal.tier,
        currentValueEur: 0,
        investedEur: 0,
        candidate: true,
        navCurrent: signal.nav,
        navDate: signal.asOf,
        cagr3yPct: signal.toCagr3yPct,
        terPct: signal.terPct,
      },
      targetWeightPct: gap,
      currentWeightPct: 0,
    });
  }
  const { plan, proposals, alerts } = rebalance(rows, cfg, sliders, catalog, now);
  for (const f of funds) {
    if (f.valuationPending) alerts.push({ code: 'PENDING_VALUATION_DETAIL', fundId: f.id, isin: f.isin, reason: f.valuationReason });
    if (f.quoteWarning) alerts.push({ code: 'QUOTE_MISMATCH', fundId: f.id, isin: f.isin, reason: f.quoteWarning });
  }
  if (
    candidate &&
    gap &&
    plan.unallocated_eur &&
    summary.totalCurrentValueEur > 0 &&
    !funds.some((f) => f.valuationPending) &&
    (review || weekly) &&
    candidate.m.disponible !== false &&
    candidate.m.traspasable_es !== false &&
    candidate.failed.every((k: string) => ['disponibilidad', 'traspasable'].includes(k))
  ) {
    const amount = Math.min(plan.unallocated_eur, Math.round((summary.totalCurrentValueEur + periodCash) * gap) / 100);
    if (amount >= candidate.min && (!candidate.eligible || review)) {
      plan.pending_candidate = {
        name: signal.toFundName,
        isin: signal.toIsin,
        amount_eur: amount,
        reason:
          `Falta cubrir el ${gap} % de riesgo ${String(signal.tier).toLowerCase()}.` +
          (review ? ` Revisión ${r.streak} de ${cfg.confirmationWeeks}.` : '') +
          (!candidate.eligible ? ' Confirma disponibilidad, mínimo y traspasabilidad en MyInvestor.' : ''),
      };
    }
  }
  if (expired) alerts.push({ code: 'STALE_CATALOG' });
  extra.portfolio_alerts.push(...alerts);
  extra.rebalancing_plan = plan;
  const weeklyCat = weekly ? catalog.get(weekly.toIsin) : null;
  if (
    !proposals.length &&
    !periodCash &&
    !cfg.targetWeights &&
    weekly &&
    !signal.cash &&
    plan.status === 'IN_BAND' &&
    !extra.rejected_alternatives?.some((rej: any) => rej.current_isin === weekly.fromIsin && rej.recommended_isin === weekly.toIsin) &&
    weeklyCat?.eligible &&
    weekly.amountEur >= weeklyCat.min
  ) {
    proposals.push(weekly);
  }
  plan.state_label = resolvePlanStateLabel(plan, proposals.length, extra.portfolio_alerts);
  summary.planStateLabel = plan.state_label;
  summary.rebalanceSimulation = proposals.filter((p: any) => !p.weekly).map((p: any) => ({ ...p, from: p.fromFundName, to: p.toFundName }));

  const verification = [...catalog.values()]
    .filter((p: any) => p.m.tipo_producto === 'FONDO_INDEXADO' && (funds.some((f) => f.isin === p.isin) || p.isin === signal?.toIsin))
    .map((p: any) => {
      const v = cfg.verifiedFunds?.[p.isin];
      const manualActive = Boolean(v && Number.isFinite(v.at) && v.at <= now && now - v.at < 7 * DAY_MS && Number.isFinite(v.minimum) && v.minimum >= 0);
      const manualExpired = Boolean(v && !manualActive);
      const negative = p.m.disponible === false || p.m.traspasable_es === false;
      return {
        isin: p.isin,
        name: p.name,
        minimum: Number.isFinite(p.min) ? p.min : null,
        verified: !negative && manualActive && p.transferable && p.m.disponible === true,
        manualActive,
        manualExpired,
        negativeVeto: negative,
        verifiedAt: v?.at ?? p.m?.verifiedAt ?? null,
        expiresAt: manualActive ? v!.at + 7 * DAY_MS : p.m?.expiresAt ?? null,
        evidenceSource: p.m?.evidenceSource ?? null,
        failed: p.failed,
      };
    });

  return { summary, analyzed, proposals, analysis: extra, verification };
}
