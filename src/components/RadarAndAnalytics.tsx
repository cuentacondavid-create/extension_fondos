// ============================================================================
// SRC/COMPONENTS/RADARANDANALYTICS.TSX · SATÉLITE, BOGLEHEADS, GRÁFICOS,
// FICHA CUANTITATIVA Y MODALES (AÑADIR FONDO, LIQUIDACIÓN, AYUDA)
// ============================================================================
import React, { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  AlertCircle,
  BookOpen,
  Compass,
  Download,
  ExternalLink,
  FileUp,
  HelpCircle,
  RefreshCw,
  Search,
  Sparkles,
  TrendingUp,
  X,
} from 'lucide-react';
import { decimal, madridDate, normalizeIsin, type RiskTier } from '../engine/core.ts';
import { fmtDate, fmtDateTime, fmtEur, fmtPct, fmtSignedEur, fmtSignedPct } from './PortfolioViews.tsx';

const safeHref = (url: unknown): string | null => {
  try {
    const parsed = new URL(String(url || ''));
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.toString() : null;
  } catch {
    return null;
  }
};

// ----------------------------------------------------------------------------
// 1. RADAR NÚCLEO–SATÉLITE Y VIGILANCIA DE DIVIDENDOS
// ----------------------------------------------------------------------------
export function SatelliteSection({
  satellite,
  satelliteConfig,
  saving,
  syncingSat,
  onSaveConfig,
  onSyncSatellite,
  onImportSatelliteJson,
  onNotify,
}: {
  satellite: any;
  satelliteConfig: any;
  saving: boolean;
  syncingSat: boolean;
  onSaveConfig: (patch: Record<string, any>) => void;
  onSyncSatellite: () => void;
  onImportSatelliteJson: (json: unknown) => void;
  onNotify?: (text: string, tone?: 'info' | 'success' | 'error') => void;
}) {
  const [cfg, setCfg] = useState({ ...satelliteConfig });
  useEffect(() => {
    setCfg({ ...satelliteConfig });
  }, [satelliteConfig]);

  if (!satellite) return null;

  const alloc = satellite.allocation || {};
  const corePct = Number(alloc.coreCurrentPct ?? 0);
  const satPct = Number(alloc.satelliteCurrentPct ?? 0);
  const satBudget = Number(alloc.satelliteAvailableBudgetEur ?? 0);
  const candidates: any[] = satellite.acquisitionCandidates || [];
  const vetoed: any[] = satellite.vetoedCandidates || [];
  const surveillance: any[] = satellite.surveillance || [];
  const universe: any[] = satellite.universeSummary || satellite.universeRows || [];

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      onImportSatelliteJson(JSON.parse(await file.text()));
    } catch {
      onNotify?.('El archivo satélite no es un JSON válido.', 'error');
    }
  };

  return (
    <section id="sec-satelite" className="gf-panel p-4 space-y-4 scroll-mt-20">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
            <Compass className="h-4 w-4 text-sky-400" />
            Radar Núcleo–Satélite y vigilancia de dividendos
          </h2>
          <p className="text-xs text-[#8aa0b8]">
            Objetivo {cfg.coreTargetPct} % núcleo / {cfg.satelliteTargetPct} % satélite · Preferencia UCITS traspasable frente a ETF · Veto de saturación.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={syncingSat} onClick={onSyncSatellite} className="gf-btn gf-btn-secondary text-xs">
            <RefreshCw className={`h-3.5 w-3.5 ${syncingSat ? 'animate-spin' : ''}`} />
            {syncingSat ? 'Actualizando…' : 'Sincronizar radar'}
          </button>
          <label className="gf-btn gf-btn-secondary text-xs cursor-pointer">
            <FileUp className="h-3.5 w-3.5" />
            Importar JSON
            <input type="file" accept=".json,application/json" className="hidden" onChange={handleFile} />
          </label>
        </div>
      </div>

      {/* Barra de asignación Núcleo / Satélite */}
      <div className="gf-well p-3 space-y-2">
        <div className="flex flex-wrap justify-between gap-2 text-xs tabular-nums">
          <span className="text-slate-200">
            Núcleo: <strong>{fmtPct(corePct, 1)}</strong> ({fmtEur(alloc.coreCurrentEur ?? 0)})
          </span>
          <span className="text-purple-300">
            Satélite: <strong>{fmtPct(satPct, 1)}</strong> ({fmtEur(alloc.satelliteCurrentEur ?? 0)})
          </span>
          <span className="text-emerald-300">
            Margen satélite: <strong>{fmtEur(satBudget)}</strong>
          </span>
        </div>
        <div className="h-2.5 w-full rounded-full overflow-hidden flex bg-[#080d14] border border-[#1f2f42]" aria-hidden="true">
          <div className="h-full bg-sky-400/80 transition-all" style={{ width: `${Math.min(100, Math.max(0, corePct))}%` }} />
          <div className="h-full bg-purple-400/80 transition-all" style={{ width: `${Math.min(100, Math.max(0, satPct))}%` }} />
        </div>
      </div>

      {/* Candidatos y vetados */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="gf-well p-3.5 space-y-2">
          <h3 className="text-xs font-semibold text-emerald-300 uppercase tracking-wider">
            Candidatos de adquisición ({candidates.length})
          </h3>
          {candidates.length === 0 ? (
            <p className="text-xs text-[#8aa0b8]">
              Sin candidatos con serie diaria confirmada y señal alcista activa. Sincroniza el radar o importa un JSON de métricas.
            </p>
          ) : (
            <div className="space-y-2">
              {candidates.map((c: any) => (
                <div key={c.isin} className="p-2.5 rounded-md bg-[#0d1623] border border-[#1f2f42] text-xs space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-100">{c.name}</span>
                    <span className="font-mono text-[10.5px] px-1.5 py-0.5 rounded bg-sky-500/15 text-sky-300 border border-sky-500/30">
                      {c.vehicle}
                    </span>
                  </div>
                  <div className="text-[#8aa0b8] font-mono tabular-nums text-[11px]">
                    {c.isin} · {c.themeLabel} · Score {c.compositeScore ?? '—'}
                  </div>
                  {Array.isArray(c.strategiesTriggered) && c.strategiesTriggered.length > 0 && (
                    <div className="text-emerald-300/90 text-[11px]">{c.strategiesTriggered.join(' · ')}</div>
                  )}
                  {c.fiscalNote && <div className="text-amber-300/90 text-[11px]">{c.fiscalNote}</div>}
                  {(c.purchaseInterval?.cadence || c.purchaseScheduleNote) && (
                    <div className="text-[#8aa0b8] text-[11px]">{c.purchaseInterval?.cadence || c.purchaseScheduleNote}{c.purchaseInterval?.tranches ? ` · ${c.purchaseInterval.tranches}` : ''}</div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="gf-well p-3.5 space-y-2">
          <h3 className="text-xs font-semibold text-rose-300 uppercase tracking-wider">
            Vigilancia / Vetados ({vetoed.length})
          </h3>
          {vetoed.length === 0 ? (
            <p className="text-xs text-[#8aa0b8]">Ningún vehículo del universo presenta veto por saturación o falta de tendencia.</p>
          ) : (
            <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
              {vetoed.map((v: any) => (
                <div key={v.isin} className="p-2.5 rounded-md bg-[#0d1623] border border-[#1f2f42] text-xs">
                  <div className="flex justify-between gap-2">
                    <span className="font-medium text-slate-200">{v.name || v.shortName}</span>
                    <span className="font-mono text-[10.5px] text-rose-300">{v.flagsCount ? `VETADO (${v.flagsCount}/3)` : 'VETADO'}</span>
                  </div>
                  <div className="text-[11px] text-[#8aa0b8] mt-0.5">{v.reason || (v.flags || []).join(' · ') || 'Criterios no cumplidos'}</div>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Tabla de vigilancia activa */}
      {surveillance.length > 0 && (
        <div className="gf-table-wrap">
          <table className="gf-table">
            <thead>
              <tr>
                <th>Posición</th>
                <th>Estado</th>
                <th>Tendencia / Momentum</th>
                <th>Salud dividendo</th>
                <th>Acción sugerida</th>
              </tr>
            </thead>
            <tbody>
              {surveillance.map((s: any) => (
                <tr key={s.fundId || s.id || s.isin}>
                  <td>
                    <div className="text-slate-100 font-medium">{s.name}</div>
                    <div className="text-[11px] font-mono text-[#8aa0b8]">{s.isin} · {s.vehicle}</div>
                  </td>
                  <td className="whitespace-nowrap">
                    {s.status === 'VENDER_O_TRASPASAR' ? (
                      <span className="px-2 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 text-[11px] font-medium">
                        VENDER / TRASPASAR
                      </span>
                    ) : s.dividend?.status === 'ALERTA_DIVIDENDO' ? (
                      <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[11px] font-medium">
                        ALERTA DIVIDENDO
                      </span>
                    ) : s.status === 'VIGILAR' ? (
                      <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[11px] font-medium">
                        VIGILAR
                      </span>
                    ) : s.status === 'SIN_DATOS_SERIE' ? (
                      <span className="text-[#8aa0b8] text-xs">Sin serie</span>
                    ) : false ? (
                      <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-300 border border-amber-500/30 text-[11px] font-medium">
                        ALERTA_DIVIDENDO
                      </span>
                    ) : (
                      <span className="text-emerald-300 text-xs">Normal</span>
                    )}
                  </td>
                  <td className="text-xs text-[#8aa0b8] tabular-nums">
                    {s.trend?.passesSma200 == null ? (s.trend?.reason || 'Sin serie') : s.trend.passesSma200 ? `> SMA200 (${fmtSignedPct(s.trend.distSma200Pct, 1)})` : `< SMA200 (${fmtSignedPct(s.trend.distSma200Pct, 1)})`}
                    {s.trend?.momentumPct != null ? ` · M ${fmtSignedPct(s.trend.momentumPct, 1)}` : ''}
                  </td>
                  <td className="text-xs text-[#8aa0b8]">{s.dividend?.summary || 'Acumulación / OK'}</td>
                  <td className="text-xs text-slate-200">{s.exitAction || 'Mantener'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Configuración Núcleo–Satélite */}
      <details className="gf-details">
        <summary>Parámetros Núcleo–Satélite</summary>
        <div className="gf-details-body space-y-3">
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
            <label className="flex flex-col gap-1 text-[11px] text-[#8aa0b8]">
              Núcleo objetivo (%)
              <input
                type="number"
                min={50}
                max={95}
                className="gf-input"
                value={cfg.coreTargetPct}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setCfg((p: any) => ({ ...p, coreTargetPct: val, satelliteTargetPct: Math.round((100 - val) * 100) / 100 }));
                }}
              />
            </label>
            <label className="flex flex-col gap-1 text-[11px] text-[#8aa0b8]">
              Top K candidatos
              <input
                type="number"
                min={1}
                max={5}
                className="gf-input"
                value={cfg.topK}
                onChange={(e) => setCfg((p: any) => ({ ...p, topK: Number(e.target.value) }))}
              />
            </label>
            <label className="flex flex-col gap-1 text-[11px] text-[#8aa0b8]">
              Intervalo compra (días)
              <input
                type="number"
                min={3}
                max={60}
                className="gf-input"
                value={cfg.buyIntervalDays}
                onChange={(e) => setCfg((p: any) => ({ ...p, buyIntervalDays: Number(e.target.value) }))}
              />
            </label>
            <label className="flex flex-col gap-1 text-[11px] text-[#8aa0b8]">
              Spread ETF est. (%)
              <input
                type="number"
                step={0.05}
                min={0}
                max={5}
                className="gf-input"
                value={cfg.estimatedSpreadPct}
                onChange={(e) => setCfg((p: any) => ({ ...p, estimatedSpreadPct: Number(e.target.value) }))}
              />
            </label>
            <label className="flex flex-col gap-1 text-[11px] text-[#8aa0b8]">
              Recorte dividendo (%)
              <input
                type="number"
                min={1}
                max={80}
                className="gf-input"
                value={cfg.dividendDropThresholdPct}
                onChange={(e) => setCfg((p: any) => ({ ...p, dividendDropThresholdPct: Number(e.target.value) }))}
              />
            </label>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-4">
              <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(cfg.enabled)}
                  onChange={(e) => setCfg((p: any) => ({ ...p, enabled: e.target.checked }))}
                />
                Activar radar satélite
              </label>
              <label className="flex items-center gap-2 text-xs text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(cfg.excludeLastMonthInMomentum)}
                onChange={(e) => setCfg((p: any) => ({ ...p, excludeLastMonthInMomentum: e.target.checked }))}
              />
              Excluir último mes en momentum (12–1)
              </label>
            </div>
            <button
              type="button"
              disabled={saving}
              onClick={() => onSaveConfig(cfg)}
              className="gf-btn gf-btn-primary text-xs"
            >
              Guardar configuración
            </button>
          </div>
        </div>
      </details>

      {/* Universo completo */}
      {universe.length > 0 && (
        <details className="gf-details">
          <summary>Universo completo vigilado ({universe.length} instrumentos)</summary>
          <div className="gf-details-body">
            <div className="gf-table-wrap">
              <table className="gf-table">
                <thead>
                  <tr>
                    <th>Instrumento</th>
                    <th>Tipo</th>
                    <th>Bloque</th>
                    <th>Temática</th>
                    <th>Traspasable</th>
                  </tr>
                </thead>
                <tbody>
                  {universe.map((u: any) => (
                    <tr key={u.isin}>
                      <td>
                        <div className="text-slate-100 font-medium">{u.shortName || u.name}</div>
                        <div className="text-[11px] font-mono text-[#8aa0b8]">{u.isin}</div>
                      </td>
                      <td className="font-mono text-[11px] text-sky-300">{u.vehicle}</td>
                      <td className="text-xs text-[#8aa0b8]">{u.block}</td>
                      <td className="text-xs text-[#8aa0b8]">{u.themeLabel}</td>
                      <td className={`text-xs ${u.transferable ? 'text-emerald-300' : 'text-[#8aa0b8]'}`}>
                        {u.transferable ? 'Sí (IRPF diferido)' : 'No (ETF/ETC)'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </details>
      )}
    </section>
  );
}

// ----------------------------------------------------------------------------
// 2. AUDITORÍA BOGLEHEADS: X-RAY, REGLA 4 %, IPS Y COMUNIDAD
// ----------------------------------------------------------------------------
export function BogleheadsSection({
  bogleheadsAudit,
  feed,
  loadingFeed,
  onRefreshFeed,
}: {
  bogleheadsAudit: any;
  feed: any;
  loadingFeed: boolean;
  onRefreshFeed: () => void;
}) {
  const xrayList: any[] = bogleheadsAudit?.xray?.regions || bogleheadsAudit?.xray?.breakdown || (Array.isArray(bogleheadsAudit?.xray) ? bogleheadsAudit.xray : []);
  const w4 = bogleheadsAudit?.withdrawal4Pct || {};
  const ips: string = bogleheadsAudit?.ipsMarkdown || '';

  const downloadIps = () => {
    const blob = new Blob([ips], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `politica-inversion-ips-${madridDate()}.md`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="gf-panel p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-emerald-400" />
            Auditoría Bogleheads · X-Ray, regla del 4 % e IPS
          </h2>
          <p className="text-xs text-[#8aa0b8]">Exposición geográfica, simulación de retiro perpetuo y documento de política de inversión.</p>
        </div>
        <button type="button" disabled={!ips} onClick={downloadIps} className="gf-btn gf-btn-secondary text-xs">
          <Download className="h-3.5 w-3.5" />
          Descargar IPS (.md)
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* X-Ray */}
        <div className="gf-well p-3.5 space-y-2.5 lg:col-span-2">
          <h3 className="text-xs font-semibold text-slate-200 uppercase tracking-wider">Exposición regional (X-Ray)</h3>
          {xrayList.length === 0 ? (
            <p className="text-xs text-[#8aa0b8]">Sin datos de exposición.</p>
          ) : (
            <div className="space-y-2">
              {xrayList.map((r: any, idx: number) => {
                const label = r.region || r.label || r.name || `Región ${idx + 1}`;
                const weight = Number(r.weightPct ?? r.pct ?? 0);
                const eurVal = r.valueEur ?? r.eur;
                const isHigh = r.status === 'ALTO';
                return (
                  <div key={label} className="space-y-1 text-xs">
                    <div className="flex justify-between gap-2 tabular-nums">
                      <span className="text-slate-200 truncate flex items-center gap-1.5">
                        {label}
                        {isHigh && <span className="text-[10.5px] font-mono text-amber-300">(&gt; máx. {r.cap} %)</span>}
                      </span>
                      <span className="text-[#8aa0b8] shrink-0">
                        {eurVal != null ? `${fmtEur(eurVal)} · ` : ''}
                        <strong className={isHigh ? 'text-amber-300' : 'text-slate-100'}>{fmtPct(weight, 1)}</strong>
                      </span>
                    </div>
                    <div className="h-1.5 rounded-full bg-[#080d14] overflow-hidden">
                      <div
                        className={`h-full rounded-full ${isHigh ? 'bg-amber-400/80' : 'bg-sky-400/80'}`}
                        style={{ width: `${Math.min(100, Math.max(0, weight))}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Regla 4 % */}
        <div className="gf-well p-3.5 space-y-2.5">
          <h3 className="text-xs font-semibold text-slate-200 uppercase tracking-wider">Simulación retiro 4 %</h3>
          <div className="space-y-2 text-xs tabular-nums">
            <div className="flex justify-between">
              <span className="text-[#8aa0b8]">Retiro anual bruto</span>
              <span className="font-semibold text-emerald-300">{fmtEur(w4.annualWithdrawalEur ?? w4.annualEur ?? 0)}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#8aa0b8]">Renta mensual aprox.</span>
              <span className="font-semibold text-slate-100">{fmtEur(w4.monthlyWithdrawalEur ?? w4.monthlyEur ?? 0)}</span>
            </div>
            {Array.isArray(w4.order) && w4.order.length > 0 && (
              <div className="pt-2 border-t border-[#1f2f42] space-y-1">
                <div className="text-[11px] font-medium text-[#8aa0b8]">Orden fiscal óptimo de reembolso</div>
                {w4.order.map((o: any, i: number) => (
                  <div key={o.name || i} className="flex justify-between gap-2 text-[11px]">
                    <span className="text-slate-300 truncate">{i + 1}. {o.name}</span>
                    <span className="text-sky-300 shrink-0">IRPF ~{fmtPct(o.irpfEstPct, 1)}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Comunidad Bogleheads.es */}
      <details className="gf-details">
        <summary>Guía y foro Bogleheads.es ({(feed?.articles?.length || 0) + (feed?.forumTopics?.length || 0)} entradas)</summary>
        <div className="gf-details-body space-y-3">
          <div className="flex items-center justify-between text-xs text-[#8aa0b8]">
            <span>
              {feed?.fetchedAt ? `Actualizado: ${fmtDateTime(feed.fetchedAt)}` : 'Sin conexión previa'}
              {feed?.fromCache ? ' · caché local' : ''}
            </span>
            <button type="button" disabled={loadingFeed} onClick={onRefreshFeed} className="gf-btn gf-btn-secondary py-1 px-2.5 text-xs">
              <RefreshCw className={`h-3 w-3 ${loadingFeed ? 'animate-spin' : ''}`} />
              Recargar
            </button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
            <div className="space-y-1.5">
              <div className="font-semibold text-slate-200">Artículos guía</div>
              {(feed?.articles || []).map((art: any, idx: number) => {
                const href = safeHref(art.link);
                return (
                  <div key={idx} className="flex items-center justify-between gap-2 py-1 border-b border-[#152232] last:border-0">
                    {href ? (
                      <a href={href} target="_blank" rel="noopener noreferrer" className="text-sky-300 hover:underline flex items-center gap-1 truncate">
                        <span className="truncate">{art.title}</span>
                        <ExternalLink className="h-3 w-3 shrink-0" />
                      </a>
                    ) : (
                      <span className="text-slate-300 truncate">{art.title}</span>
                    )}
                    <span className="text-[11px] text-[#8aa0b8] tabular-nums shrink-0">{art.publishedAt}</span>
                  </div>
                );
              })}
            </div>
            <div className="space-y-1.5">
              <div className="font-semibold text-slate-200">Hilos recientes del foro</div>
              {(feed?.forumTopics || []).map((t: any, idx: number) => {
                const href = safeHref(t.link);
                return (
                  <div key={idx} className="flex items-center justify-between gap-2 py-1 border-b border-[#152232] last:border-0">
                    {href ? (
                      <a href={href} target="_blank" rel="noopener noreferrer" className="text-sky-300 hover:underline flex items-center gap-1 truncate">
                        <span className="truncate">{t.title}</span>
                        <ExternalLink className="h-3 w-3 shrink-0" />
                      </a>
                    ) : (
                      <span className="text-slate-300 truncate">{t.title}</span>
                    )}
                    <span className="text-[11px] text-[#8aa0b8] tabular-nums shrink-0">{t.publishedAt}</span>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </details>
    </section>
  );
}

// ----------------------------------------------------------------------------
// 3. GRÁFICOS SVG, ESTUDIO FUERA DE MUESTRA, FICHA CUANTITATIVA Y AUDITORÍA
// ----------------------------------------------------------------------------
const CHART_COLORS = ['#38bdf8', '#34d399', '#fbbf24', '#c084fc', '#f87171', '#2dd4bf', '#93c5fd', '#fda4af'];

function buildSyntheticChart(analyzed: any[]) {
  const series = analyzed
    .filter((a) => Array.isArray(a.position.monthlySeries36m) && a.position.monthlySeries36m.length >= 12)
    .map((a, idx) => ({
      id: a.position.id,
      name: a.position.shortName || a.position.name,
      color: CHART_COLORS[idx % CHART_COLORS.length],
      values: a.position.monthlySeries36m as number[],
    }));
  return series;
}

function buildRealSeries(analyzed: any[], realHistories: Record<string, any[]> | null) {
  if (!realHistories) return null;
  const active = analyzed.filter((a) => a.position.currentValueEur > 0 && Array.isArray(realHistories[a.position.isin]));
  if (!active.length) return null;
  const total = active.reduce((s, a) => s + a.position.currentValueEur, 0) || 1;
  const maps = active.map((a) => new Map<string, number>(realHistories[a.position.isin].map((r: any) => [r.date, Number(r.nav ?? r.close)])));
  const commonDates = [...maps[0].keys()].filter((d) => maps.every((m) => m.has(d))).sort();
  if (commonDates.length < 30) return null;
  const first = commonDates[0];
  const values = commonDates.map((d) =>
    active.reduce((sum, a, i) => {
      const start = maps[i].get(first) || 1;
      const cur = maps[i].get(d) || start;
      return sum + (a.position.currentValueEur / total) * (cur / start) * 100;
    }, 0),
  );
  return { dates: commonDates, values };
}

function SvgLineChart({
  seriesList,
  height = 200,
}: {
  seriesList: Array<{ name: string; color: string; values: number[] }>;
  height?: number;
}) {
  const W = 720;
  const H = height;
  const PAD = 28;
  const allVals = seriesList.flatMap((s) => s.values);
  if (!allVals.length) return null;
  const minV = Math.min(...allVals);
  const maxV = Math.max(...allVals);
  const span = Math.max(1, maxV - minV);
  const maxLen = Math.max(...seriesList.map((s) => s.values.length));

  const pt = (val: number, i: number) => {
    const x = PAD + (i / Math.max(1, maxLen - 1)) * (W - PAD * 2);
    const y = H - PAD - ((val - minV) / span) * (H - PAD * 2);
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  };

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full h-auto block" role="img" aria-label="Evolución comparativa en base 100">
      {[0, 0.25, 0.5, 0.75, 1].map((t) => {
        const y = H - PAD - t * (H - PAD * 2);
        const label = (minV + t * span).toFixed(0);
        return (
          <g key={t}>
            <line x1={PAD} y1={y} x2={W - PAD} y2={y} stroke="#1f2f42" strokeWidth="1" strokeDasharray="3 3" />
            <text x={PAD - 6} y={y + 4} textAnchor="end" fill="#8aa0b8" fontSize="10" fontFamily="JetBrains Mono, monospace">
              {label}
            </text>
          </g>
        );
      })}
      {seriesList.map((s) => (
        <polyline
          key={s.name}
          fill="none"
          stroke={s.color}
          strokeWidth={seriesList.length === 1 ? 2.4 : 1.7}
          strokeLinejoin="round"
          strokeLinecap="round"
          points={s.values.map((v, i) => pt(v, i)).join(' ')}
        />
      ))}
    </svg>
  );
}

export function ChartsAndDetailSection({
  snapshot,
  selectedFundId,
}: {
  snapshot: any;
  selectedFundId: string | null;
}) {
  const { analyzed, summary, realHistories, analysis, counterfactuals, counterfactualStudy } = snapshot;
  const selected = analyzed.find((a: any) => a.position.id === selectedFundId) || analyzed[0] || null;
  const realSeries = useMemo(() => buildRealSeries(analyzed, realHistories), [analyzed, realHistories]);
  const syntheticSeries = useMemo(() => buildSyntheticChart(analyzed), [analyzed]);
  const perf = summary?.personalPerformance || {};
  const study = analysis?.strategy_study || {};

  return (
    <section id="sec-analisis" className="space-y-4 scroll-mt-20">
      {/* Fila superior: Ficha cuantitativa seleccionada + Rendimiento personal */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        <div className="gf-panel p-4 lg:col-span-2 space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-2">
            <div>
              <div className="text-[11px] font-mono text-sky-300">FICHA CUANTITATIVA DEL FONDO SELECCIONADO</div>
              <h3 className="text-base font-semibold text-slate-100 mt-0.5">
                {selected ? selected.position.name : 'Selecciona una posición en la tabla'}
              </h3>
              {selected && (
                <div className="text-xs text-[#8aa0b8] mt-0.5">
                  {selected.position.isin} · {selected.position.gestora || 'Gestora n/d'} · {selected.position.region || 'Global'} · {selected.position.broker}
                </div>
              )}
            </div>
            {selected && (
              <div className="text-right tabular-nums">
                <div className="text-[11px] text-[#8aa0b8]">Puntuación combinada</div>
                <div className="text-xl font-semibold text-emerald-300">{selected.scoreAhora}/100</div>
              </div>
            )}
          </div>

          {selected && (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                {[
                  { k: 'CAGR 3A', v: selected.position.cagrPending ? '—' : fmtPct(selected.position.cagr3yPct) },
                  { k: 'Retorno 1A', v: selected.position.return1yPct != null ? fmtPct(selected.position.return1yPct) : '—' },
                  { k: 'Volatilidad', v: selected.position.volatilityPct != null ? fmtPct(selected.position.volatilityPct) : '—' },
                  { k: 'Ratio Sharpe', v: selected.position.sharpe3y != null ? Number(selected.position.sharpe3y).toFixed(2) : '—' },
                  { k: 'Max Drawdown', v: selected.position.maxDrawdownPct != null ? fmtPct(selected.position.maxDrawdownPct) : '—' },
                  { k: 'TER anual', v: selected.position.terPct != null ? fmtPct(selected.position.terPct) : '—' },
                  { k: 'Tracking diff.', v: selected.position.trackingDifferencePct != null ? fmtSignedPct(selected.position.trackingDifferencePct) : '—' },
                  { k: 'Coste 10A est.', v: selected.fees?.fee10yEur != null ? fmtEur(selected.fees.fee10yEur) : '—' },
                ].map((m) => (
                  <div key={m.k} className="gf-well p-2.5">
                    <div className="text-[11px] text-[#8aa0b8]">{m.k}</div>
                    <div className="text-sm font-semibold text-slate-100 tabular-nums mt-0.5">{m.v}</div>
                  </div>
                ))}
              </div>
              <div className="text-xs text-[#8aa0b8] flex flex-wrap gap-x-4 gap-y-1">
                <span>Bogleheads: <strong className="text-slate-200">{selected.original?.actionLabel}</strong> ({selected.original?.score})</span>
                <span>Táctica: <strong className="text-slate-200">{selected.tactica?.actionLabel}</strong> ({selected.tactica?.score})</span>
                <span>Consenso: <strong className="text-sky-300">{selected.comparativa?.consensusLevel}</strong></span>
                {selected.position.valuationReason && <span>Valoración: <strong className="text-slate-200">{selected.position.valuationReason}</strong></span>}
              </div>
            </>
          )}
        </div>

        {/* Rendimiento personal TWR / XIRR */}
        <div className="gf-panel p-4 space-y-3">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <Activity className="h-4 w-4 text-sky-400" />
            Rendimiento personal
          </div>
          <div className="space-y-2 text-xs tabular-nums">
            <div className="gf-well p-2.5 flex justify-between">
              <span className="text-[#8aa0b8]">TWR anualizada</span>
              <span className="font-semibold text-slate-100">
                {perf.twr_annualized_pct != null
                  ? fmtSignedPct(perf.twr_annualized_pct)
                  : perf.twr_period_pct != null
                    ? `${fmtSignedPct(perf.twr_period_pct)} (periodo)`
                    : 'Pendiente'}
              </span>
            </div>
            <div className="gf-well p-2.5 flex justify-between">
              <span className="text-[#8aa0b8]">TIR / XIRR</span>
              <span className="font-semibold text-slate-100">{perf.xirr_pct != null ? fmtSignedPct(perf.xirr_pct) : 'Pendiente'}</span>
            </div>
            <div className="gf-well p-2.5 flex justify-between">
              <span className="text-[#8aa0b8]">Flujos registrados</span>
              <span className="font-semibold text-slate-100">{snapshot.state.operationsLedger?.length ?? 0}</span>
            </div>
          </div>
          <p className="text-[11px] text-[#8aa0b8] leading-relaxed">
            {perf.status_reason || 'Registra aportaciones y traspasos con liquidación real para calcular tu TWR y XIRR con exactitud.'}
          </p>
        </div>
      </div>

      {/* Gráficos */}
      <div className="gf-panel p-4 space-y-4">
        <h3 className="text-sm font-semibold text-slate-100 flex items-center gap-2">
          <TrendingUp className="h-4 w-4 text-emerald-400" />
          Evolución en Base 100
        </h3>

        {realSeries ? (
          <div className="gf-well p-3 space-y-2">
            <div className="flex justify-between text-xs text-[#8aa0b8]">
              <span>Cartera real ponderada ({realSeries.dates[0]} → {realSeries.dates.at(-1)})</span>
              <span className="font-mono text-emerald-300 tabular-nums">{realSeries.values.at(-1)?.toFixed(1)}</span>
            </div>
            <SvgLineChart seriesList={[{ name: 'Cartera real', color: '#34d399', values: realSeries.values }]} />
          </div>
        ) : (
          <div className="text-xs text-[#8aa0b8]">
            Sin serie histórica real común descargada todavía. Pulsa «Actualizar datos» para consultar las cotizaciones de 3 años.
          </div>
        )}

        {syntheticSeries.length > 0 && (
          <details className="gf-details" open={!realSeries}>
            <summary>Comparativa histórica orientativa 36 meses (Base 100)</summary>
            <div className="gf-details-body space-y-3">
              <SvgLineChart seriesList={syntheticSeries} height={220} />
              <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-[11px] text-[#8aa0b8]">
                {syntheticSeries.map((s) => (
                  <span key={s.id} className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-0.5 rounded" style={{ backgroundColor: s.color }} />
                    {s.name}
                  </span>
                ))}
              </div>
            </div>
          </details>
        )}
      </div>

      {/* Estudio comparativo y Contrafactual */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <div className="gf-panel p-4 space-y-2.5">
          <h3 className="text-sm font-semibold text-slate-100">Estudio comparativo fuera de muestra</h3>
          {Array.isArray(study.strategies) && study.strategies.length > 0 ? (
            <div className="gf-table-wrap">
              <table className="gf-table">
                <thead>
                  <tr>
                    <th>Estrategia</th>
                    <th className="text-right">CAGR</th>
                    <th className="text-right">Drawdown</th>
                    <th className="text-right">Sharpe</th>
                  </tr>
                </thead>
                <tbody>
                  {study.strategies.map((st: any) => (
                    <tr key={st.id || st.name}>
                      <td className="text-slate-200">{st.label || st.name}</td>
                      <td className="text-right tabular-nums">{fmtPct(st.cagrPct)}</td>
                      <td className="text-right tabular-nums">{fmtPct(st.maxDrawdownPct)}</td>
                      <td className="text-right tabular-nums">{st.sharpe != null ? Number(st.sharpe).toFixed(2) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-xs text-[#8aa0b8]">
              {study.note || 'Ejecuta «Actualizar datos» para descargar las series históricas comunes y comparar Buy & Hold, Swedroe 5/25 y rotación táctica.'}
            </p>
          )}
        </div>

        <div className="gf-panel p-4 space-y-2.5">
          <h3 className="text-sm font-semibold text-slate-100">Auditoría contrafactual de traspasos</h3>
          {(counterfactuals || []).length === 0 ? (
            <p className="text-xs text-[#8aa0b8]">No hay traspasos registrados para comparar frente a mantener el fondo de origen.</p>
          ) : (
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {(counterfactuals || []).slice(0, 6).map((c: any) => (
                <div key={c.id} className="gf-well p-2.5 text-xs space-y-1">
                  <div className="flex justify-between gap-2">
                    <span className="font-medium text-slate-200 truncate">
                      {c.fromFundName} → {c.toFundName}
                    </span>
                    <span className={`font-semibold tabular-nums shrink-0 ${(c.netAlphaGeneratedEur || 0) >= 0 ? 'text-emerald-300' : 'text-rose-300'}`}>
                      {fmtSignedEur(c.netAlphaGeneratedEur)}
                    </span>
                  </div>
                  <div className="text-[11px] text-[#8aa0b8] tabular-nums">
                    {fmtDate(c.dateExecuted)} · {fmtEur(c.amountTransferredEur)} · {c.verdict}
                  </div>
                </div>
              ))}
            </div>
          )}
          {counterfactualStudy?.summary && (
            <div className="text-[11px] text-[#8aa0b8] pt-1 border-t border-[#1f2f42]">{counterfactualStudy.summary}</div>
          )}
        </div>
      </div>
    </section>
  );
}

// ----------------------------------------------------------------------------
// 4. MODAL: AÑADIR FONDO (PORT DE FUND-ONBOARDING.JS)
// ----------------------------------------------------------------------------
export function AddFundModal({
  open,
  candidates,
  brokers,
  saving,
  onClose,
  onSubmit,
}: {
  open: boolean;
  candidates: any[];
  brokers: string[];
  saving: boolean;
  onClose: () => void;
  onSubmit: (fund: Record<string, any>) => void;
}) {
  const [isin, setIsin] = useState('');
  const [name, setName] = useState('');
  const [broker, setBroker] = useState(brokers[0] || 'MyInvestor');
  const [riskTier, setRiskTier] = useState<RiskTier>('ALTO');
  const [purchaseDate, setPurchaseDate] = useState(madridDate());
  const [currency, setCurrency] = useState('EUR');
  const [invested, setInvested] = useState('');
  const [price, setPrice] = useState('');
  const [units, setUnits] = useState('');
  const [fxEur, setFxEur] = useState('1');
  const [terPct, setTerPct] = useState('');
  const [morningstarId, setMorningstarId] = useState('');
  const [region, setRegion] = useState('');
  const [lookupData, setLookupData] = useState<any>(null);
  const [lookupLoading, setLookupLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (open) setError('');
  }, [open]);

  if (!open) return null;

  const triangulate = (invStr: string, prStr: string, unStr: string, changed: 'inv' | 'pr' | 'un') => {
    const inv = decimal(invStr);
    const pr = decimal(prStr);
    const un = decimal(unStr);
    if (changed === 'inv' || changed === 'pr') {
      if (inv && inv > 0 && pr && pr > 0) setUnits((inv / pr).toFixed(6).replace(/\.?0+$/, ''));
    } else if (changed === 'un') {
      if (un && un > 0 && pr && pr > 0) setInvested((un * pr).toFixed(2));
      else if (un && un > 0 && inv && inv > 0) setPrice((inv / un).toFixed(4));
    }
  };

  const applyCandidate = (candIsin: string) => {
    const c = candidates.find((x) => x.isin === candIsin);
    if (!c) return;
    setIsin(c.isin);
    setName(c.name);
    setRiskTier(c.riskTier || 'ALTO');
    setRegion(c.region || '');
    if (c.terPct != null) setTerPct(String(c.terPct));
    if (c.morningstarId) setMorningstarId(c.morningstarId);
    setError('');
  };

  const handleLookup = async () => {
    const valid = normalizeIsin(isin);
    if (!valid) {
      setError('Introduce un ISIN válido de 12 caracteres antes de consultar.');
      return;
    }
    setLookupLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ isin: valid, currency, date: purchaseDate });
      if (morningstarId.trim()) params.set('morningstarId', morningstarId.trim());
      const res = await fetch(`/api/fund-lookup?${params}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo consultar la ficha.');
      setLookupData(data);
      if (data.name && !name) setName(data.name);
      if (data.region && !region) setRegion(data.region);
      if (data.terPct != null && !terPct) setTerPct(String(data.terPct));
      if (data.historicalNav > 0 && !price) {
        const pStr = String(data.historicalNav);
        setPrice(pStr);
        triangulate(invested, pStr, units, 'pr');
      } else if (data.navCurrent > 0 && !price) {
        const pStr = String(data.navCurrent);
        setPrice(pStr);
        triangulate(invested, pStr, units, 'pr');
      }
    } catch (err: any) {
      setError(err?.message || 'Error consultando la ficha.');
    } finally {
      setLookupLoading(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanIsin = normalizeIsin(isin);
    if (!cleanIsin) {
      setError('Introduce un ISIN válido.');
      return;
    }
    if (!name.trim()) {
      setError('Introduce el nombre del fondo.');
      return;
    }
    const inv = decimal(invested);
    const pr = decimal(price);
    const un = decimal(units);
    const ter = terPct.trim() ? decimal(terPct) : null;
    const fx = currency === 'EUR' ? 1 : decimal(fxEur);

    if (!inv || inv <= 0 || !pr || pr <= 0 || !un || un <= 0) {
      setError('Completa importe invertido, precio de compra y participaciones (> 0).');
      return;
    }
    if (!fx || fx <= 0) {
      setError('Indica un tipo de cambio válido a EUR.');
      return;
    }
    const investedEur = Math.round(inv * fx * 100) / 100;
    const currentNav = lookupData?.navCurrency === currency && lookupData?.navCurrent > 0 ? lookupData.navCurrent : null;
    const currentValueEur =
      currency === 'EUR' && currentNav ? Math.round(un * currentNav * 100) / 100 : investedEur;

    const fundId = `fund-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    onSubmit({
      id: fundId,
      isin: cleanIsin,
      name: name.trim(),
      shortName: name.trim().slice(0, 32),
      broker,
      riskTier,
      region: region || 'Global',
      morningstarId: morningstarId.trim() || undefined,
      investedEur,
      currentValueEur,
      units: Math.round(un * 1e6) / 1e6,
      purchasePrice: pr,
      purchaseCurrency: currency,
      purchaseFxEur: fx,
      purchaseDate,
      terPct: ter,
      feeSource: ter != null ? (lookupData?.feeSource || 'Manual') : null,
      navCurrent: currentNav,
      navCurrency: currentNav ? currency : null,
      navDate: currentNav ? lookupData?.navDate : null,
      quoteSource: currentNav ? lookupData?.quoteSource : null,
      valuationSource: currency === 'EUR' && currentNav ? 'auto' : 'manual',
      valuationPending: false,
      cagr3yPct: lookupData?.cagr3yPct ?? 0,
      cagrPending: lookupData?.cagr3yPct == null,
      marketMetricsPending: true,
      income: lookupData?.income || 'Accumulation',
      lots: [
        {
          lotId: `lot_${Date.now()}_1`,
          date: purchaseDate,
          fiscalDate: purchaseDate,
          entryDate: purchaseDate,
          units: Math.round(un * 1e6) / 1e6,
          buyNav: investedEur / un,
          costEur: investedEur,
          investedEur,
          broker,
          incompleteHistory: false,
        },
      ],
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Añadir fondo">
      <div className="gf-panel w-full max-w-2xl max-h-[90vh] overflow-y-auto p-5 space-y-4">
        <div className="flex items-center justify-between gap-2 border-b border-[#1f2f42] pb-3">
          <h2 className="text-base font-semibold text-slate-100">Añadir fondo o ETF a la cartera</h2>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="p-1 rounded text-[#8aa0b8] hover:text-white cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>

        <label className="flex flex-col gap-1 text-xs text-[#8aa0b8]">
          Selección rápida del catálogo
          <select className="gf-input" defaultValue="" onChange={(e) => applyCandidate(e.target.value)}>
            <option value="">— Elegir un fondo del catálogo —</option>
            {candidates.map((c) => (
              <option key={c.isin} value={c.isin}>
                {c.shortName} ({c.isin})
              </option>
            ))}
          </select>
        </label>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="flex flex-col gap-1 text-xs text-[#8aa0b8] sm:col-span-2">
              ISIN (12 caracteres)
              <div className="flex gap-2">
                <input
                  type="text"
                  className="gf-input flex-1 font-mono uppercase"
                  placeholder="IE00BYX5NX33"
                  value={isin}
                  onChange={(e) => setIsin(e.target.value.toUpperCase())}
                />
                <button type="button" disabled={lookupLoading} onClick={handleLookup} className="gf-btn gf-btn-secondary text-xs">
                  <Search className="h-3.5 w-3.5" />
                  {lookupLoading ? 'Buscando…' : 'Buscar ficha'}
                </button>
              </div>
            </label>
            <label className="flex flex-col gap-1 text-xs text-[#8aa0b8]">
              ID Morningstar (opcional)
              <input
                type="text"
                className="gf-input font-mono uppercase"
                placeholder="F00001019E"
                value={morningstarId}
                onChange={(e) => setMorningstarId(e.target.value.toUpperCase())}
              />
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="flex flex-col gap-1 text-xs text-[#8aa0b8] sm:col-span-2">
              Nombre completo
              <input type="text" className="gf-input" value={name} onChange={(e) => setName(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1 text-xs text-[#8aa0b8]">
              Bloque de riesgo
              <select className="gf-input" value={riskTier} onChange={(e) => setRiskTier(e.target.value as RiskTier)}>
                <option value="ALTO">ALTO (RV agresiva)</option>
                <option value="MEDIO">MEDIO (Core equilibrado)</option>
                <option value="BAJO">BAJO (RF / Monetario)</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <label className="flex flex-col gap-1 text-xs text-[#8aa0b8]">
              Bróker
              <select className="gf-input" value={broker} onChange={(e) => setBroker(e.target.value)}>
                {brokers.map((b) => (
                  <option key={b} value={b}>{b}</option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-xs text-[#8aa0b8]">
              Fecha de compra
              <input type="date" className="gf-input" value={purchaseDate} max={madridDate()} onChange={(e) => setPurchaseDate(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1 text-xs text-[#8aa0b8]">
              Divisa de compra
              <select className="gf-input" value={currency} onChange={(e) => setCurrency(e.target.value)}>
                <option value="EUR">EUR</option>
                <option value="USD">USD</option>
                <option value="GBP">GBP</option>
                <option value="CHF">CHF</option>
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3">
            <label className="flex flex-col gap-1 text-xs text-[#8aa0b8]">
              Importe ({currency})
              <input
                type="text"
                inputMode="decimal"
                className="gf-input font-mono"
                placeholder="1000"
                value={invested}
                onChange={(e) => {
                  setInvested(e.target.value);
                  triangulate(e.target.value, price, units, 'inv');
                }}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-[#8aa0b8]">
              VL / Precio compra
              <input
                type="text"
                inputMode="decimal"
                className="gf-input font-mono"
                placeholder="12.34"
                value={price}
                onChange={(e) => {
                  setPrice(e.target.value);
                  triangulate(invested, e.target.value, units, 'pr');
                }}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-[#8aa0b8]">
              Participaciones
              <input
                type="text"
                inputMode="decimal"
                className="gf-input font-mono"
                placeholder="Auto"
                value={units}
                onChange={(e) => {
                  setUnits(e.target.value);
                  triangulate(invested, price, e.target.value, 'un');
                }}
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-[#8aa0b8]">
              TER % (opcional)
              <input type="text" inputMode="decimal" className="gf-input font-mono" placeholder="0.12" value={terPct} onChange={(e) => setTerPct(e.target.value)} />
            </label>
          </div>

          {currency !== 'EUR' && (
            <label className="flex flex-col gap-1 text-xs text-[#8aa0b8] max-w-xs">
              Tipo de cambio a EUR (1 {currency} = ? EUR)
              <input type="text" inputMode="decimal" className="gf-input font-mono" value={fxEur} onChange={(e) => setFxEur(e.target.value)} />
            </label>
          )}

          {lookupData && (
            <div className="gf-well p-2.5 text-[11.5px] text-emerald-300 flex flex-wrap gap-x-3 gap-y-1">
              <span>Ficha consultada: {lookupData.quoteSource || 'OK'}</span>
              {lookupData.navCurrent > 0 && <span>VL actual: {lookupData.navCurrent} {lookupData.navCurrency} ({lookupData.navDate})</span>}
              {lookupData.terPct != null && <span>TER: {lookupData.terPct} %</span>}
            </div>
          )}

          {error && (
            <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded-md px-3 py-2 flex items-center gap-2">
              <AlertCircle className="h-3.5 w-3.5 shrink-0" />
              {error}
            </div>
          )}

          <div className="flex justify-end gap-2 pt-2 border-t border-[#1f2f42]">
            <button type="button" onClick={onClose} className="gf-btn gf-btn-secondary">
              Cancelar
            </button>
            <button type="submit" disabled={saving} className="gf-btn gf-btn-primary">
              Añadir posición
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ----------------------------------------------------------------------------
// 5. MODAL: CONFIRMAR LIQUIDACIÓN REAL
// ----------------------------------------------------------------------------
export function SettlementModal({
  context,
  saving,
  onClose,
  onConfirm,
}: {
  context: { proposal?: any; replaceOpId?: string } | null;
  saving: boolean;
  onClose: () => void;
  onConfirm: (payload: any) => void;
}) {
  const proposal = context?.proposal;
  const today = madridDate();
  const [fromDate, setFromDate] = useState(today);
  const [toDate, setToDate] = useState(today);
  const [fromAmt, setFromAmt] = useState(String(proposal?.amountEur ?? ''));
  const [toAmt, setToAmt] = useState(String(proposal?.amountEur ?? ''));
  const [fromUnits, setFromUnits] = useState('');
  const [toUnits, setToUnits] = useState('');
  const [fromNav, setFromNav] = useState('');
  const [toNav, setToNav] = useState('');
  const [feesEur, setFeesEur] = useState('0');
  const [error, setError] = useState('');

  useEffect(() => {
    if (proposal) {
      setFromAmt(String(proposal.amountEur ?? ''));
      setToAmt(String(proposal.amountEur ?? ''));
      setFromDate(today);
      setToDate(today);
      setError('');
    }
  }, [proposal, today]);

  if (!context || !proposal) return null;

  const isCash = proposal.fromIsin === 'CASH-EUR';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const fA = decimal(fromAmt);
    const tA = decimal(toAmt);
    const fees = decimal(feesEur) ?? 0;
    if (!fA || fA <= 0 || !tA || tA <= 0 || fees < 0) {
      setError('Revisa los importes y gastos.');
      return;
    }
    const settlement: any = {
      fromEffectiveDate: fromDate,
      toEffectiveDate: toDate,
      fromAmountEur: fA,
      toAmountEur: tA,
      feesEur: fees,
    };
    const fu = decimal(fromUnits);
    const tu = decimal(toUnits);
    const fn = decimal(fromNav);
    const tn = decimal(toNav);
    if (fu && fu > 0) settlement.fromUnits = fu;
    if (tu && tu > 0) settlement.toUnits = tu;
    if (fn && fn > 0) settlement.fromNav = fn;
    if (tn && tn > 0) settlement.toNav = tn;

    onConfirm({
      proposal,
      replaceOpId: context.replaceOpId || null,
      settlement,
    });
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Confirmar liquidación real">
      <div className="gf-panel w-full max-w-lg p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-[#1f2f42] pb-3">
          <div>
            <h2 className="text-base font-semibold text-slate-100">Confirmar liquidación real</h2>
            <p className="text-xs text-[#8aa0b8] mt-0.5">
              {proposal.fromFundName} → {proposal.toFundName}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="p-1 rounded text-[#8aa0b8] hover:text-white cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <label className="flex flex-col gap-1 text-xs text-[#8aa0b8]">
              Fecha efectiva origen
              <input type="date" className="gf-input" max={today} value={fromDate} onChange={(e) => setFromDate(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1 text-xs text-[#8aa0b8]">
              Fecha efectiva destino
              <input type="date" className="gf-input" max={today} value={toDate} onChange={(e) => setToDate(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1 text-xs text-[#8aa0b8]">
              Importe salida (€)
              <input type="text" inputMode="decimal" className="gf-input font-mono" value={fromAmt} onChange={(e) => setFromAmt(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1 text-xs text-[#8aa0b8]">
              Importe entrada (€)
              <input type="text" inputMode="decimal" className="gf-input font-mono" value={toAmt} onChange={(e) => setToAmt(e.target.value)} />
            </label>
            {!isCash && (
              <>
                <label className="flex flex-col gap-1 text-xs text-[#8aa0b8]">
                  Participaciones reembolsadas
                  <input type="text" inputMode="decimal" className="gf-input font-mono" placeholder="Opcional" value={fromUnits} onChange={(e) => setFromUnits(e.target.value)} />
                </label>
                <label className="flex flex-col gap-1 text-xs text-[#8aa0b8]">
                  VL origen
                  <input type="text" inputMode="decimal" className="gf-input font-mono" placeholder="Opcional" value={fromNav} onChange={(e) => setFromNav(e.target.value)} />
                </label>
              </>
            )}
            <label className="flex flex-col gap-1 text-xs text-[#8aa0b8]">
              Participaciones suscritas
              <input type="text" inputMode="decimal" className="gf-input font-mono" placeholder="Opcional" value={toUnits} onChange={(e) => setToUnits(e.target.value)} />
            </label>
            <label className="flex flex-col gap-1 text-xs text-[#8aa0b8]">
              VL destino
              <input type="text" inputMode="decimal" className="gf-input font-mono" placeholder="Opcional" value={toNav} onChange={(e) => setToNav(e.target.value)} />
            </label>
          </div>
          <label className="flex flex-col gap-1 text-xs text-[#8aa0b8] max-w-[180px]">
            Gastos / comisiones (€)
            <input type="text" inputMode="decimal" className="gf-input font-mono" value={feesEur} onChange={(e) => setFeesEur(e.target.value)} />
          </label>

          {error && <div className="text-xs text-rose-300 bg-rose-500/10 border border-rose-500/30 rounded px-3 py-2">{error}</div>}

          <div className="flex justify-end gap-2 pt-2 border-t border-[#1f2f42]">
            <button type="button" onClick={onClose} className="gf-btn gf-btn-secondary">Cancelar</button>
            <button type="submit" disabled={saving} className="gf-btn gf-btn-emerald">Guardar liquidación real</button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ----------------------------------------------------------------------------
// 6. MODAL: AYUDA
// ----------------------------------------------------------------------------
export function HelpModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label="Guía rápida">
      <div className="gf-panel w-full max-w-xl max-h-[85vh] overflow-y-auto p-5 space-y-4">
        <div className="flex items-center justify-between border-b border-[#1f2f42] pb-3">
          <h2 className="text-base font-semibold text-slate-100 flex items-center gap-2">
            <HelpCircle className="h-4 w-4 text-sky-400" />
            Guía rápida del Gestor de Fondos v4.7
          </h2>
          <button type="button" onClick={onClose} aria-label="Cerrar" className="p-1 rounded text-[#8aa0b8] hover:text-white cursor-pointer">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-3 text-xs text-slate-300 leading-relaxed">
          <div className="gf-well p-3">
            <div className="font-semibold text-sky-300 mb-1">Modo 1 vs Modo 2</div>
            Modo 1 rebalancea únicamente con traspasos entre tus fondos actuales. Modo 2 incorpora primero el efectivo disponible (repartido en los meses DCA que indiques) para reducir desviaciones sin mover dinero ya invertido.
          </div>
          <div className="gf-well p-3">
            <div className="font-semibold text-emerald-300 mb-1">Bandas Swedroe 5/25</div>
            Solo sugiere un traspaso si un fondo se desvía más de ±5 puntos porcentuales o más de un 25 % relativo de su peso objetivo (lo que sea menor).
          </div>
          <div className="gf-well p-3">
            <div className="font-semibold text-amber-300 mb-1">Lotes FIFO y liquidación real</div>
            Los traspasos arrastran el coste fiscal de las participaciones más antiguas (FIFO). Puedes registrar una estimación local y sustituirla después por la liquidación real de tu bróker (fechas, VL y participaciones exactas).
          </div>
          <div className="gf-well p-3">
            <div className="font-semibold text-purple-300 mb-1">Verificación MyInvestor y Radar Núcleo–Satélite</div>
            La confirmación manual de disponibilidad/traspasabilidad en MyInvestor caduca a los 7 días. El radar Núcleo–Satélite prioriza fondos UCITS traspasables sobre ETFs y aplica vetos de saturación y salud de dividendos.
          </div>
          <div className="gf-well p-3">
            <div className="font-semibold text-slate-200 mb-1 flex items-center gap-1.5">
              <Sparkles className="h-3.5 w-3.5 text-sky-300" />
              Notificaciones por Telegram
            </div>
            Para activar envíos reales desde el servidor, define <code className="font-mono text-sky-300">GF_TELEGRAM_BOT_TOKEN</code> y <code className="font-mono text-sky-300">GF_TELEGRAM_CHAT_ID</code> en las variables de entorno. Ningún token se guarda ni expone en el navegador.
          </div>
        </div>

        <div className="flex justify-end pt-2 border-t border-[#1f2f42]">
          <button type="button" onClick={onClose} className="gf-btn gf-btn-primary">Entendido</button>
        </div>
      </div>
    </div>
  );
}
