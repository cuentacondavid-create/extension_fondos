// ============================================================================
// SRC/COMPONENTS/PORTFOLIOVIEWS.TSX · MODO, KPIS, SLIDERS, CARTERA Y PLAN
// ============================================================================
import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowRightLeft,
  CheckCircle2,
  Clock,
  FileUp,
  Info,
  RotateCcw,
  Send,
  ShieldCheck,
  Trash2,
  Undo2,
  Wallet,
} from 'lucide-react';
import {
  calculateSpanishIrpfTax,
  computeTierWeightsFromSliders,
  decimal,
  getBrokerMeta,
  isEtfProduct,
  type FundRecord,
  type PortfolioMode,
  type RebalanceBandMode,
  type RiskTier,
} from '../engine/core.ts';

export const fmtEur = (n: unknown): string => {
  const num = Number(n);
  if (!Number.isFinite(num)) return '—';
  return num.toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2, useGrouping: true }) + ' €';
};

export const fmtSignedEur = (n: unknown): string => {
  const num = Number(n);
  if (!Number.isFinite(num)) return '—';
  return (num > 0 ? '+' : '') + fmtEur(num);
};

export const fmtPct = (n: unknown, digits = 2): string => {
  const num = Number(n);
  if (!Number.isFinite(num)) return '—';
  return num.toLocaleString('es-ES', { minimumFractionDigits: digits, maximumFractionDigits: digits }) + ' %';
};

export const fmtSignedPct = (n: unknown, digits = 2): string => {
  const num = Number(n);
  if (!Number.isFinite(num)) return '—';
  return (num > 0 ? '+' : '') + fmtPct(num, digits);
};

