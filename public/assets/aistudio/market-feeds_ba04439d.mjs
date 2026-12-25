// ============================================================================
// MARKET-FEEDS.MJS · YAHOO FINANCE v8 + BOGLEHEADS.ES + X-RAY + 4% + IPS
// ============================================================================
import './fund-onboarding.js';
import {atomicWriteJson} from './storage-notify.mjs';
import { SATELLITE_UNIVERSE } from './config-seed.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const YAHOO_CACHE_FILE = path.join(__dirname, 'yahoo-cache.json');
const BH_CACHE_FILE = path.join(__dirname, 'bogleheads-cache.json');
const SAT_CACHE_FILE = path.join(__dirname, 'satellite-cache.json');
const CACHE_TTL_MS = 6 * 3600 * 1000;
const SATELLITE_TTL_MS = CACHE_TTL_MS;
const LOOKUP_TTL_MS = 5 * 60 * 1000;
const CONCURRENCY_LIMIT = 6;

const inFlight = new Map();
const lookupMem = new Map();
const hostCooldownUntil = new Map();
let yahooCacheMem = null;
let satCacheMem = null;

export function clearFeedRuntimeCaches() {
  inFlight.clear();
  lookupMem.clear();
  hostCooldownUntil.clear();
  yahooCacheMem = null;
  satCacheMem = null;
}

export async function mapWithConcurrency(items, limit, fn) {
  const results = new Array(items.length);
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

function checkHostCooldown(url) {
  try {
    const host = new URL(url).host;
    const until = hostCooldownUntil.get(host) || 0;
    if (Date.now() < until) {
      const sec = Math.max(1, Math.ceil((until - Date.now()) / 1000));
      throw new Error(`Espera activa del proveedor ${host} (${sec}s)`);
    }
    return host;
  } catch (err) {
    if (err.message.startsWith('Espera activa')) throw err;
    return null;
  }
}

function recordHostResponse(url, res) {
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
  } catch {}
}

async function fetchWithGuard(url, opts = {}) {
  checkHostCooldown(url);
  const res = await fetch(url, opts);
  recordHostResponse(url, res);
  return res;
}

function dedupeRun(key, ttlMs, fn) {
  const cached = lookupMem.get(key);
  if (cached && Date.now() - cached.at < ttlMs) return Promise.resolve(cached.data);
  if (inFlight.has(key)) return inFlight.get(key);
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
  try {return yahooCacheMem??=JSON.parse(fs.readFileSync(YAHOO_CACHE_FILE,'utf8'));}
  catch {return yahooCacheMem={};}
}

export async function fetchYahoo3yMetrics(ticker) {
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
  const json = await res.json();
  const chart = json?.chart?.result?.[0];
  const rawAdj = chart?.indicators?.adjclose?.[0]?.adjclose || [];
  const rawCloses = rawAdj.length ? rawAdj : (chart?.indicators?.quote?.[0]?.close || []);
  const rawTs = chart?.timestamp || [];

  const valid = [];
  const byTs = new Map();
  for (let i = 0; i < rawCloses.length; i++) {
    const c = Number(rawCloses[i]), ts = Number(rawTs[i]);
    if (Number.isFinite(c) && c > 0 && Number.isFinite(ts)) byTs.set(ts, c);
  }
  for (const [ts, close] of [...byTs.entries()].sort((a, b) => a[0] - b[0])) valid.push({ close, ts });
  if (valid.length < 640 || valid.at(-1).ts-valid[0].ts<1080*86400) throw new Error('Serie histórica insuficiente');

  const first = valid[0];
  const last = valid[valid.length - 1];
  const years = Math.max(0.25, (last.ts - first.ts) / (365.25 * 86400));
  const cagr3yPct = Math.round((Math.pow(last.close / first.close, 1 / years) - 1) * 10000) / 100;

  const target1yTs = last.ts - 365.25 * 86400;
  const base1y = valid.find((p) => p.ts >= target1yTs) || valid[0];
  const return1yPct = Math.round(((last.close / base1y.close) - 1) * 10000) / 100;

  const rets = [];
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
  const sharpe3y = std > 1e-9 ? Math.round((((mean - rfDaily) / std) * Math.sqrt(252)) * 100) / 100 : 0;

  const data = {
    ticker,
    cagr3yPct,
    return1yPct,
    volatilityPct,
    sharpe3y,
    maxDrawdownPct: Math.round(maxDd * 100) / 100,
    updatedAt: new Date().toISOString(),
  };
  cache[ticker]={savedAt:Date.now(),data};
  try {atomicWriteJson(YAHOO_CACHE_FILE,cache);} catch {}
  return data;
}

