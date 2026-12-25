// ============================================================================
// STORAGE-NOTIFY.MJS · PERSISTENCIA JSON EN RAÍZ, JOURNAL ATÓMICO + TELEGRAM
// ============================================================================
import fs from 'node:fs';
import path from 'node:path';
import { dueSlot } from './telegram.mjs';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_MODE_CONFIG,
  DEFAULT_SLIDERS,
  DEFAULT_TELEGRAM_CONFIG,
  INITIAL_COUNTERFACTUALS,
  INITIAL_FUNDS,
} from './config-seed.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const STATE_FILE = path.join(__dirname, 'portfolio-state.json');
const CF_FILE = path.join(__dirname, 'counterfactual-history.json');
const TG_META_FILE = path.join(__dirname, 'telegram-meta.json');
const JOURNAL_FILE = path.join(__dirname, 'operation-journal.json');

export function atomicWriteJson(filePath, payload) {
  if (filePath instanceof URL) filePath=fileURLToPath(filePath);
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2,6)}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(payload), {mode:0o600,flag:'wx'});
  fs.renameSync(tmpPath, filePath);
}

function loadJson(file,initial,valid) {
  if (!fs.existsSync(file)) atomicWriteJson(file,initial);
  const data=JSON.parse(fs.readFileSync(file,'utf8'));
  if (!valid(data)) throw Error('Formato inválido en '+path.basename(file)+'. Se conserva el original.');
  return data;
}

export function normalizeLoadedState(state) {
  return {
    weeklyReview: null,
    rotationDates: {},
    revision: 0,
    operationsLedger: [],
    processedRequests: [],
    ...state,
    sliders: { ...DEFAULT_SLIDERS, ...state.sliders },
    modeConfig: { ...DEFAULT_MODE_CONFIG, ...state.modeConfig },
    telegramConfig: { ...DEFAULT_TELEGRAM_CONFIG, ...state.telegramConfig },
  };
}

export function loadPortfolioState(stateFile = STATE_FILE) {
  const state=loadJson(stateFile,{
    funds:INITIAL_FUNDS,sliders:DEFAULT_SLIDERS,modeConfig:DEFAULT_MODE_CONFIG,telegramConfig:DEFAULT_TELEGRAM_CONFIG,
  },s=>Array.isArray(s?.funds));
  return normalizeLoadedState(state);
}

export const savePortfolioState=(state, stateFile = STATE_FILE)=>atomicWriteJson(stateFile,state);
export const loadCounterfactuals=(cfFile = CF_FILE)=>loadJson(cfFile,INITIAL_COUNTERFACTUALS,Array.isArray);
export const saveCounterfactuals=(list, cfFile = CF_FILE)=>atomicWriteJson(cfFile,list);

export function appendCounterfactual(entry, cfFile = CF_FILE) {
  const list = loadCounterfactuals(cfFile);
  list.unshift(entry);
  const trimmed = list.slice(0, 40);
  atomicWriteJson(cfFile, trimmed);
  return trimmed;
}

/**
 * Escritura en dos fases con recuperación ante caídas entre portfolio-state y counterfactuals.
 */