export const fmtDateTime = (ts: unknown): string => {
  if (!ts) return '—';
  const d = new Date(ts as string | number);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString('es-ES', {
    timeZone: 'Europe/Madrid',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
};

export const fmtDate = (iso: unknown): string => {
  if (!iso || typeof iso !== 'string') return '—';
  const parts = iso.split('-');
  if (parts.length !== 3) return iso;
  return `${parts[2]}/${parts[1]}/${parts[0]}`;
};

const TIER_DOT: Record<RiskTier, string> = {
  ALTO: 'text-rose-300',
  MEDIO: 'text-amber-300',
  BAJO: 'text-emerald-300',
};

// ----------------------------------------------------------------------------
// 1. MODO DE REEQUILIBRIO Y PARÁMETROS
// ----------------------------------------------------------------------------
export function ModeSection({
  modeConfig,
  saving,
  onSaveMode,
}: {
  modeConfig: any;
  saving: boolean;
  onSaveMode: (patch: Record<string, any>) => void;
}) {
  const [liquidText, setLiquidText] = useState(String(modeConfig.liquidCapitalEur ?? 0));
  const [dcaText, setDcaText] = useState(String(modeConfig.dcaMonths ?? 1));
  const [altoCount, setAltoCount] = useState(String(modeConfig.targetAltoCount ?? 8));
  const [medioCount, setMedioCount] = useState(String(modeConfig.targetMedioCount ?? 2));
  const [confWeeks, setConfWeeks] = useState(String(modeConfig.confirmationWeeks ?? 2));
  const [cooldownDays, setCooldownDays] = useState(String(modeConfig.cooldownDays ?? 30));

  useEffect(() => {
    setLiquidText(String(modeConfig.liquidCapitalEur ?? 0));
    setDcaText(String(modeConfig.dcaMonths ?? 1));
    setAltoCount(String(modeConfig.targetAltoCount ?? 8));
    setMedioCount(String(modeConfig.targetMedioCount ?? 2));
    setConfWeeks(String(modeConfig.confirmationWeeks ?? 2));
    setCooldownDays(String(modeConfig.cooldownDays ?? 30));
  }, [
    modeConfig.liquidCapitalEur,
    modeConfig.dcaMonths,
    modeConfig.targetAltoCount,
    modeConfig.targetMedioCount,
    modeConfig.confirmationWeeks,
    modeConfig.cooldownDays,
  ]);

  const setMode = (mode: PortfolioMode) => {
    if (mode !== modeConfig.mode) onSaveMode({ mode });
  };

  const setBand = (rebalanceBandMode: RebalanceBandMode) => {
    if (rebalanceBandMode !== modeConfig.rebalanceBandMode) onSaveMode({ rebalanceBandMode });
  };

  const applyParams = (e: React.FormEvent) => {
    e.preventDefault();
    const liquid = decimal(liquidText);
    const dca = parseInt(dcaText, 10);
    const tAlto = parseInt(altoCount, 10);
    const tMedio = parseInt(medioCount, 10);
    const cWeeks = parseInt(confWeeks, 10);
    const cDays = parseInt(cooldownDays, 10);
    if (liquid == null || liquid < 0 || !Number.isFinite(dca) || dca < 1 || dca > 24) return;
    if (!Number.isFinite(tAlto) || tAlto < 1 || tAlto > 10 || !Number.isFinite(tMedio) || tMedio < 0 || tMedio > 6) return;
    if (!Number.isFinite(cWeeks) || cWeeks < 2 || cWeeks > 12 || !Number.isFinite(cDays) || cDays < 7 || cDays > 365) return;
    onSaveMode({
      liquidCapitalEur: Math.round(liquid * 100) / 100,
      dcaMonths: dca,
      targetAltoCount: tAlto,
      targetMedioCount: tMedio,
      confirmationWeeks: cWeeks,
      cooldownDays: cDays,
    });
  };

  return (
    <section className="gf-panel p-4" aria-label="Modo de operación y bandas">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={() => setMode('CARTERA_SOLO')}
            className={`gf-btn ${modeConfig.mode === 'CARTERA_SOLO' ? 'gf-btn-primary' : 'gf-btn-secondary'}`}
          >
            <ArrowRightLeft className="h-3.5 w-3.5" />
            Modo 1 · Solo traspasos
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => setMode('FONDO_MAS_LIQUIDO')}
            className={`gf-btn ${modeConfig.mode === 'FONDO_MAS_LIQUIDO' ? 'gf-btn-primary' : 'gf-btn-secondary'}`}
          >
            <Wallet className="h-3.5 w-3.5" />
            Modo 2 · Cartera + líquido
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs text-[#8aa0b8]">
          <span>Banda de tolerancia:</span>
          <button
            type="button"
            disabled={saving}
            onClick={() => setBand('SWEDROE_5_25')}
            className={`gf-btn py-1 px-2.5 text-xs ${modeConfig.rebalanceBandMode !== 'FIXED' ? 'gf-btn-emerald' : 'gf-btn-secondary'}`}
          >
            Swedroe 5/25
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => setBand('FIXED')}
            className={`gf-btn py-1 px-2.5 text-xs ${modeConfig.rebalanceBandMode === 'FIXED' ? 'gf-btn-emerald' : 'gf-btn-secondary'}`}
          >
            Umbral fijo
          </button>
        </div>
      </div>

      <form onSubmit={applyParams} className="mt-3 pt-3 border-t border-[#1f2f42] flex flex-wrap items-end gap-3">
        {modeConfig.mode === 'FONDO_MAS_LIQUIDO' && (
          <>
            <label className="flex flex-col gap-1 text-[11px] text-[#8aa0b8]">
              Efectivo disponible (€)
              <input
                type="text"
                inputMode="decimal"
                className="gf-input w-32"
                value={liquidText}
                onChange={(e) => setLiquidText(e.target.value)}
              />
            </label>
            <label className="flex flex-col gap-1 text-[11px] text-[#8aa0b8]">
              Repartir en (meses)
              <input
                type="number"
                min={1}
                max={24}
                className="gf-input w-20"
                value={dcaText}
                onChange={(e) => setDcaText(e.target.value)}
              />
            </label>
          </>
        )}
        <label className="flex flex-col gap-1 text-[11px] text-[#8aa0b8]">
          Máx. fondos Alto
          <input
            type="number"
            min={1}
            max={10}
            className="gf-input w-20"
            value={altoCount}
            onChange={(e) => setAltoCount(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-[11px] text-[#8aa0b8]">
          Máx. fondos Medio
          <input
            type="number"
            min={0}
            max={6}
            className="gf-input w-20"
            value={medioCount}
            onChange={(e) => setMedioCount(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-[11px] text-[#8aa0b8]">
          Confirmación (sem.)
          <input
            type="number"
            min={2}
            max={12}
            className="gf-input w-20"
            value={confWeeks}
            onChange={(e) => setConfWeeks(e.target.value)}
          />
        </label>
        <label className="flex flex-col gap-1 text-[11px] text-[#8aa0b8]">
          Enfriamiento (días)
          <input
            type="number"
            min={7}
            max={365}
            className="gf-input w-20"
            value={cooldownDays}
            onChange={(e) => setCooldownDays(e.target.value)}
          />
        </label>
        <button type="submit" disabled={saving} className="gf-btn gf-btn-secondary">
          Aplicar parámetros
        </button>
        {modeConfig.targetWeights && (
          <button
            type="button"
            disabled={saving}
            onClick={() => onSaveMode({ targetWeights: null })}
            className="gf-btn gf-btn-secondary text-amber-300 border-amber-500/40"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Volver a pesos automáticos
          </button>
        )}
      </form>
    </section>
  );
}

// ----------------------------------------------------------------------------
// 2. STRIP DE KPIs
// ----------------------------------------------------------------------------
export function KpiStrip({ summary, modeConfig, analyzed = [] }: { summary: any; modeConfig: any; analyzed?: any[] }) {
  const pnlEur = Number(summary.totalPnlEur ?? 0);
  const pnlPct = Number(summary.totalPnlPct ?? 0);
  const feePending = Boolean(summary.feesIncomplete);
  const exemptGain = analyzed.reduce((s: number, a: any) => {
    const p = a?.position;
    if (!p || !getBrokerMeta(p.broker).spanishTaxExempt || isEtfProduct(p) || p.traspasable_es === false) return s;
    return s + Math.max(0, Number(p.currentValueEur || 0) - Number(p.investedEur || 0));
  }, 0);
  const irpfSaved = calculateSpanishIrpfTax(analyzed.length ? exemptGain : Math.max(0, pnlEur));
  const liquid = modeConfig.mode === 'FONDO_MAS_LIQUIDO' ? Number(modeConfig.liquidCapitalEur ?? 0) : 0;

  const items = [
    {
      label: 'Patrimonio en fondos',
      value: fmtEur(summary.totalCurrentValueEur),
      meta: `Invertido ${fmtEur(summary.totalInvestedEur)}`,
      tone: 'text-slate-100',
    },
    {
      label: 'Rentabilidad acumulada',
      value: fmtSignedEur(pnlEur),
      meta: fmtSignedPct(pnlPct),
      tone: pnlEur >= 0 ? 'text-emerald-300' : 'text-rose-300',
    },
    {
      label: 'CAGR 3A ponderado',
      value: fmtPct(summary.weightedCagr3yPct),
      meta: `${summary.cagrFundCount ?? 0} fondos · deriva máx. ${fmtPct(summary.maxAbsDriftPct ?? 0, 1)}`,
      tone: 'text-sky-300',
    },
    {
      label: 'Gasto anual estimado',
      value: summary.totalFees1yEur != null ? (feePending ? `${fmtEur(summary.totalFees1yEur)}*` : fmtEur(summary.totalFees1yEur)) : '—',
      meta: feePending
        ? `TER ${fmtPct(summary.weightedTerPct)} · incompleto`
        : `TER ${fmtPct(summary.weightedTerPct)} · 10A ${Math.round(Number(summary.totalCompoundFeeDrag10yEur || 0)).toLocaleString('es-ES')} €`,
      tone: feePending ? 'text-amber-300' : 'text-slate-100',
    },
    {
      label: 'Liquidez disponible',
      value: fmtEur(liquid),
      meta: modeConfig.mode === 'FONDO_MAS_LIQUIDO' ? `DCA ${modeConfig.dcaMonths} m` : 'Solo traspasos',
      tone: 'text-slate-100',
    },
    {
      label: 'IRPF diferido estimado',
      value: fmtEur(irpfSaved),
      meta: 'Plusvalía latente (traspasos)',
      tone: 'text-emerald-300',
    },
  ];

  return (
    <section aria-label="Resumen patrimonial" className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
      {items.map((item) => (
        <div key={item.label} className="gf-panel p-3.5 min-w-0">
          <div className="text-[11px] font-medium text-[#8aa0b8] truncate">{item.label}</div>
          <div className={`mt-1 text-lg font-semibold tracking-tight tabular-nums truncate ${item.tone}`}>{item.value}</div>
          <div className="mt-0.5 text-[11px] text-[#8aa0b8] tabular-nums truncate">{item.meta}</div>
        </div>
      ))}
    </section>
  );
}

// ----------------------------------------------------------------------------
// 3. SLIDERS DE DISTRIBUCIÓN DE RIESGO
// ----------------------------------------------------------------------------
export function SlidersSection({
  sliders,
  summary,
  hasManualWeights,
  saving,
  onSaveSliders,
}: {
  sliders: any;
  summary: any;
  hasManualWeights: boolean;
  saving: boolean;
  onSaveSliders: (next: { sliderAltoPct: number; sliderMedioVsBajoPct: number; driftThresholdPct: number }) => void;
}) {
  const [alto, setAlto] = useState(Number(sliders.sliderAltoPct ?? 80));
  const [medioVsBajo, setMedioVsBajo] = useState(Number(sliders.sliderMedioVsBajoPct ?? 100));
  const [drift, setDrift] = useState(Number(sliders.driftThresholdPct ?? 3));

  useEffect(() => {
    setAlto(Number(sliders.sliderAltoPct ?? 80));
    setMedioVsBajo(Number(sliders.sliderMedioVsBajoPct ?? 100));
    setDrift(Number(sliders.driftThresholdPct ?? 3));
  }, [sliders.sliderAltoPct, sliders.sliderMedioVsBajoPct, sliders.driftThresholdPct]);

  const target = computeTierWeightsFromSliders(alto, medioVsBajo);
  const actual = summary.actualTierWeights || summary.currentTierWeights || { ALTO: 0, MEDIO: 0, BAJO: 0 };
  const dirty =
    alto !== Number(sliders.sliderAltoPct) ||
    medioVsBajo !== Number(sliders.sliderMedioVsBajoPct) ||
    Math.abs(drift - Number(sliders.driftThresholdPct)) > 1e-6;

  return (
    <section className="gf-panel p-4" aria-label="Distribución objetivo por riesgo">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">Distribución objetivo por bloque de riesgo</h2>
          <p className="text-xs text-[#8aa0b8]">
            {hasManualWeights
              ? 'Actualmente usas pesos manuales por fondo; mover estos deslizadores restaurará el reparto automático.'
              : 'Reparte el peso entre renta variable agresiva (ALTO), núcleo equilibrado (MEDIO) y refugio/bonos (BAJO).'}
          </p>
        </div>
        <button
          type="button"
          disabled={!dirty || saving}
          onClick={() => onSaveSliders({ sliderAltoPct: alto, sliderMedioVsBajoPct: medioVsBajo, driftThresholdPct: drift })}
          className="gf-btn gf-btn-primary"
        >
          Guardar reparto
        </button>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        <label className="flex flex-col gap-1.5 text-xs">
          <span className="flex justify-between text-slate-200">
            <span>Bloque ALTO</span>
            <span className="font-mono tabular-nums text-rose-300">{target.ALTO} % (actual {fmtPct(actual.ALTO, 1)})</span>
          </span>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={alto}
            onChange={(e) => setAlto(Number(e.target.value))}
          />
        </label>

        <label className="flex flex-col gap-1.5 text-xs">
          <span className="flex justify-between text-slate-200">
            <span>Resto: MEDIO vs BAJO</span>
            <span className="font-mono tabular-nums text-amber-300">
              {target.MEDIO} % M / {target.BAJO} % B
            </span>
          </span>
          <input
            type="range"
            min={0}
            max={100}
            step={5}
            value={medioVsBajo}
            onChange={(e) => setMedioVsBajo(Number(e.target.value))}
          />
        </label>

        <label className="flex flex-col gap-1.5 text-xs">
          <span className="flex justify-between text-slate-200">
            <span>Umbral deriva fija</span>
            <span className="font-mono tabular-nums text-sky-300">±{drift.toFixed(1)} pp</span>
          </span>
          <input
            type="range"
            min={1}
            max={10}
            step={0.5}
            value={drift}
            onChange={(e) => setDrift(Number(e.target.value))}
          />
        </label>
      </div>

      <div className="mt-3 h-2.5 w-full rounded-full overflow-hidden flex bg-[#09101a] border border-[#1f2f42]" aria-hidden="true">
        <div className="h-full bg-rose-400/80 transition-all" style={{ width: `${target.ALTO}%` }} />
        <div className="h-full bg-amber-400/80 transition-all" style={{ width: `${target.MEDIO}%` }} />
        <div className="h-full bg-emerald-400/80 transition-all" style={{ width: `${target.BAJO}%` }} />
      </div>
      <div className="mt-1.5 flex flex-wrap gap-4 text-[11px] text-[#8aa0b8] tabular-nums">
        <span><span className="inline-block w-2 h-2 rounded-sm bg-rose-400/80 mr-1.5" />ALTO: {target.ALTO} %</span>
        <span><span className="inline-block w-2 h-2 rounded-sm bg-amber-400/80 mr-1.5" />MEDIO: {target.MEDIO} %</span>
        <span><span className="inline-block w-2 h-2 rounded-sm bg-emerald-400/80 mr-1.5" />BAJO: {target.BAJO} %</span>
      </div>
    </section>
  );
}

// ----------------------------------------------------------------------------
// 4. TABLA DE CARTERA CON EDICIÓN EN LÍNEA
// ----------------------------------------------------------------------------
function InlineNumberCell({
  value,
  allowNull = false,
  ariaLabel,
  onCommit,
  disabled,
}: {
  value: number | null | undefined;
  allowNull?: boolean;
  ariaLabel: string;
  onCommit: (val: number | null) => void;
  disabled?: boolean;
}) {
  const [draft, setDraft] = useState(value == null ? '' : String(value));
  useEffect(() => {
    setDraft(value == null ? '' : String(value));
  }, [value]);

  const commit = () => {
    const trimmed = draft.trim();
    if (!trimmed) {
      if (allowNull && value !== null) onCommit(null);
      else setDraft(value == null ? '' : String(value));
      return;
    }
    const parsed = decimal(trimmed);
    if (parsed == null || parsed < 0) {
      setDraft(value == null ? '' : String(value));
      return;
    }
    if (value == null || Math.abs(parsed - value) > 1e-6) {
      onCommit(parsed);
    }
  };

  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label={ariaLabel}
      disabled={disabled}
      className="gf-input w-24 text-right font-mono"
      value={draft}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.currentTarget.blur();
        } else if (e.key === 'Escape') {
          setDraft(value == null ? '' : String(value));
          e.currentTarget.blur();
        }
      }}
    />
  );
}

export function PortfolioTable({
  analyzed,
  selectedFundId,
  saving,
  onSelectFund,
  onPatchFund,
  onDeleteFund,
}: {
  analyzed: any[];
  selectedFundId: string | null;
  saving: boolean;
  onSelectFund: (id: string) => void;
  onPatchFund: (id: string, field: 'investedEur' | 'currentValueEur' | 'terPct' | 'valuationMode', value: number | string | null) => void;
  onDeleteFund: (id: string) => void;
}) {
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  return (
    <section id="sec-cartera" className="gf-panel p-4 scroll-mt-20">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">Posiciones en cartera ({analyzed.length})</h2>
          <p className="text-xs text-[#8aa0b8]">
            Haz clic en una fila para ver su ficha cuantitativa. Edita invertido, valor actual o TER y pulsa Enter.
          </p>
        </div>
      </div>

      <div className="gf-table-wrap">
        <table className="gf-table">
          <thead>
            <tr>
              <th>Fondo / ISIN</th>
              <th className="text-right">Invertido (€)</th>
              <th className="text-right">Valor actual (€)</th>
              <th className="text-right">P/L</th>
              <th className="text-right">Peso / Obj.</th>
              <th className="text-right">Deriva</th>
              <th className="text-right">TER %</th>
              <th className="text-right">CAGR 3A</th>
              <th>Acción</th>
              <th className="text-right">Quitar</th>
            </tr>
          </thead>
          <tbody>
            {analyzed.length === 0 ? (
              <tr>
                <td colSpan={10} className="text-center py-8 text-[#8aa0b8]">
                  No hay posiciones en cartera. Usa «Añadir fondo» para registrar la primera.
                </td>
              </tr>
            ) : (
              analyzed.map((a) => {
                const f: FundRecord = a.position;
                const isSelected = f.id === selectedFundId;
                const isConfirming = confirmDeleteId === f.id;
                const driftCls =
                  !a.needsRebalance ? 'text-[#8aa0b8]' : a.driftPct > 0 ? 'text-amber-300' : 'text-sky-300';
                const pnlCls = a.pnlEur >= 0 ? 'text-emerald-300' : 'text-rose-300';

                return (
                  <tr
                    key={f.id}
                    className={`cursor-pointer ${isSelected ? 'is-selected' : ''}`}
                    onClick={() => onSelectFund(f.id)}
                  >
                    <td className="min-w-[210px]">
                      <div className="font-medium text-slate-100 leading-snug">{f.shortName || f.name}</div>
                      <div className="text-[11px] text-[#8aa0b8] font-mono tabular-nums mt-0.5 flex flex-wrap items-center gap-x-1.5">
                        <span>{f.isin}</span>
                        <span>·</span>
                        <span>{f.broker}</span>
                        <span>·</span>
                        <span className={TIER_DOT[f.riskTier] || 'text-slate-300'}>{f.riskTier}</span>
                        {f.valuationPending && <span className="text-amber-300">· Pendiente</span>}
                      </div>
                      {f.quoteWarning && (
                        <div className="text-[11px] text-amber-300 mt-0.5 flex items-center gap-1">
                          <AlertTriangle className="h-3 w-3 shrink-0" />
                          <span>{f.quoteWarning}</span>
                        </div>
                      )}
                    </td>

                    <td className="text-right">
                      <InlineNumberCell
                        value={f.investedEur}
                        ariaLabel={`Invertido de ${f.shortName}`}
                        disabled={saving}
                        onCommit={(val) => {
                          if (val != null) onPatchFund(f.id, 'investedEur', val);
                        }}
                      />
                    </td>

                    <td className="text-right">
                      <div className="flex flex-col items-end gap-1">
                        <InlineNumberCell
                          value={f.currentValueEur}
                          ariaLabel={`Valor actual de ${f.shortName}`}
                          disabled={saving}
                          onCommit={(val) => {
                            if (val != null) onPatchFund(f.id, 'currentValueEur', val);
                          }}
                        />
                        {f.valuationSource === 'manual' && (f.units || 0) > 0 && (f.navCurrent || 0) > 0 && (
                          <button
                            type="button"
                            disabled={saving}
                            onClick={(e) => {
                              e.stopPropagation();
                              onPatchFund(f.id, 'valuationMode', 'auto');
                            }}
                            className="text-[10px] text-sky-300 hover:text-sky-200 underline cursor-pointer"
                          >
                            Volver a Auto
                          </button>
                        )}
                      </div>
                    </td>

                    <td className={`text-right tabular-nums whitespace-nowrap ${pnlCls}`}>
                      <div>{fmtSignedEur(a.pnlEur)}</div>
                      <div className="text-[11px]">{fmtSignedPct(a.pnlPct, 1)}</div>
                    </td>

                    <td className="text-right tabular-nums whitespace-nowrap">
                      <span className="text-slate-100 font-medium">{fmtPct(a.currentWeightPct, 1)}</span>
                      <span className="text-[#8aa0b8]"> / {fmtPct(a.targetWeightPct, 1)}</span>
                    </td>

                    <td className={`text-right tabular-nums whitespace-nowrap font-medium ${driftCls}`}>
                      {fmtSignedPct(a.driftPct, 1)}
                    </td>

                    <td className="text-right">
                      <InlineNumberCell
                        value={f.terPct}
                        allowNull
                        ariaLabel={`TER de ${f.shortName}`}
                        disabled={saving}
                        onCommit={(val) => onPatchFund(f.id, 'terPct', val)}
                      />
                    </td>

                    <td className="text-right tabular-nums whitespace-nowrap text-slate-200">
                      {f.cagrPending ? '—' : fmtPct(f.cagr3yPct)}
                    </td>

                    <td className="whitespace-nowrap">
                      <span
                        className={`text-[11px] font-medium ${
                          a.isExcessSlot
                            ? 'text-rose-300'
                            : a.needsRebalance
                              ? a.driftPct > 0
                                ? 'text-amber-300'
                                : 'text-sky-300'
                              : 'text-emerald-300'
                        }`}
                      >
                        {a.original?.actionLabel || 'Mantener'}
                      </span>
                    </td>

                    <td className="text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      {isConfirming ? (
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            disabled={saving}
                            onClick={() => {
                              setConfirmDeleteId(null);
                              onDeleteFund(f.id);
                            }}
                            className="gf-btn gf-btn-danger py-1 px-2 text-[11px]"
                          >
                            Confirmar
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="gf-btn gf-btn-secondary py-1 px-2 text-[11px]"
                          >
                            No
                          </button>
                        </div>
                      ) : (
                        <button
                          type="button"
                          aria-label={`Eliminar ${f.shortName}`}
                          disabled={saving}
                          onClick={() => setConfirmDeleteId(f.id)}
                          className="p-1.5 rounded text-[#8aa0b8] hover:text-rose-300 hover:bg-rose-500/10 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}

// ----------------------------------------------------------------------------
// 5. SECCIÓN DE REEQUILIBRIO, VERIFICACIÓN, CATÁLOGO, TELEGRAM Y LEDGER
// ----------------------------------------------------------------------------
export function RebalancingSection({
  snapshot,
  saving,
  onSaveState,
  onApplyEstimate,
  onOpenSettlement,
  onUndoOp,
  onSendTelegram,
  onImportCatalog,
  onNotify,
}: {
  snapshot: any;
  saving: boolean;
  onSaveState: (body: Record<string, any>) => void;
  onApplyEstimate: (proposal: any) => void;
  onOpenSettlement: (ctx: { proposal?: any; replaceOpId?: string }) => void;
  onUndoOp: (opId: string) => void;
  onSendTelegram: (proposal?: any) => void;
  onImportCatalog: (json: unknown) => void;
  onNotify?: (text: string, tone?: 'info' | 'success' | 'error') => void;
}) {
  const { state, analysis, proposals, verification, telegramPreview, telegramStatus } = snapshot;
  const plan = analysis?.rebalancing_plan || {};
  const alerts: any[] = analysis?.portfolio_alerts || [];
  const review = state.weeklyReview;
  const ledger: any[] = [...(state.operationsLedger || [])].reverse();
  const activeOps = (state.operationsLedger || []).filter((o: any) => o.status === 'ACTIVE');
  const lastActiveOpId = activeOps.at(-1)?.opId;

  const [confirmApplyId, setConfirmApplyId] = useState<string | null>(null);
  const [confirmUndoId, setConfirmUndoId] = useState<string | null>(null);
  const [manualDraft, setManualDraft] = useState<Record<string, string>>({});
  const [verifyMinDraft, setVerifyMinDraft] = useState<Record<string, string>>({});

  useEffect(() => {
    const next: Record<string, string> = {};
    for (const a of snapshot.analyzed || []) {
      next[a.position.id] = String(a.targetWeightPct ?? 0);
    }
    setManualDraft(next);
  }, [snapshot.analyzed]);

  const manualSum = (snapshot.analyzed || []).reduce((s: number, a: any) => {
    const val = decimal(manualDraft[a.position.id]);
    return s + (val ?? 0);
  }, 0);

  const handleSaveManualWeights = () => {
    const weights: Record<string, number> = {};
    for (const a of snapshot.analyzed || []) {
      const val = decimal(manualDraft[a.position.id]);
      if (val == null || val < 0) return;
      weights[a.position.id] = Math.round(val * 100) / 100;
    }
    if (Math.abs(Object.values(weights).reduce((s, v) => s + v, 0) - 100) > 0.05) return;
    onSaveState({ modeConfig: { ...state.modeConfig, targetWeights: weights } });
  };

  const handleVerifyFund = (isin: string, minDefault: number | null) => {
    const raw = verifyMinDraft[isin];
    const parsed = raw !== undefined && raw.trim() !== '' ? decimal(raw) : minDefault ?? 0;
    if (parsed == null || parsed < 0) return;
    const verifiedFunds = {
      ...(state.modeConfig.verifiedFunds || {}),
      [isin]: { minimum: parsed, at: Date.now() },
    };
    onSaveState({ modeConfig: { ...state.modeConfig, verifiedFunds } });
  };

  const handleCatalogFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      onImportCatalog(JSON.parse(text));
    } catch {
      onNotify?.('El archivo de catálogo no es un JSON válido.', 'error');
    }
  };

  const stateTone =
    plan.state_label === 'Propuesta disponible'
      ? 'border-sky-500/40 bg-sky-500/10 text-sky-200'
      : plan.state_label === 'Dentro de banda'
        ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200'
        : 'border-amber-500/40 bg-amber-500/10 text-amber-200';

  const statusText: Record<string, string> = {
    PENDING_VALUATION: 'Faltan valoraciones vigentes en uno o más fondos.',
    PARTIAL_OR_BLOCKED: 'Reequilibrio parcial o pendiente de validación/efectivo.',
    ACTION_REQUIRED_BAND_BREACH: 'Hay posiciones fuera de la banda de tolerancia.',
    CASH_FLOW: 'Aportación de efectivo lista para reducir desviaciones sin vender.',
    IN_BAND: 'Todas las posiciones están dentro de la banda objetivo.',
  };

  return (
    <section id="sec-reequilibrio" className="gf-panel p-4 space-y-4 scroll-mt-20">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-semibold text-slate-100">Plan de reequilibrio y traspasos</h2>
          <p className="text-xs text-[#8aa0b8]">
            Aporta primero el líquido disponible y usa traspasos exentos solo si se supera la banda y el fondo cumple elegibilidad.
          </p>
        </div>
        <span className={`px-2.5 py-1 rounded-md border text-xs font-semibold ${stateTone}`}>
          {plan.state_label || 'Dentro de banda'}
        </span>
      </div>

      <div className="gf-well p-3 flex flex-wrap items-center justify-between gap-3 text-xs">
        <div className="flex items-center gap-2 text-slate-200">
          {plan.status === 'IN_BAND' ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-400 shrink-0" />
          ) : plan.status === 'PENDING_VALUATION' || plan.status === 'PARTIAL_OR_BLOCKED' ? (
            <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0" />
          ) : (
            <Info className="h-4 w-4 text-sky-400 shrink-0" />
          )}
          <span>{statusText[plan.status] || snapshot.summary.reviewStatus}</span>
        </div>
        <div className="text-[#8aa0b8] tabular-nums flex flex-wrap gap-3">
          <span>Presupuesto mes: <strong className="text-slate-200">{fmtEur(plan.monthly_contribution_eur ?? 0)}</strong></span>
          {(plan.unallocated_eur || 0) > 0 && (
            <span className="text-amber-300">Sin asignar: <strong>{fmtEur(plan.unallocated_eur)}</strong></span>
          )}
        </div>
      </div>

      {alerts.length > 0 && (
        alerts.length <= 2 ? (
          <div className="space-y-1.5">
            {alerts.map((al, i) => (
              <div key={`${al.code}-${i}`} className="text-xs text-amber-200/90 bg-amber-500/10 border border-amber-500/25 rounded-md px-3 py-2 flex items-start gap-2">
                <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0 text-amber-300" />
                <span>
                  <strong className="font-mono text-[11px] mr-1.5">{al.code}</strong>
                  {al.reason || (al.isin ? `${al.isin}` : '')}
                  {al.weight_pct != null ? ` · Peso sin objetivo: ${al.weight_pct} %` : ''}
                  {Array.isArray(al.reasons) && al.reasons.length ? ` · ${al.reasons.join(' · ')}` : ''}
                </span>
              </div>
            ))}
          </div>
        ) : (
          <details className="gf-details">
            <summary>
              <span className="flex items-center gap-2 text-amber-200">
                <AlertTriangle className="h-4 w-4 text-amber-300" />
                {alerts.length} avisos de elegibilidad / catálogo (ver detalle)
              </span>
            </summary>
            <div className="gf-details-body space-y-1.5">
              {alerts.map((al, i) => (
                <div key={`${al.code}-${i}`} className="text-xs text-amber-200/90 bg-amber-500/10 border border-amber-500/20 rounded-md px-3 py-1.5">
                  <strong className="font-mono text-[11px] mr-1.5">{al.code}</strong>
                  {al.reason || (al.isin ? `${al.isin}` : '')}
                  {al.weight_pct != null ? ` · Peso sin objetivo: ${al.weight_pct} %` : ''}
                  {Array.isArray(al.reasons) && al.reasons.length ? ` · ${al.reasons.join(' · ')}` : ''}
                </div>
              ))}
            </div>
          </details>
        )
      )}

      {/* Propuestas activas */}
      {proposals.length > 0 && (
        <div className="space-y-2.5">
          <h3 className="text-xs font-semibold text-slate-200 uppercase tracking-wider">Propuestas activas ({proposals.length})</h3>
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
            {proposals.map((p: any) => {
              const isCash = p.fromIsin === 'CASH-EUR';
              const isConfirming = confirmApplyId === p.id;
              return (
                <div key={p.id} className="gf-well p-3.5 flex flex-col gap-2.5">
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <div className="text-[11px] font-mono text-sky-300">
                        {isCash ? 'APORTACIÓN DE LÍQUIDO' : p.operationType === 'TRASPASO_TOTAL' ? 'TRASPASO TOTAL' : 'TRASPASO PARCIAL'}
                        {p.weekly ? ' · SEÑAL SEMANAL' : ''}
                      </div>
                      <div className="text-sm font-semibold text-slate-100 mt-0.5">
                        {p.fromFundName} <span className="text-[#8aa0b8]">→</span> {p.toFundName}
                      </div>
                    </div>
                    <div className="text-right tabular-nums shrink-0">
                      <div className="text-base font-semibold text-emerald-300">{fmtEur(p.amountEur)}</div>
                      <div className="text-[11px] text-[#8aa0b8]">{fmtPct(p.sourcePct, 1)} origen</div>
                    </div>
                  </div>
                  <p className="text-xs text-[#8aa0b8] leading-relaxed">{p.reason}</p>
                  <div className="flex flex-wrap items-center gap-2 pt-1">
                    {isConfirming ? (
                      <>
                        <button
                          type="button"
                          disabled={saving}
                          onClick={() => {
                            setConfirmApplyId(null);
                            onApplyEstimate(p);
                          }}
                          className="gf-btn gf-btn-emerald text-xs"
                        >
                          Sí, registrar estimación
                        </button>
                        <button type="button" onClick={() => setConfirmApplyId(null)} className="gf-btn gf-btn-secondary text-xs">
                          Cancelar
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => setConfirmApplyId(p.id)}
                        className="gf-btn gf-btn-primary text-xs"
                      >
                        Registrar (estimación)
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => onOpenSettlement({ proposal: p })}
                      className="gf-btn gf-btn-secondary text-xs"
                    >
                      Liquidación real…
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => onSendTelegram(p)}
                      className="gf-btn gf-btn-secondary text-xs"
                    >
                      <Send className="h-3 w-3" />
                      Telegram
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Tabla desplegable del plan por fondo */}
      {Array.isArray(plan.fund_table) && plan.fund_table.length > 0 && (
        <details className="gf-details">
          <summary>Plan detallado por fondo ({plan.fund_table.length})</summary>
          <div className="gf-details-body">
            <div className="gf-table-wrap">
              <table className="gf-table">
                <thead>
                  <tr>
                    <th>Fondo</th>
                    <th className="text-right">Actual</th>
                    <th className="text-right">Objetivo</th>
                    <th className="text-right">Aportación</th>
                    <th className="text-right">Traspaso neto</th>
                    <th className="text-right">Proyectado</th>
                    <th className="text-right">% Proy. / Obj.</th>
                  </tr>
                </thead>
                <tbody>
                  {plan.fund_table.map((r: any) => (
                    <tr key={r.fund_id}>
                      <td>
                        <div className="text-slate-100 font-medium">{r.name}</div>
                        <div className="text-[11px] font-mono text-[#8aa0b8]">{r.isin} · {r.broker}</div>
                      </td>
                      <td className="text-right tabular-nums">{fmtEur(r.current_eur)}</td>
                      <td className="text-right tabular-nums">{fmtEur(r.target_eur)}</td>
                      <td className="text-right tabular-nums text-sky-300">{r.contribution_eur ? fmtEur(r.contribution_eur) : '—'}</td>
                      <td className={`text-right tabular-nums ${r.transfer_net_eur > 0 ? 'text-emerald-300' : r.transfer_net_eur < 0 ? 'text-amber-300' : 'text-[#8aa0b8]'}`}>
                        {r.transfer_net_eur ? fmtSignedEur(r.transfer_net_eur) : '—'}
                      </td>
                      <td className="text-right tabular-nums text-slate-100 font-medium">{fmtEur(r.projected_eur)}</td>
                      <td className="text-right tabular-nums">{fmtPct(r.projected_weight_pct, 1)} / {fmtPct(r.target_weight_pct, 1)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </details>
      )}

      {/* Verificación MyInvestor 7 días */}
      <details className="gf-details">
        <summary>
          <span className="flex items-center gap-2">
            <ShieldCheck className="h-4 w-4 text-emerald-400" />
            Verificación MyInvestor (vigencia 7 días)
          </span>
        </summary>
        <div className="gf-details-body space-y-2">
          <p className="text-xs text-[#8aa0b8]">
            Confirma manualmente que un fondo sigue disponible, traspasable y con su importe mínimo en MyInvestor para habilitar traspasos automáticos.
          </p>
          <div className="gf-table-wrap">
            <table className="gf-table">
              <thead>
                <tr>
                  <th>Fondo</th>
                  <th>Estado</th>
                  <th className="text-right">Mínimo (€)</th>
                  <th>Vigencia</th>
                  <th className="text-right">Acción</th>
                </tr>
              </thead>
              <tbody>
                {(verification || []).map((v: any) => (
                  <tr key={v.isin}>
                    <td>
                      <div className="text-slate-100 font-medium">{v.name}</div>
                      <div className="text-[11px] font-mono text-[#8aa0b8]">{v.isin}</div>
                    </td>
                    <td className="whitespace-nowrap">
                      {v.negativeVeto ? (
                        <span className="text-rose-300 text-xs">No traspasable / excluido</span>
                      ) : v.verified ? (
                        <span className="text-emerald-300 text-xs">Verificado</span>
                      ) : v.manualExpired ? (
                        <span className="text-amber-300 text-xs">Caducada</span>
                      ) : (
                        <span className="text-[#8aa0b8] text-xs">Pendiente de confirmar</span>
                      )}
                    </td>
                    <td className="text-right">
                      <input
                        type="text"
                        inputMode="decimal"
                        aria-label={`Mínimo para ${v.isin}`}
                        className="gf-input w-20 text-right font-mono"
                        placeholder={v.minimum != null ? String(v.minimum) : '0'}
                        value={verifyMinDraft[v.isin] ?? (v.minimum != null ? String(v.minimum) : '')}
                        onChange={(e) => setVerifyMinDraft((prev) => ({ ...prev, [v.isin]: e.target.value }))}
                      />
                    </td>
                    <td className="text-[11px] text-[#8aa0b8] whitespace-nowrap tabular-nums">
                      {v.expiresAt ? `Hasta ${fmtDateTime(v.expiresAt)}` : '—'}
                    </td>
                    <td className="text-right whitespace-nowrap">
                      <button
                        type="button"
                        disabled={saving || v.negativeVeto}
                        onClick={() => handleVerifyFund(v.isin, v.minimum)}
                        className="gf-btn gf-btn-secondary py-1 px-2.5 text-xs"
                      >
                        Confirmar 7d
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </details>

      {/* Pesos manuales y catálogo v3 */}
      <details className="gf-details">
        <summary>Pesos manuales por fondo y catálogo v3</summary>
        <div className="gf-details-body space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-2.5">
            {(snapshot.analyzed || []).map((a: any) => (
              <label key={a.position.id} className="flex items-center justify-between gap-2 text-xs bg-[#09101a] border border-[#1f2f42] rounded-md px-2.5 py-2">
                <span className="truncate text-slate-200">{a.position.shortName || a.position.name}</span>
                <input
                  type="text"
                  inputMode="decimal"
                  className="gf-input w-16 text-right font-mono"
                  value={manualDraft[a.position.id] ?? ''}
                  onChange={(e) => setManualDraft((prev) => ({ ...prev, [a.position.id]: e.target.value }))}
                />
              </label>
            ))}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className={`text-xs tabular-nums ${Math.abs(manualSum - 100) <= 0.05 ? 'text-emerald-300' : 'text-amber-300'}`}>
              Suma actual: {manualSum.toFixed(2)} % (debe sumar 100 %)
            </span>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled={saving || Math.abs(manualSum - 100) > 0.05}
                onClick={handleSaveManualWeights}
                className="gf-btn gf-btn-primary text-xs"
              >
                Aplicar pesos manuales
              </button>
              <label className="gf-btn gf-btn-secondary text-xs cursor-pointer">
                <FileUp className="h-3.5 w-3.5" />
                Importar catálogo JSON
                <input type="file" accept=".json,application/json" className="hidden" onChange={handleCatalogFile} />
              </label>
            </div>
          </div>
        </div>
      </details>

      {/* Vista previa de Telegram y programación */}
      <details id="sec-telegram" className="gf-details scroll-mt-20">
        <summary>Informe Telegram y programación horaria (Madrid)</summary>
        <div className="gf-details-body space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 text-xs">
            <div className="text-[#8aa0b8]">
              Estado: <strong className="text-slate-100">{telegramStatus?.label || 'Sin configurar'}</strong>
              {telegramStatus?.lastDetail && <span className="ml-2">· {telegramStatus.lastDetail}</span>}
              {!state.telegramConfig?.hasBotToken && (
                <div className="mt-1 text-amber-300/90">
                  Configura las variables de entorno <code className="font-mono">GF_TELEGRAM_BOT_TOKEN</code> y <code className="font-mono">GF_TELEGRAM_CHAT_ID</code> en el servidor para habilitar el envío real.
                </div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <label className="flex items-center gap-1.5 text-slate-200 cursor-pointer">
                <input
                  type="checkbox"
                  disabled={saving}
                  checked={Boolean(state.telegramConfig?.enabled && state.telegramConfig?.autoSendOnDrift)}
                  onChange={(e) =>
                    onSaveState({ telegramConfig: { ...state.telegramConfig, enabled: e.target.checked, autoSendOnDrift: e.target.checked } })
                  }
                />
                Auto-envío
              </label>
              <label className="text-[#8aa0b8] flex items-center gap-1.5">
                Frecuencia:
                <select
                  className="gf-input py-1"
                  value={state.telegramConfig?.dailyReports ?? 1}
                  disabled={saving}
                  onChange={(e) =>
                    onSaveState({ telegramConfig: { ...state.telegramConfig, dailyReports: Number(e.target.value) } })
                  }
                >
                  <option value={1}>1 vez al día (10:00)</option>
                  <option value={2}>2 veces al día (10:00 y 19:00)</option>
                </select>
              </label>
              <button type="button" disabled={saving} onClick={() => onSendTelegram()} className="gf-btn gf-btn-primary text-xs">
                <Send className="h-3.5 w-3.5" />
                Enviar ahora
              </button>
            </div>
          </div>
          <pre className="p-3 rounded-lg bg-[#080d14] border border-[#1f2f42] text-[11.5px] font-mono text-slate-300 whitespace-pre-wrap overflow-x-auto max-h-72">
            {telegramPreview || 'Sin vista previa.'}
          </pre>
        </div>
      </details>

      {/* Revisión semanal */}
      {review && (
        <details className="gf-details">
          <summary>Revisión semanal fuera de muestra ({review.comparisons?.length ?? 0} comparativas)</summary>
          <div className="gf-details-body space-y-2 text-xs text-[#8aa0b8]">
            <div>Última revisión: <strong className="text-slate-200">{fmtDateTime(review.at)}</strong> · {snapshot.summary.reviewStatus}</div>
            {Array.isArray(review.comparisons) && review.comparisons.length > 0 && (
              <div className="gf-table-wrap">
                <table className="gf-table">
                  <thead>
                    <tr>
                      <th>Origen</th>
                      <th>Alternativa</th>
                      <th className="text-right">Entreno 2A</th>
                      <th className="text-right">Test 1A</th>
                      <th className="text-right">Trimestres</th>
                      <th>Criterio</th>
                    </tr>
                  </thead>
                  <tbody>
                    {review.comparisons.slice(0, 12).map((c: any, idx: number) => (
                      <tr key={idx}>
                        <td className="text-slate-200">{c.fromName || c.fromIsin}</td>
                        <td className="text-slate-200">{c.toName || c.toIsin}</td>
                        <td className="text-right tabular-nums">{fmtSignedPct(c.train)}</td>
                        <td className="text-right tabular-nums">{fmtSignedPct(c.test)}</td>
                        <td className="text-right tabular-nums">{c.trainWins}/8 · {c.testWins}/4</td>
                        <td className={c.passed ? 'text-emerald-300' : 'text-[#8aa0b8]'}>{c.passed ? 'Superado' : c.reason || 'En espera'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </details>
      )}

      {/* Historial de operaciones / Ledger FIFO */}
      <details className="gf-details" open={ledger.length > 0 && ledger.length <= 4}>
        <summary>
          <span className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-sky-400" />
            Historial de operaciones y lotes FIFO ({ledger.length})
          </span>
        </summary>
        <div className="gf-details-body">
          {ledger.length === 0 ? (
            <p className="text-xs text-[#8aa0b8]">Todavía no has registrado aportaciones ni traspasos.</p>
          ) : (
            <div className="gf-table-wrap">
              <table className="gf-table">
                <thead>
                  <tr>
                    <th>Fecha</th>
                    <th>Operación</th>
                    <th className="text-right">Importe</th>
                    <th>Estado</th>
                    <th className="text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {ledger.map((op: any) => {
                    const isLastActive = op.opId === lastActiveOpId && op.status === 'ACTIVE';
                    const isEstimate = op.mode === 'ESTIMATE' && op.status === 'ACTIVE';
                    const isConfirmingUndo = confirmUndoId === op.opId;
                    return (
                      <tr key={op.opId}>
                        <td className="tabular-nums whitespace-nowrap text-slate-300">{fmtDate(op.toDate)}</td>
                        <td>
                          <div className="text-slate-100">
                            {op.proposal?.fromFundName} → {op.proposal?.toFundName}
                          </div>
                          <div className="text-[11px] text-[#8aa0b8] font-mono">
                            {op.mode === 'CONFIRMED_SETTLEMENT' ? 'Liquidación real' : 'Estimación local'}
                            {op.feesEur ? ` · Gastos ${fmtEur(op.feesEur)}` : ''}
                            {op.lotHistoryIncomplete ? ' · Lotes incompletos' : ''}
                          </div>
                        </td>
                        <td className="text-right tabular-nums whitespace-nowrap text-slate-100">{fmtEur(op.toAmountEur)}</td>
                        <td className="whitespace-nowrap">
                          {op.status === 'UNDONE' ? (
                            <span className="text-[#8aa0b8] text-xs">Deshecha</span>
                          ) : op.mode === 'CONFIRMED_SETTLEMENT' ? (
                            <span className="text-emerald-300 text-xs">Confirmada</span>
                          ) : (
                            <span className="text-amber-300 text-xs">Estimación</span>
                          )}
                        </td>
                        <td className="text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {isLastActive && isEstimate && (
                              <button
                                type="button"
                                disabled={saving}
                                onClick={() => onOpenSettlement({ proposal: op.proposal, replaceOpId: op.opId })}
                                className="gf-btn gf-btn-primary py-1 px-2 text-[11px]"
                              >
                                Confirmar real
                              </button>
                            )}
                            {isLastActive && (
                              isConfirmingUndo ? (
                                <>
                                  <button
                                    type="button"
                                    disabled={saving}
                                    onClick={() => {
                                      setConfirmUndoId(null);
                                      onUndoOp(op.opId);
                                    }}
                                    className="gf-btn gf-btn-danger py-1 px-2 text-[11px]"
                                  >
                                    Deshacer
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => setConfirmUndoId(null)}
                                    className="gf-btn gf-btn-secondary py-1 px-2 text-[11px]"
                                  >
                                    No
                                  </button>
                                </>
                              ) : (
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => setConfirmUndoId(op.opId)}
                                  className="gf-btn gf-btn-secondary py-1 px-2 text-[11px]"
                                >
                                  <Undo2 className="h-3 w-3" />
                                  Deshacer
                                </button>
                              )
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </details>
    </section>
  );
}
