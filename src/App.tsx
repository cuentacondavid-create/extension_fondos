// ============================================================================
// SRC/APP.TSX · APLICACIÓN PRINCIPAL GESTOR DE FONDOS INDEXADOS v4.7.0
// ============================================================================
import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  HelpCircle,
  Plus,
  RefreshCw,
  Send,
  TrendingUp,
} from 'lucide-react';
import {
  KpiStrip,
  ModeSection,
  PortfolioTable,
  RebalancingSection,
  SlidersSection,
} from './components/PortfolioViews.tsx';
import {
  AddFundModal,
  BogleheadsSection,
  ChartsAndDetailSection,
  HelpModal,
  SatelliteSection,
  SettlementModal,
} from './components/RadarAndAnalytics.tsx';

type ToastTone = 'info' | 'success' | 'error';

export default function App() {
  const [snapshot, setSnapshot] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [saving, setSaving] = useState(false);
  const [syncingAll, setSyncingAll] = useState(false);
  const [syncingSat, setSyncingSat] = useState(false);
  const [selectedFundId, setSelectedFundId] = useState<string | null>(null);
  const [bogleheadsFeed, setBogleheadsFeed] = useState<any>(null);
  const [loadingFeed, setLoadingFeed] = useState(false);

  const [addOpen, setAddOpen] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [settlementCtx, setSettlementCtx] = useState<{ proposal?: any; replaceOpId?: string } | null>(null);
  const [toast, setToast] = useState<{ text: string; tone: ToastTone } | null>(null);

  const showToast = useCallback((text: string, tone: ToastTone = 'info') => {
    setToast({ text, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const id = window.setTimeout(() => setToast(null), 5000);
    return () => window.clearTimeout(id);
  }, [toast]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setAddOpen(false);
        setHelpOpen(false);
        setSettlementCtx(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const fetchState = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const res = await fetch('/api/state');
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'No se pudo cargar la cartera.');
      setSnapshot(data);
      setSelectedFundId((prev) => prev || data.analyzed?.[0]?.position?.id || null);
    } catch (err: any) {
      setLoadError(err?.message || 'Error conectando con el servidor.');
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchBogleheads = useCallback(async (force = false) => {
    setLoadingFeed(true);
    try {
      const res = await fetch(`/api/bogleheads${force ? '?force=1' : ''}`);
      if (res.ok) setBogleheadsFeed(await res.json());
    } finally {
      setLoadingFeed(false);
    }
  }, []);

  useEffect(() => {
    fetchState();
    fetchBogleheads(false);
  }, [fetchState, fetchBogleheads]);

  const mutate = useCallback(
    async (url: string, method: 'POST' | 'PATCH', body: Record<string, any>, successMsg?: string) => {
      setSaving(true);
      try {
        const res = await fetch(url, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...body, expectedRevision: snapshot?.state?.revision }),
        });
        const data = await res.json();
        if (res.status === 409) {
          showToast(data.error || 'La cartera cambió; actualizando datos…', 'error');
          await fetchState();
          return null;
        }
        if (!res.ok) throw new Error(data.error || 'No se pudo completar la operación.');
        setSnapshot(data);
        if (successMsg) showToast(successMsg, 'success');
        return data;
      } catch (err: any) {
        showToast(err?.message || 'Error al guardar.', 'error');
        return null;
      } finally {
        setSaving(false);
      }
    },
    [snapshot?.state?.revision, fetchState, showToast],
  );

  const handleSaveState = (patch: Record<string, any>) => {
    const body: Record<string, any> = {};
    if (patch.funds) body.funds = patch.funds;
    if (patch.sliders) body.sliders = patch.sliders;
    if (patch.modeConfig) body.modeConfig = patch.modeConfig;
    if (patch.telegramConfig) body.telegramConfig = patch.telegramConfig;
    mutate('/api/state', 'POST', body, 'Configuración guardada.');
  };

  const handlePatchFund = (id: string, field: string, value: any) => {
    mutate('/api/funds', 'PATCH', { id, field, value }, 'Posición actualizada.');
  };

  const handleDeleteFund = (id: string) => {
    if (!snapshot) return;
    const nextFunds = snapshot.state.funds.filter((f: any) => f.id !== id);
    mutate('/api/state', 'POST', { funds: nextFunds }, 'Fondo eliminado de la cartera.');
    if (selectedFundId === id) setSelectedFundId(nextFunds[0]?.id || null);
  };

  const handleAddFund = async (fund: Record<string, any>) => {
    const res = await mutate('/api/funds', 'POST', fund, 'Fondo añadido a la cartera.');
    if (res) {
      setAddOpen(false);
      setSelectedFundId(fund.id);
    }
  };

  const handleApplyEstimate = (proposal: any) => {
    mutate(
      '/api/apply-proposal',
      'POST',
      { proposal, mode: 'ESTIMATE', clientRequestId: `est_${Date.now()}_${Math.random().toString(36).slice(2, 7)}` },
      'Estimación registrada en el historial.',
    );
  };

  const handleConfirmSettlement = async (payload: any) => {
    const res = await mutate(
      '/api/confirm-settlement',
      'POST',
      { ...payload, mode: 'CONFIRMED_SETTLEMENT', clientRequestId: `set_${Date.now()}_${Math.random().toString(36).slice(2, 7)}` },
      'Liquidación real confirmada.',
    );
    if (res) setSettlementCtx(null);
  };

  const handleUndoOp = (opId: string) => {
    mutate('/api/undo-operation', 'POST', { opId }, 'Operación deshecha.');
  };

  const handleSyncAll = async () => {
    setSyncingAll(true);
    try {
      const res = await fetch('/api/sync-yahoo', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error al actualizar datos.');
      setSnapshot(data);
      const warnCount = Array.isArray(data.errors) ? data.errors.length : 0;
      showToast(
        warnCount
          ? `Actualizados ${data.syncedCount ?? 0} fondos (${warnCount} avisos de proveedor).`
          : `Datos actualizados (${data.syncedCount ?? 0} fondos sincronizados).`,
        warnCount ? 'info' : 'success',
      );
    } catch (err: any) {
      showToast(err?.message || 'Error sincronizando proveedores.', 'error');
    } finally {
      setSyncingAll(false);
    }
  };

  const handleSyncSatellite = async () => {
    setSyncingSat(true);
    try {
      const res = await fetch('/api/sync-satellite', { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error sincronizando radar.');
      setSnapshot(data);
      showToast(`Radar sincronizado (${data.satelliteSync?.syncedCount ?? 0} instrumentos).`, 'success');
    } catch (err: any) {
      showToast(err?.message || 'Error sincronizando radar satélite.', 'error');
    } finally {
      setSyncingSat(false);
    }
  };

  const handleImportCatalog = async (json: unknown) => {
    setSaving(true);
    try {
      const res = await fetch('/api/catalog', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(json),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Catálogo inválido.');
      setSnapshot(data);
      showToast('Catálogo público v3 importado correctamente.', 'success');
    } catch (err: any) {
      showToast(err?.message || 'Error importando catálogo.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleImportSatelliteJson = async (json: unknown) => {
    setSaving(true);
    try {
      const res = await fetch('/api/satellite-data', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(json),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Datos satélite inválidos.');
      setSnapshot(data);
      showToast(`Importados ${data.importedCount ?? 0} instrumentos en el radar.`, 'success');
    } catch (err: any) {
      showToast(err?.message || 'Error importando JSON satélite.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSendTelegram = async (proposal?: any) => {
    setSaving(true);
    try {
      const res = await fetch('/api/telegram/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(proposal ? { proposal } : {}),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Error enviando a Telegram.');
      showToast(data.detail || (data.ok ? 'Informe enviado a Telegram.' : 'No se pudo enviar.'), data.ok ? 'success' : 'error');
      await fetchState();
    } catch (err: any) {
      showToast(err?.message || 'Error de Telegram.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const jumpTo = (id: string) => {
    const el = document.getElementById(id);
    if (el) {
      if (el instanceof HTMLDetailsElement) el.open = true;
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const todayBanner = (() => {
    if (!snapshot) return null;
    const planLabel = snapshot.summary?.planStateLabel || 'Dentro de banda';
    const satAlerts = snapshot.summary?.satelliteAlerts || {};
    const hasSatExit = (satAlerts.sellCount || 0) > 0 || (satAlerts.dividendCount || 0) > 0;
    const count = snapshot.proposals?.length || 0;

    if (count > 0) {
      return {
        tone: 'border-sky-500/40 bg-sky-500/10 text-sky-100',
        title: `Hoy: ${count} ${count === 1 ? 'propuesta lista' : 'propuestas listas'} para revisar`,
        desc: 'Comprueba los traspasos o aportaciones sugeridas antes de registrarlos.',
        cta: 'Ir al plan',
        target: 'sec-reequilibrio',
      };
    }
    if (planLabel === 'Faltan datos' || planLabel === 'Hay efectivo pendiente') {
      return {
        tone: 'border-amber-500/40 bg-amber-500/10 text-amber-100',
        title: `Hoy: ${planLabel}`,
        desc: 'Revisa las valoraciones pendientes, la verificación de MyInvestor o el reparto del efectivo.',
        cta: 'Revisar avisos',
        target: 'sec-reequilibrio',
      };
    }
    if (hasSatExit) {
      return {
        tone: 'border-rose-500/40 bg-rose-500/10 text-rose-100',
        title: 'Hoy: Alerta activa en el radar satélite',
        desc: `Detectadas ${satAlerts.sellCount || 0} señales de salida y ${satAlerts.dividendCount || 0} alertas de dividendo.`,
        cta: 'Ver radar',
        target: 'sec-satelite',
      };
    }
    return {
      tone: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-100',
      title: 'Hoy: Sin cambios necesarios',
      desc: 'Tu cartera se encuentra dentro de las bandas de tolerancia definidas.',
      cta: 'Ver cartera',
      target: 'sec-cartera',
    };
  })();

  return (
    <div className="min-h-screen flex flex-col bg-[#080d14] text-slate-100">
      {/* 3-zone sticky top navigation */}
      <header className="sticky top-0 z-40 h-14 bg-[#0b121c]/95 backdrop-blur border-b border-[#1f2f42]">
        <div className="max-w-[1380px] mx-auto h-full px-4 flex items-center justify-between gap-4">
          <a href="#sec-resumen" className="flex items-center gap-2.5 min-w-0 shrink-0">
            <div className="h-8 w-8 rounded-lg bg-sky-500/15 border border-sky-400/30 flex items-center justify-center">
              <TrendingUp className="h-4 w-4 text-sky-400" />
            </div>
            <div className="flex items-baseline gap-1.5 whitespace-nowrap">
              <span className="font-semibold text-sm text-slate-100 tracking-tight">Gestor de Fondos</span>
              <span className="text-[11px] font-mono text-[#8aa0b8]">v4.7</span>
            </div>
          </a>

          <nav className="hidden md:flex items-center gap-1" aria-label="Navegación principal">
            {[
              ['Resumen', 'sec-resumen'],
              ['Cartera', 'sec-cartera'],
              ['Reequilibrio', 'sec-reequilibrio'],
              ['Satélite', 'sec-satelite'],
              ['Análisis', 'sec-analisis'],
            ].map(([label, id]) => (
              <button
                key={id}
                type="button"
                onClick={() => jumpTo(id)}
                className="px-3 py-1.5 rounded-md text-xs font-medium text-[#cbd5e1] hover:text-white hover:bg-white/5 whitespace-nowrap shrink-0 cursor-pointer"
              >
                {label}
              </button>
            ))}
          </nav>

          <button type="button" onClick={() => setAddOpen(true)} className="gf-btn gf-btn-primary text-xs">
            <Plus className="h-3.5 w-3.5" />
            Añadir fondo
          </button>
        </div>
      </header>

      {/* Main workspace */}
      <main id="sec-resumen" className="flex-1 w-full max-w-[1380px] mx-auto px-4 py-4 space-y-4 scroll-mt-20">
        {/* Compact toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <button type="button" disabled={syncingAll || loading} onClick={handleSyncAll} className="gf-btn gf-btn-secondary text-xs">
              <RefreshCw className={`h-3.5 w-3.5 ${syncingAll ? 'animate-spin' : ''}`} />
              {syncingAll ? 'Actualizando…' : 'Actualizar datos'}
            </button>
            <button type="button" disabled={!snapshot} onClick={() => jumpTo('sec-telegram')} className="gf-btn gf-btn-secondary text-xs">
              <Eye className="h-3.5 w-3.5" />
              Vista Telegram
            </button>
            <button type="button" disabled={!snapshot || saving} onClick={() => handleSendTelegram()} className="gf-btn gf-btn-secondary text-xs">
              <Send className="h-3.5 w-3.5" />
              Enviar Telegram
            </button>
            <button type="button" onClick={() => setHelpOpen(true)} className="gf-btn gf-btn-secondary text-xs">
              <HelpCircle className="h-3.5 w-3.5" />
              Ayuda
            </button>
          </div>
          {snapshot && (
            <span className="text-[11px] font-mono text-[#8aa0b8] tabular-nums">
              Telegram: {snapshot.telegramStatus?.label || 'Sin configurar'} · Rev. {snapshot.state?.revision ?? 0}
            </span>
          )}
        </div>

        {/* Toast feedback */}
        {toast && (
          <div
            role="status"
            className={`fixed bottom-4 right-4 z-50 max-w-sm rounded-lg border px-3.5 py-2.5 text-xs font-medium shadow-lg flex items-center gap-2 ${
              toast.tone === 'success'
                ? 'bg-[#0c201a] border-emerald-500/40 text-emerald-200'
                : toast.tone === 'error'
                  ? 'bg-[#261217] border-rose-500/40 text-rose-200'
                  : 'bg-[#0f1d2e] border-sky-500/40 text-sky-200'
            }`}
          >
            {toast.tone === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
            ) : (
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-300" />
            )}
            <span>{toast.text}</span>
          </div>
        )}

        {loading ? (
          <div className="space-y-3" aria-busy="true">
            <div className="h-16 rounded-xl bg-[#0f1723] border border-[#1f2f42] animate-pulse" />
            <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
              {Array.from({ length: 6 }).map((_, i) => (
                <div key={i} className="h-20 rounded-xl bg-[#0f1723] border border-[#1f2f42] animate-pulse" />
              ))}
            </div>
            <div className="h-72 rounded-xl bg-[#0f1723] border border-[#1f2f42] animate-pulse" />
          </div>
        ) : loadError || !snapshot ? (
          <div className="gf-panel p-6 text-center space-y-3">
            <p className="text-sm text-rose-300">{loadError || 'No se pudo cargar el estado de la cartera.'}</p>
            <button type="button" onClick={fetchState} className="gf-btn gf-btn-primary">
              Reintentar
            </button>
          </div>
        ) : (
          <>
            {/* Qué hacer hoy */}
            {todayBanner && (
              <section className={`rounded-xl border px-4 py-3 flex flex-wrap items-center justify-between gap-3 ${todayBanner.tone}`}>
                <div>
                  <div className="text-sm font-semibold">{todayBanner.title}</div>
                  <div className="text-xs opacity-90 mt-0.5">{todayBanner.desc}</div>
                </div>
                <button type="button" onClick={() => jumpTo(todayBanner.target)} className="gf-btn gf-btn-secondary text-xs">
                  {todayBanner.cta}
                </button>
              </section>
            )}

            <KpiStrip summary={snapshot.summary} modeConfig={snapshot.state.modeConfig} analyzed={snapshot.analyzed} />

            <ModeSection
              modeConfig={snapshot.state.modeConfig}
              saving={saving}
              onSaveMode={(patch) => handleSaveState({ modeConfig: { ...snapshot.state.modeConfig, ...patch } })}
            />

            <SlidersSection
              sliders={snapshot.state.sliders}
              summary={snapshot.summary}
              hasManualWeights={Boolean(snapshot.state.modeConfig?.targetWeights)}
              saving={saving}
              onSaveSliders={(sliders) => handleSaveState({ sliders })}
            />

            <PortfolioTable
              analyzed={snapshot.analyzed}
              selectedFundId={selectedFundId}
              saving={saving}
              onSelectFund={setSelectedFundId}
              onPatchFund={handlePatchFund}
              onDeleteFund={handleDeleteFund}
            />

            <RebalancingSection
              snapshot={snapshot}
              saving={saving}
              onSaveState={handleSaveState}
              onApplyEstimate={handleApplyEstimate}
              onOpenSettlement={setSettlementCtx}
              onUndoOp={handleUndoOp}
              onSendTelegram={handleSendTelegram}
              onImportCatalog={handleImportCatalog}
              onNotify={showToast}
            />

            <SatelliteSection
              satellite={snapshot.analysis?.satellite}
              satelliteConfig={snapshot.state.modeConfig.satelliteConfig}
              saving={saving}
              syncingSat={syncingSat}
              onSaveConfig={(satPatch) =>
                handleSaveState({
                  modeConfig: {
                    ...snapshot.state.modeConfig,
                    satelliteConfig: { ...snapshot.state.modeConfig.satelliteConfig, ...satPatch },
                  },
                })
              }
              onSyncSatellite={handleSyncSatellite}
              onImportSatelliteJson={handleImportSatelliteJson}
              onNotify={showToast}
            />

            <BogleheadsSection
              bogleheadsAudit={snapshot.bogleheadsAudit}
              feed={bogleheadsFeed}
              loadingFeed={loadingFeed}
              onRefreshFeed={() => fetchBogleheads(true)}
            />

            <ChartsAndDetailSection snapshot={snapshot} selectedFundId={selectedFundId} />
          </>
        )}
      </main>

      <footer className="border-t border-[#1f2f42] py-4 px-4 text-center text-[11px] text-[#8aa0b8]">
        Gestor Cuantitativo de Fondos Indexados v4.7.0 · Cálculos locales en navegador y servidor · Datos informativos, no constituyen asesoramiento financiero.
      </footer>

      <AddFundModal
        open={addOpen}
        candidates={snapshot?.candidates || []}
        brokers={snapshot?.brokers || ['MyInvestor', 'XTB', 'DEGIRO', 'Interactive Brokers']}
        saving={saving}
        onClose={() => setAddOpen(false)}
        onSubmit={handleAddFund}
      />

      <SettlementModal
        context={settlementCtx}
        saving={saving}
        onClose={() => setSettlementCtx(null)}
        onConfirm={handleConfirmSettlement}
      />

      <HelpModal open={helpOpen} onClose={() => setHelpOpen(false)} />
    </div>
  );
}