export function commitOperationBundle({
  stateFile = STATE_FILE,
  cfFile = CF_FILE,
  journalFile = JOURNAL_FILE,
  opId,
  beforeState,
  beforeCounterfactuals,
  nextState,
  nextCounterfactuals,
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
  stateFile = STATE_FILE,
  cfFile = CF_FILE,
  journalFile = JOURNAL_FILE,
} = {}) {
  if (!fs.existsSync(journalFile)) return { recovered: false };
  try {
    const journal = JSON.parse(fs.readFileSync(journalFile, 'utf8'));
    if (journal?.status !== 'PREPARED') return { recovered: false };
    const curState = fs.existsSync(stateFile) ? JSON.parse(fs.readFileSync(stateFile, 'utf8')) : null;
    const stateCommitted = Boolean(
      curState && (curState.revision === journal.nextState?.revision ||
      (curState.operationsLedger || []).some((o) => o.opId === journal.opId))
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
  } catch (err) {
    return { recovered: false, error: err.message };
  }
}

// ----------------------------------------------------------------------------
function readMeta(metaFile = TG_META_FILE) {
  if (!fs.existsSync(metaFile)) return {};
  try {
    return JSON.parse(fs.readFileSync(metaFile,'utf8')) || {};
  } catch (err) {
    console.warn('telegram-meta.json corrupto, se ignora:', err.message);
    return {};
  }
}
export function getTelegramStatus(cfg = {}, metaFile = TG_META_FILE, now = Date.now()) {
  const meta = readMeta(metaFile);
  if (!cfg.botToken || !cfg.chatId) return { status: 'UNCONFIGURED', label: 'Sin configurar', ...meta };
  if (now < (meta.retryUntilMs || 0)) return { status: 'FAILED', label: 'En espera (reintento)', ...meta };
  if (meta.lastStatus === 'FAILED') return { status: 'FAILED', label: 'Fallido', ...meta };
  const slotNow = dueSlot(cfg, meta, new Date(now));
  if (slotNow) return { status: 'PENDING', label: 'Pendiente de envío', pendingSlot: slotNow, ...meta };
  if (meta.lastStatus === 'SENT' || meta.lastSentAt) return { status: 'SENT', label: 'Enviado', ...meta };
  return { status: 'PENDING', label: 'Pendiente', ...meta };
}
export const scheduledSlot=(cfg, metaFile = TG_META_FILE, now = new Date())=>dueSlot(cfg,readMeta(metaFile),now);
let sending=false;
export async function sendReport(cfg,text,slot=null,post=fetch, metaFile = TG_META_FILE, nowDate = new Date()) {
  if (!cfg.botToken || !cfg.chatId) return {ok:false,status:'FAILED',detail:'Configura el bot y el chat de Telegram.'};
  if (sending) return {ok:false,status:'PENDING',detail:'Ya hay un envío en curso.'};
  const meta=readMeta(metaFile);
  if (slot && slot!==dueSlot(cfg,meta,nowDate)) return {ok:false,status:'PENDING',detail:'Fuera del horario de envío.'};
  const now = nowDate.getTime();
  if (now<meta.retryUntilMs) return {ok:false,status:'FAILED',detail:'Telegram ha pedido esperar antes del próximo envío.'};
  sending=true;
  try {
    const res=await post('https://api.telegram.org/bot'+cfg.botToken+'/sendMessage',{
      method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(8500),
      body:JSON.stringify({chat_id:cfg.chatId,text,disable_web_page_preview:true}),
    });
    const data=await res.json().catch(()=>({}));
    if (res.ok && data.ok) {
      atomicWriteJson(metaFile,{...meta,lastSentAt:now,lastAttemptAt:now,lastStatus:'SENT',lastDetail:'Mensaje entregado en Telegram.',retryUntilMs:0,...(slot?{lastSlot:slot}:{})});
      return {ok:true,status:'SENT',detail:'Mensaje entregado en Telegram.'};
    }
    const seconds=res.status===429 ? Math.max(5,Number(data.parameters?.retry_after)||30) : 900;
    const detail='Telegram HTTP '+res.status+'. Espera '+seconds+' segundos.';
    atomicWriteJson(metaFile,{...meta,lastAttemptAt:now,lastStatus:'FAILED',lastDetail:detail,retryUntilMs:now+seconds*1000});
    return {ok:false,status:'FAILED',detail};
  } catch {
    const detail='No se pudo confirmar la entrega en Telegram.';
    atomicWriteJson(metaFile,{...meta,lastAttemptAt:now,lastStatus:'FAILED',lastDetail:detail,retryUntilMs:now+900000});
    return {ok:false,status:'FAILED',detail};
  } finally {sending=false;}
}