export async function syncAllFundsWithYahoo(funds) {
  const onboarding = globalThis.GFFundOnboarding;
  const errors = [];
  const updates = new Map();
  await mapWithConcurrency(funds, CONCURRENCY_LIMIT, async (fund) => {
    try {
      const validIsin = onboarding.normalizeIsin(fund.isin);
      if (validIsin && (fund.purchaseCurrency || !fund.yahooTicker || onboarding.mismatchedTickers.has(fund.yahooTicker))) {
        const quote = await lookupFundByIsin(validIsin, fund.morningstarId, fund.purchaseCurrency || 'EUR');
        if (quote.navCurrent == null && quote.terPct == null && quote.cagr3yPct == null) throw new Error('Ficha no disponible por ISIN');
        updates.set(fund.id, { original: fund, quote });
        return;
      }
      if (!onboarding.normalizeIsin(fund.isin) || onboarding.mismatchedTickers.has(fund.yahooTicker)) {
        throw new Error('Ticker o ISIN de catálogo sin correspondencia verificada');
      }
      const m = await dedupeRun(`yahoo:${fund.yahooTicker}`, LOOKUP_TTL_MS, () => fetchYahoo3yMetrics(fund.yahooTicker));
      const {ticker,updatedAt,...metrics}=m;
      updates.set(fund.id,{original:fund,metrics});
    } catch (err) {
      errors.push(`${fund.shortName}: ${err.message}`);
      updates.set(fund.id, { original: fund, error: err.message });
    }
  });
  return { updates, errors };
}

export function mergeMarketUpdates(currentFunds, updates) {
  let syncedCount = 0;
  const warnings = [];
  const nowIso = new Date().toISOString();
  const funds = currentFunds.map((fund) => {
    const result = updates.get(fund.id);
    if (!result || fund.isin !== result.original.isin || fund.yahooTicker !== result.original.yahooTicker ||
        fund.purchaseCurrency !== result.original.purchaseCurrency || fund.morningstarId !== result.original.morningstarId) return fund;
    if (result.error) {
      return { ...fund, lastSyncError: result.error, lastSyncAttemptAt: nowIso };
    }
    const patch = result.quote ? globalThis.GFFundOnboarding.quotePatch(fund, result.quote) : { ...result.metrics, quoteFetchedAt: nowIso };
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

// ----------------------------------------------------------------------------
// AUTO-SYNC BOGLEHEADS.ES (6H) + X-RAY + 4% + IPS
// ----------------------------------------------------------------------------
function decodeXml(s) {
  return String(s || '')
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"').replace(/&#8211;/g, '–').replace(/&#8217;/g, "'")
    .replace(/<[^>]+>/g, '').trim();
}

function parseXml(xml, source, limit) {
  if (!xml) return [];
  const out = [];
  if (source === 'GUIA_BLOG') {
    const blocks = xml.match(/<item>[\s\S]*?<\/item>/gi) || [];
    for (let i = 0; i < Math.min(limit, blocks.length); i++) {
      const title = decodeXml((blocks[i].match(/<title>([\s\S]*?)<\/title>/i) || [])[1]);
      const link = decodeXml((blocks[i].match(/<link>([\s\S]*?)<\/link>/i) || [])[1]) || 'https://bogleheads.es';
      const dt = (blocks[i].match(/<pubDate>([\s\S]*?)<\/pubDate>/i) || [])[1] || '';
      const dObj = dt ? new Date(dt.trim()) : null;
      if (title) out.push({ source, title, link, publishedAt: dObj && !Number.isNaN(dObj.getTime()) ? dObj.toISOString().slice(0, 10) : '' });
    }
  } else {
    const blocks = xml.match(/<entry>[\s\S]*?<\/entry>/gi) || [];
    const seen = new Set();
    for (let i = 0; i < blocks.length && out.length < limit; i++) {
      let title = decodeXml((blocks[i].match(/<title[^>]*>([\s\S]*?)<\/title>/i) || [])[1]);
      title = title.replace(/^[^•]+•\s*/, '').replace(/^Re:\s*/i, '').trim();
      if (!title || seen.has(title.toLowerCase())) continue;
      seen.add(title.toLowerCase());
      const link = decodeXml((blocks[i].match(/<link[^>]*href="([^"]+)"/i) || [])[1]) || 'https://bogleheads.es/foro/';
      const publishedAt = ((blocks[i].match(/<updated>([\s\S]*?)<\/updated>/i) || [])[1] || '').slice(0, 10);
      out.push({ source, title, link, publishedAt });
    }
  }
  return out;
}

async function fetchXml(url) {
  try {
    const res = await fetchWithGuard(url, { headers: { 'User-Agent': 'GestorFondosLinux/4.7.0' }, signal: AbortSignal.timeout(8000) });
    return res.ok ? await res.text() : '';
  } catch { return ''; }
}

export async function getBogleheadsLiveFeed(force = false) {
  try {
    if (!force && fs.existsSync(BH_CACHE_FILE)) {
      const cached = JSON.parse(fs.readFileSync(BH_CACHE_FILE, 'utf8'));
      if (cached && Date.now() - cached.savedAt < CACHE_TTL_MS) return { ...cached.payload, fromCache: true };
    }
  } catch {}

  const [blogXml, forumXml] = await Promise.all([
    fetchXml('https://bogleheads.es/feed/'),
    fetchXml('https://bogleheads.es/foro/feed'),
  ]);
  const payload = {
    ok: Boolean(blogXml || forumXml),
    fetchedAt: new Date().toISOString(),
    nextRefreshHours: 6,
    fromCache: false,
    articles: parseXml(blogXml, 'GUIA_BLOG', 5),
    forumTopics: parseXml(forumXml, 'FORO_ESPANA', 6),
  };
  try {
    atomicWriteJson(BH_CACHE_FILE,{savedAt:Date.now(),payload});
  } catch {}
  return payload;
}

const plain = (h) => (h || '').replace(/<[^>]*>/g, '').replace(/&(amp|quot|apos|nbsp|#\d{1,6}|#x[\da-f]{1,6});/gi, (e, c) => {
  const m = { amp: '&', quot: '"', apos: "'", nbsp: ' ' }, k = c.toLowerCase();
  if (m[k]) return m[k];
  const v = k.startsWith('#x') ? parseInt(k.slice(2), 16) : Number(k.slice(1));
  return v <= 0x10ffff ? String.fromCodePoint(v) : e;
}).trim();
const tdVal = (h, l) => plain(h.match(new RegExp(`>${l}</th>\\s*<td\\b[^>]*>([\\s\\S]*?)</td>`, 'i'))?.[1]);

function parseMorningstar(html, isin) {
  const dec = globalThis.GFFundOnboarding.decimal;
  if (plain(html.match(/<tr id="KeyStatsIsin"[^>]*>[\s\S]*?<td[^>]*>([^<]*)<\/td>/i)?.[1]) !== isin) return null;
  const nav = html.match(/<tr id="KeyStatsLatestNav"[^>]*>[\s\S]*?<span class="date">(\d{2})\/(\d{2})\/(\d{4})<\/span><\/th>\s*<td>\s*(EUR|USD|GBP|CHF)\s+([\d,.]+)\s*<\/td>/i);
  return {
    name: plain(html.match(/<span class="securityName">([^<]*)<\/span>/i)?.[1]),
    terPct: dec(tdVal(html, 'Ongoing Cost').replace('%', '')),
    navCurrent: nav ? dec(nav[5].replaceAll(',', '')) : null,
    navCurrency: nav?.[4]?.toUpperCase() || null,
    navDate: nav ? `${nav[3]}-${nav[2]}-${nav[1]}` : null,
    cagr3yPct: html.includes('Trailing Returns % (EUR)') ? dec(tdVal(html, '3 Years Annualised')) : null,
  };
}

function parseFt(html, isin, cur) {
  if (tdVal(html, 'ISIN') !== isin) return null;
  const dec = globalThis.GFFundOnboarding.decimal;
  const rq = (l) => plain(html.match(new RegExp(`>${l}</span><span class="mod-ui-data-list__value">([\\s\\S]*?)</li>`, 'i'))?.[1]);
  const dt = Date.parse(`${html.match(/Data delayed[^<]*, as of ([A-Z][a-z]{2} \d{1,2} \d{4})\./)?.[1] || ''} UTC`);
  return {
    name: plain(html.match(/<h1 class="mod-tearsheet-overview__header__name[^"]*">([^<]+)<\/h1>/i)?.[1]),
    terPct: dec(tdVal(html, 'Ongoing charge').replace('%', '')),
    navCurrent: dec(rq(`Price \\(${cur}\\)`).replaceAll(',', '')),
    navCurrency: cur,
    navDate: Number.isFinite(dt) ? new Date(dt).toISOString().slice(0, 10) : null,
    return1yPct: cur === 'EUR' ? dec(rq('1 Year change').replace('%', '')) : null,
    region: tdVal(html, 'IMA sector'),
    bondStyle: tdVal(html, 'Investment style \\(bonds\\)').replace(/(Sensitivity|Credit Quality|Interest-Rate)/g, ' $1').trim(),
    income: tdVal(html, 'Income treatment'),
    category: tdVal(html, 'Morningstar category'),
    ftXid: html.match(/&quot;xid&quot;:&quot;(\d+)&quot;/i)?.[1] || null,
  };
}

export async function lookupFundByIsin(rawIsin, morningstarId, currency = 'EUR') {
  const isin = globalThis.GFFundOnboarding.normalizeIsin(rawIsin);
  if (!isin) throw new Error('Introduce un ISIN válido (12 caracteres).');
  if (!['EUR', 'USD', 'GBP', 'CHF'].includes(currency)) throw new Error('Moneda no admitida.');
  const supplied = String(morningstarId || '').trim();
  const ids = { IE00B42W4L06: 'F00000PA9N', IE0031786696: 'F00000T1HU', IE0032126645: 'F0GBR04UOL', IE00BYX5NX33: 'F00001019E', IE00B03HD191: 'F0GBR052TN' };
  const id = supplied.toUpperCase() || ids[isin];
  if (id && !/^(?:F[A-Z0-9]{9}|0P[A-Z0-9]{8})$/.test(id)) throw new Error('El código Morningstar debe tener 10 caracteres.');
  return dedupeRun(`lookup:${isin}:${id || ''}:${currency}`, LOOKUP_TTL_MS, async () => {
    const dl = async (u, fn) => { try { const r = await fetchWithGuard(u, { signal: AbortSignal.timeout(8500) }); return r.ok ? fn(await r.text()) : null; } catch { return null; } };
    const [ms, ft] = await Promise.all([
      id ? dl(`https://lt.morningstar.com/1c6qh1t6k9/snapshot/snapshot.aspx?LanguageId=en-GB&BaseCurrencyId=${currency}&CurrencyId=${currency}&id=${id}`, (h) => parseMorningstar(h, isin)) : null,
      dl(`https://markets.ft.markitdigital.com/data/funds/tearsheet/summary?s=${isin}%3A${currency}`, (h) => parseFt(h, isin, currency)),
    ]);
    const q = [{ data: ms, source: 'Morningstar' }, { data: ft, source: 'Financial Times' }]
      .filter(({ data }) => data?.navCurrency === currency && data.navCurrent > 0 && data.navDate)
      .sort((a, b) => b.data.navDate.localeCompare(a.data.navDate))[0];
    return {
      isin, name: ms?.name || ft?.name || null, region: ft?.region || null,
      income: ft?.income || null,
      terPct: ms?.terPct ?? ft?.terPct ?? null,
      feeSource: ms?.terPct != null ? 'Morningstar' : ft?.terPct != null ? 'Financial Times' : null,
      navCurrent: q?.data.navCurrent ?? null, navCurrency: q?.data.navCurrency ?? null, navDate: q?.data.navDate ?? null,
      quoteSource: q?.source ?? null, fetchedAt: new Date().toISOString(),
      cagr3yPct: ms?.cagr3yPct ?? null, return1yPct: ft?.return1yPct ?? null,
      ftXid: ft?.ftXid || null, morningstarMismatch: Boolean(supplied && !ms),
    };
  });
}

function ftHistoryRows(html) {
  const rows = [];
  for (const tr of html.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi) || []) {
    const tds = [...tr.matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1]);
    if (tds.length < 5) continue;
    const dateText = (tds[0].match(/mod-ui-hide-small-below[^>]*>([^<]+)</i)?.[1] || tds[0].replace(/<[^>]+>/g, '')).trim();
    const ms = Date.parse(`${dateText} UTC`);
    const close = Number(tds[4].replace(/<[^>]+>/g, '').replaceAll(',', '').trim());
    if (Number.isFinite(ms) && Number.isFinite(close) && close > 0) rows.push({ date: new Date(ms).toISOString().slice(0, 10), nav: close, ms });
  }
  return rows;
}

function pickClosestNav(rows, targetDate, targetMs) {
  if (!rows.length) return null;
  const exact = rows.find((r) => r.date === targetDate);
  if (exact) return exact;
  return [...rows].sort((a, b) => {
    const da = Math.abs(a.ms - targetMs), db = Math.abs(b.ms - targetMs);
    return da !== db ? da - db : a.ms - b.ms;
  })[0];
}

export async function lookupHistoricalNav(isin, currency, targetDate, ftXid) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate || '')) return null;
  const targetMs = Date.parse(`${targetDate}T00:00:00Z`);
  if (!Number.isFinite(targetMs) || targetMs > Date.now() + 86400000) return null;
  const startMs = targetMs - 7 * 86400000;
  const endMs = Math.min(Date.now(), targetMs + 3 * 86400000);
  const fmtSlash = (ms) => new Date(ms).toISOString().slice(0, 10).replaceAll('-', '/');

  if (ftXid) {
    try {
      const url = `https://markets.ft.markitdigital.com/data/equities/ajax/get-historical-prices?startDate=${encodeURIComponent(fmtSlash(startMs))}&endDate=${encodeURIComponent(fmtSlash(endMs))}&symbol=${encodeURIComponent(ftXid)}`;
      const res = await fetchWithGuard(url, { signal: AbortSignal.timeout(8500), headers: { 'User-Agent': 'Mozilla/5.0' } });
      if (res.ok) {
        const { html = '' } = await res.json();
        const rows = ftHistoryRows(html);
        const best = pickClosestNav(rows, targetDate, targetMs);
        if (best) return { historicalNav: best.nav, historicalDate: best.date, historicalCurrency: currency, historicalSource: 'Financial Times' };
      }
    } catch (_e) {}
  }

  try {
    const onboarding = globalThis.GFFundOnboarding;
    const sRes = await fetchWithGuard(`https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(isin)}`, {
      signal: AbortSignal.timeout(7000),
      headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64)' },
    });
    if (sRes.ok) {
      const { quotes = [] } = await sRes.json();
      const cand = quotes.find((q) => q.symbol && !onboarding?.mismatchedTickers?.has(q.symbol) && ['MUTUALFUND', 'ETF'].includes(q.quoteType));
      if (cand) {
        const p1 = Math.floor(startMs / 1000), p2 = Math.ceil(endMs / 1000) + 86400;
        const cRes = await fetchWithGuard(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(cand.symbol)}?period1=${p1}&period2=${p2}&interval=1d`, {
          signal: AbortSignal.timeout(7000),
          headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64)' },
        });
        if (cRes.ok) {
          const chart = (await cRes.json())?.chart?.result?.[0];
          if (chart?.meta?.currency === currency) {
            const closes = chart.indicators?.quote?.[0]?.close || [], tsList = chart.timestamp || [], rows = [];
            for (let i = 0; i < tsList.length; i++) {
              const close = Number(closes[i]), ts = Number(tsList[i]);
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
  } catch (_e) {}

  return null;
}

export async function reviewMarketData(isin) {
  const root = 'https://markets.ft.markitdigital.com/data';
  if (!globalThis.GFFundOnboarding.normalizeIsin(isin)) throw Error('ISIN inválido');
  return dedupeRun(`review:${isin}`, LOOKUP_TTL_MS, async () => {
    const get = async url => {
      const response = await fetchWithGuard(url, { signal: AbortSignal.timeout(14000) });
      if (!response.ok) throw Error('Proveedor HTTP ' + response.status);
      return response;
    };
    const page = await get(root + '/funds/tearsheet/summary?s=' + isin + '%3AEUR');
    const f = parseFt(await page.text(), isin, 'EUR');
    if (!f?.ftXid || !(f.navCurrent > 0) || f.terPct == null || !f.category) throw Error('Ficha EUR, categoría o gastos pendientes');
    if (f.income !== 'Accumulation') throw Error('Falta una serie de rentabilidad total de esta clase');
    const date = ms => new Date(ms).toISOString().slice(0, 10).replaceAll('-', '/');
    const params = new URLSearchParams({ startDate: date(Date.now()-1880*86400000), endDate: date(Date.now()), symbol: f.ftXid });
    const result = await get(root + '/equities/ajax/get-historical-prices?' + params);
    const rows = ftHistoryRows((await result.json()).html).sort((a,b) => a.ms-b.ms);
    const last = rows.at(-1);
    if (!last || Date.now()-last.ms > 8*86400000 || last.ms > Date.now() || rows.length < 650) throw Error('Serie de tres años incompleta o antigua');
    return { ...f, rows };
  });
}

// ----------------------------------------------------------------------------
// MOTOR DE DATOS NÚCLEO-SATÉLITE Y VIGILANCIA DE CARTERA / DIVIDENDOS
// Fuentes gratuitas sin clave: Yahoo Finance v8 (range=2y + events=div),
// Financial Times histórico diario, GDELT Doc 2.0 (atención mediática 12m),
// SEC EDGAR CompanyFacts XBRL (Capex YoY), + hooks opcionales JSON / API key.
// ----------------------------------------------------------------------------
const isoOk = (d) => /^\d{4}-\d{2}-\d{2}$/.test(String(d || ''));

function readSatCacheFile(cacheFile = SAT_CACHE_FILE) {
  if (cacheFile === SAT_CACHE_FILE && satCacheMem) return satCacheMem;
  try {
    const parsed = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
    if (parsed && typeof parsed === 'object' && parsed.instruments && typeof parsed.instruments === 'object') {
      if (cacheFile === SAT_CACHE_FILE) satCacheMem = parsed;
      return parsed;
    }
  } catch {}
  const empty = { updatedAt: null, instruments: {} };
  if (cacheFile === SAT_CACHE_FILE) satCacheMem = empty;
  return empty;
}

export function loadSatelliteCache(cacheFile = SAT_CACHE_FILE) {
  return readSatCacheFile(cacheFile);
}

function sanitizeSatelliteEntry(raw = {}, fallback = {}) {
  const cleanPrices = (arr) => {
    const map = new Map();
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

  const cleanDivs = (arr) => {
    const map = new Map();
    for (const d of arr) {
      const amount = Number(d?.amount);
      if (isoOk(d?.date) && Number.isFinite(amount) && amount > 0) {
        map.set(d.date, { date: d.date, amount: Math.round(amount * 1000000) / 1000000 });
      }
    }
    return [...map.values()].sort((a, b) => a.date.localeCompare(b.date));
  };

  const out = { ...fallback };
  if (Array.isArray(raw.prices) && raw.prices.length) out.prices = cleanPrices(raw.prices);
  if (Array.isArray(raw.dividends)) out.dividends = cleanDivs(raw.dividends);
  if (raw.income) out.income = String(raw.income);
  if (raw.priceCurrency) out.priceCurrency = String(raw.priceCurrency).toUpperCase();
  if (raw.source) out.source = String(raw.source);
  if (raw.fetchedAt) out.fetchedAt = String(raw.fetchedAt);
  if (raw.valuation && typeof raw.valuation === 'object') {
    const cur = Number(raw.valuation.current), mean = Number(raw.valuation.histMean), std = Number(raw.valuation.histStd);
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
      .map((x) => ({ shares: Number(x?.shares), nav: Number(x?.nav), date: isoOk(x?.date) ? x.date : undefined }))
      .filter((x) => Number.isFinite(x.shares) && Number.isFinite(x.nav) && x.nav > 0);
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

export function importSatelliteData(rawPayload, cacheFile = SAT_CACHE_FILE) {
  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    throw new Error('Formato de datos satélite inválido.');
  }
  const onboarding = globalThis.GFFundOnboarding;
  const srcMap = rawPayload.instruments && typeof rawPayload.instruments === 'object' ? rawPayload.instruments : rawPayload;
  const prev = readSatCacheFile(cacheFile);
  const nextInstruments = { ...(prev.instruments || {}) };
  let importedCount = 0;

  for (const [rawKey, entry] of Object.entries(srcMap)) {
    const isin = onboarding.normalizeIsin(rawKey);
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
  if (cacheFile === SAT_CACHE_FILE) satCacheMem = next;
  return { ...next, importedCount };
}

export async function fetchYahooDailySeriesAndDividends(ticker) {
  if (!ticker) throw new Error('Ticker Yahoo vacío');
  return dedupeRun(`sat-yahoo:${ticker}`, LOOKUP_TTL_MS, async () => {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?interval=1d&range=2y&events=div`;
    const res = await fetchWithGuard(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64)' },
      signal: AbortSignal.timeout(9500),
    });
    if (!res.ok) throw new Error(`Yahoo HTTP ${res.status}`);
    const json = await res.json();
    const chart = json?.chart?.result?.[0];
    if (!chart) throw new Error('Respuesta Yahoo vacía');
    const tsList = chart.timestamp || [];
    const closes = chart.indicators?.quote?.[0]?.close || [];
    const adjCloses = chart.indicators?.adjclose?.[0]?.adjclose || [];
    const byDate = new Map();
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
    const dividends = Object.values(divMap)
      .map((d) => {
        const dt = Number(d?.date);
        const amt = Number(d?.amount);
        return Number.isFinite(dt) && Number.isFinite(amt) && amt > 0
          ? { date: new Date(dt * 1000).toISOString().slice(0, 10), amount: Math.round(amt * 1000000) / 1000000 }
          : null;
      })
      .filter(Boolean)
      .sort((a, b) => a.date.localeCompare(b.date));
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

async function lookupYahooTickerForIsin(isin) {
  return dedupeRun(`sat-ysearch:${isin}`, LOOKUP_TTL_MS, async () => {
    const onboarding = globalThis.GFFundOnboarding;
    const url = `https://query1.finance.yahoo.com/v1/finance/search?q=${encodeURIComponent(isin)}`;
    const res = await fetchWithGuard(url, {
      headers: { Accept: 'application/json', 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64)' },
      signal: AbortSignal.timeout(7000),
    });
    if (!res.ok) return null;
    const { quotes = [] } = await res.json();
    const cand = quotes.find((q) => q.symbol && !onboarding?.mismatchedTickers?.has(q.symbol) && ['ETF', 'MUTUALFUND'].includes(q.quoteType));
    return cand?.symbol || null;
  });
}

async function fetchFtDailySeries(isin, currency = 'EUR') {
  const ficha = await lookupFundByIsin(isin, null, currency);
  if (!ficha?.ftXid) return null;
  return dedupeRun(`sat-ft:${ficha.ftXid}`, LOOKUP_TTL_MS, async () => {
    const fmt = (ms) => new Date(ms).toISOString().slice(0, 10).replaceAll('-', '/');
    const params = new URLSearchParams({
      startDate: fmt(Date.now() - 560 * 86400000),
      endDate: fmt(Date.now()),
      symbol: ficha.ftXid,
    });
    const res = await fetchWithGuard(`https://markets.ft.markitdigital.com/data/equities/ajax/get-historical-prices?${params}`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64)' },
      signal: AbortSignal.timeout(10000),
    });
    if (!res.ok) throw new Error(`FT histórico HTTP ${res.status}`);
    const rows = ftHistoryRows((await res.json()).html || '').sort((a, b) => a.ms - b.ms);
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

export async function fetchGdeltMediaZScore(query) {
  if (!query) return null;
  return dedupeRun(`sat-gdelt:${query}`, SATELLITE_TTL_MS, async () => {
    try {
      const url = `https://api.gdeltproject.org/api/v2/doc/doc?query=${encodeURIComponent(query)}&mode=timelinevol&format=json&timespan=3m`;
      const res = await fetchWithGuard(url, { signal: AbortSignal.timeout(8000) });
      if (!res.ok) return null;
      const rawText = await res.text();
      const json = JSON.parse(rawText);
      const series = (json?.timeline?.[0]?.data || []).map((p) => Number(p?.value)).filter(Number.isFinite);
      if (series.length < 30) return null;
      const baseline = series.slice(0, -7);
      const recent = series.slice(-7);
      const meanBase = baseline.reduce((s, v) => s + v, 0) / baseline.length;
      const variance = baseline.reduce((s, v) => s + Math.pow(v - meanBase, 2), 0) / Math.max(1, baseline.length - 1);
      const std = Math.sqrt(variance);
      if (!(std > 1e-6)) return null;
      const meanRecent = recent.reduce((s, v) => s + v, 0) / recent.length;
      return Math.round(((meanRecent - meanBase) / std) * 100) / 100;
    } catch {
      return null;
    }
  });
}

export async function fetchSecEdgarCapexYoY(ciks = []) {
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
        const json = await res.json();
        const gaap = json?.facts?.['us-gaap'] || {};
        const items = [
          ...(gaap.PaymentsToAcquirePropertyPlantAndEquipment?.units?.USD || []),
          ...(gaap.PaymentsToAcquireProductiveAssets?.units?.USD || []),
        ];
        const byKey = new Map();
        for (const it of items) {
          if (!isoOk(it?.start) || !isoOk(it?.end) || !Number.isFinite(Number(it?.val)) || Number(it.val) <= 0) continue;
          const spanDays = (Date.parse(`${it.end}T00:00:00Z`) - Date.parse(`${it.start}T00:00:00Z`)) / 86400000;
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
            const diff = (latestMs - Date.parse(`${q.end}T00:00:00Z`)) / 86400000;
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
  const valid = changes.filter(Number.isFinite);
  if (!valid.length) return null;
  return Math.round((valid.reduce((s, v) => s + v, 0) / valid.length) * 100) / 100;
}

async function fetchOptionalExternalSatelliteFeed() {
  const customUrl = process.env.GF_SATELLITE_URL;
  if (!customUrl) return null;
  try {
    const res = await fetchWithGuard(customUrl, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const json = await res.json();
    return json?.instruments && typeof json.instruments === 'object' ? json.instruments : json;
  } catch {
    return null;
  }
}

export async function syncSatelliteFeeds(funds = [], { force = false, cacheFile = SAT_CACHE_FILE, universe = SATELLITE_UNIVERSE } = {}) {
  const prev = readSatCacheFile(cacheFile);
  const onboarding = globalThis.GFFundOnboarding;
  const targetsByIsin = new Map();

  for (const u of universe) {
    const isin = onboarding.normalizeIsin(u.isin);
    if (isin) targetsByIsin.set(isin, { ...u, isin });
  }
  for (const f of funds) {
    const isin = onboarding.normalizeIsin(f.isin);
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
    return { ...prev, fromCache: true, syncedCount: 0, errors: [] };
  }

  const externalMap = (await fetchOptionalExternalSatelliteFeed()) || {};
  const nextInstruments = { ...(prev.instruments || {}) };
  const errors = [];
  let syncedCount = 0;

  await mapWithConcurrency([...targetsByIsin.values()], CONCURRENCY_LIMIT, async (target) => {
    const prevEntry = prev.instruments?.[target.isin] || {};
    const nowIso = new Date().toISOString();
    try {
      let pricePayload = null;
      const ticker = target.yahooTicker && !onboarding.mismatchedTickers.has(target.yahooTicker)
        ? target.yahooTicker
        : (target.vehicle === 'ETF' ? await lookupYahooTickerForIsin(target.isin) : null);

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

      const ext = externalMap[target.isin] || {};
      const patch = {
        ...ext,
        ...(pricePayload || {}),
        income: target.income || pricePayload?.income || ext.income || prevEntry.income || null,
        lastSyncAttemptAt: nowIso,
      };
      if (capexYoYPct != null) patch.capexYoYPct = capexYoYPct;
      if (mediaZScore != null) patch.saturation = { ...(prevEntry.saturation || {}), ...(ext.saturation || {}), mediaZScore };

      if (!pricePayload && mediaZScore == null && capexYoYPct == null && !Object.keys(ext).length) {
        throw new Error('Sin serie diaria disponible desde Yahoo/FT');
      }

      patch.syncError = null;
      nextInstruments[target.isin] = sanitizeSatelliteEntry(patch, prevEntry);
      syncedCount++;
    } catch (err) {
      errors.push(`${target.shortName || target.isin}: ${err.message}`);
      nextInstruments[target.isin] = sanitizeSatelliteEntry(
        { syncError: err.message, lastSyncAttemptAt: nowIso },
        prevEntry,
      );
    }
  });

  const payload = { updatedAt: new Date().toISOString(), instruments: nextInstruments };
  try {
    atomicWriteJson(cacheFile, payload);
    if (cacheFile === SAT_CACHE_FILE) satCacheMem = payload;
  } catch {}
  return { ...payload, fromCache: false, syncedCount, errors };
}
