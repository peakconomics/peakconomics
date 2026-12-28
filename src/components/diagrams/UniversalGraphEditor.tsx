'use client';

import React, { useMemo, useState } from 'react';
import { Crosshair, Plus, Trash2 } from 'lucide-react';
import { pick } from '@/lib/i18n/dictionary';
import {
  buildExciseTaxGraph,
  createGraphPreset,
  findCurveIntersection,
  getGraphSerializedBytes,
  normalizeDiagramConfig,
  UNIVERSAL_GRAPH_HARD_BYTES,
  UNIVERSAL_GRAPH_SOFT_BYTES,
  type AnyDiagramConfig,
  type GraphAnnotation,
  type GraphColorToken,
  type GraphCurve,
  type GraphPoint,
  type GraphRegion,
  type GraphRegionColorToken,
  type UniversalGraphPresetId,
  type UniversalGraphV2,
} from '@/lib/universal-graph';
import type { UiLanguage } from '@/lib/types';
import { UniversalEconGraph } from './UniversalEconGraph';

interface UniversalGraphEditorProps {
  value: AnyDiagramConfig | null;
  onChange: (next: UniversalGraphV2 | null) => void;
  editLang: UiLanguage;
  uiLang: UiLanguage;
  toggleLabel: string;
}

const PRESET_DEFS: readonly { id: UniversalGraphPresetId; labelId: string; labelEn: string }[] = [
  { id: 'blank', labelId: 'Kanvas Kosong', labelEn: 'Blank Canvas' },
  { id: 'excise_tax', labelId: 'Permintaan & Pajak', labelEn: 'Supply & Demand + Excise Tax' },
  { id: 'monopoly', labelId: 'Monopoli (D, MR, MC, ATC)', labelEn: 'Monopoly (D, MR, MC, ATC)' },
  { id: 'cost_curves', labelId: 'Kurva Biaya (MC, ATC, AVC)', labelEn: 'Cost Curves (MC, ATC, AVC)' },
  { id: 'ad_as', labelId: 'AD-SRAS-LRAS', labelEn: 'AD-SRAS-LRAS' },
  { id: 'is_lm', labelId: 'IS-LM', labelEn: 'IS-LM' },
  { id: 'ppf', labelId: 'PPF (Cekung)', labelEn: 'PPF (Bowed Out)' },
  { id: 'price_control', labelId: 'Harga Maks / Min', labelEn: 'Price Ceiling / Floor' },
  { id: 'indifference_budget', labelId: 'Indiferens & Anggaran', labelEn: 'Indifference Curve & Budget Line' },
];

const COLOR_OPTIONS: readonly GraphColorToken[] = ['gold', 'sage', 'red', 'slate', 'neutral'];
const REGION_COLORS: readonly GraphRegionColorToken[] = ['sage', 'gold', 'red', 'slate'];

function uid(prefix: string): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 7)}`;
}

export function UniversalGraphEditor({
  value,
  onChange,
  editLang,
  uiLang,
  toggleLabel,
}: UniversalGraphEditorProps) {
  const graph = useMemo<UniversalGraphV2 | null>(
    () => (value ? normalizeDiagramConfig(value) : null),
    [value]
  );

  const [activePreset, setActivePreset] = useState<UniversalGraphPresetId>('excise_tax');
  const [activeTab, setActiveTab] = useState<'curves' | 'points' | 'regions' | 'annotations'>('curves');
  const [taxParams, setTaxParams] = useState({ a0: 100, b: 1, c0: 10, d: 0.8, tax: 20 });
  const [snapA, setSnapA] = useState('');
  const [snapB, setSnapB] = useState('');
  const [snapError, setSnapError] = useState<string | null>(null);

  const bytes = useMemo(() => (graph ? getGraphSerializedBytes(graph) : 0), [graph]);
  const isNearLimit = bytes > UNIVERSAL_GRAPH_SOFT_BYTES * 0.85 && bytes <= UNIVERSAL_GRAPH_HARD_BYTES;
  const isOverLimit = bytes > UNIVERSAL_GRAPH_HARD_BYTES;

  const isExciseTaxActive = useMemo(() => {
    if (!graph) return false;
    if (activePreset === 'excise_tax') return true;
    const labels = new Set(graph.curves.map((c) => c.label.trim().toLowerCase()));
    return labels.has('d') && labels.has('s') && (labels.has('s + t') || graph.regions.some((r) => r.label === 'DWL'));
  }, [graph, activePreset]);

  const applyPreset = (presetId: UniversalGraphPresetId) => {
    setActivePreset(presetId);
    const next = createGraphPreset(presetId);
    if (graph?.title) next.title = graph.title;
    if (graph?.caption) next.caption = graph.caption;
    if (presetId === 'excise_tax') {
      setTaxParams({ a0: 100, b: 1, c0: 10, d: 0.8, tax: 20 });
    }
    onChange(next);
  };

  const applyTaxParams = (nextParams: typeof taxParams) => {
    setTaxParams(nextParams);
    const built = buildExciseTaxGraph({
      ...nextParams,
      showNumericTicks: graph?.axes.showNumericTicks ?? true,
      title: graph?.title,
      caption: graph?.caption,
    });
    onChange(built.graph);
  };

  const updateGraph = (mutator: (curr: UniversalGraphV2) => UniversalGraphV2) => {
    if (!graph) return;
    onChange(mutator(graph));
  };

  const handleSnapIntersection = () => {
    if (!graph) return;
    setSnapError(null);
    const curveA = graph.curves.find((c) => c.id === snapA);
    const curveB = graph.curves.find((c) => c.id === snapB);
    if (!curveA || !curveB || curveA.id === curveB.id) {
      setSnapError(pick(uiLang, 'Pilih dua kurva yang berbeda.', 'Select two distinct curves.'));
      return;
    }
    const pt = findCurveIntersection(curveA, curveB, graph.axes);
    if (!pt) {
      setSnapError(
        pick(
          uiLang,
          'Tidak ditemukan perpotongan di dalam rentang sumbu.',
          'No intersection found inside the axis bounds.'
        )
      );
      return;
    }
    if (graph.points.length >= 12) {
      setSnapError(pick(uiLang, 'Maksimal 12 titik.', 'Maximum 12 points reached.'));
      return;
    }
    const nextPt: GraphPoint = {
      id: uid('p'),
      x: pt.x,
      y: pt.y,
      label: `E${graph.points.length + 1}`,
      dropLineX: true,
      dropLineY: true,
      xTickLabel: String(Math.round(pt.x * 100) / 100),
      yTickLabel: String(Math.round(pt.y * 100) / 100),
      color: 'gold',
    };
    onChange({ ...graph, points: [...graph.points, nextPt] });
  };

  return (
    <div className="space-y-3.5 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-canvas)] p-3.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <label className="flex cursor-pointer items-center gap-2 font-medium text-[var(--text-primary)]">
          <input
            type="checkbox"
            checked={Boolean(graph)}
            onChange={(e) => {
              if (e.target.checked) {
                setActivePreset('excise_tax');
                onChange(createGraphPreset('excise_tax'));
              } else {
                onChange(null);
              }
            }}
          />
          <span>{toggleLabel}</span>
        </label>

        {graph && (
          <span
            className={`mono tabular-nums rounded-[2px] border px-2 py-0.5 text-[10px] font-medium ${
              isOverLimit
                ? 'border-[var(--accent-crimson)] bg-[var(--accent-crimson)]/10 text-[var(--accent-crimson)]'
                : isNearLimit
                  ? 'border-[var(--accent-primary)] bg-[var(--accent-gold-soft)] text-[var(--accent-primary)]'
                  : 'border-[var(--border-hairline)] text-[var(--text-muted)]'
            }`}
          >
            {bytes} / {UNIVERSAL_GRAPH_SOFT_BYTES} B
          </span>
        )}
      </div>

      {graph && (
        <div className="space-y-4 pt-1">
          {isOverLimit && (
            <p role="alert" className="text-xs font-medium text-[var(--accent-crimson)]">
              {pick(
                uiLang,
                `Ukuran JSON diagram melebihi batas keras ${UNIVERSAL_GRAPH_HARD_BYTES} B. Hapus beberapa elemen sebelum menyimpan.`,
                `Diagram JSON exceeds the ${UNIVERSAL_GRAPH_HARD_BYTES} B limit. Remove a few elements before saving.`
              )}
            </p>
          )}

          {/* Quick-Start Editable Preset Bar */}
          <div className="space-y-1.5">
            <div className="label mb-0">
              {pick(uiLang, 'Mulai dari Templat', 'Start from Template')}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {PRESET_DEFS.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => applyPreset(p.id)}
                  className={`rounded-[2px] border px-2.5 py-1 text-[11px] font-medium transition-colors ${
                    activePreset === p.id
                      ? 'border-[var(--accent-primary)] bg-[var(--accent-gold-soft)] text-[var(--accent-primary)]'
                      : 'border-[var(--border-hairline)] bg-[var(--surface-card)] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {uiLang === 'id' ? p.labelId : p.labelEn}
                </button>
              ))}
            </div>
          </div>

          {/* Inline Excise Tax Live Parameter Strip */}
          {isExciseTaxActive && (
            <div className="space-y-2 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="mono text-[10px] font-semibold uppercase tracking-[0.1em] text-[var(--accent-primary)]">
                  {pick(uiLang, 'Parameter Pajak Spesifik (Langsung Hitung S + t & DWL)', 'Excise Tax Parameters (Live S + t & DWL)')}
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                <div>
                  <label className="label">a0 (Dem)</label>
                  <input
                    type="number"
                    value={taxParams.a0}
                    onChange={(e) => applyTaxParams({ ...taxParams, a0: Number(e.target.value) || 100 })}
                    className="input mono text-xs"
                  />
                </div>
                <div>
                  <label className="label">b (Slope)</label>
                  <input
                    type="number"
                    step="0.1"
                    min="0.1"
                    value={taxParams.b}
                    onChange={(e) => applyTaxParams({ ...taxParams, b: Math.max(0.1, Number(e.target.value) || 1) })}
                    className="input mono text-xs"
                  />
                </div>
                <div>
                  <label className="label">c0 (Sup)</label>
                  <input
                    type="number"
                    value={taxParams.c0}
                    onChange={(e) => applyTaxParams({ ...taxParams, c0: Number(e.target.value) || 0 })}
                    className="input mono text-xs"
                  />
                </div>
                <div>
                  <label className="label">d (Slope)</label>
                  <input
                    type="number"
                    step="0.1"
                    min="0.1"
                    value={taxParams.d}
                    onChange={(e) => applyTaxParams({ ...taxParams, d: Math.max(0.1, Number(e.target.value) || 0.8) })}
                    className="input mono text-xs"
                  />
                </div>
                <div>
                  <label className="label">Tax t</label>
                  <input
                    type="number"
                    min="0"
                    value={taxParams.tax}
                    onChange={(e) => applyTaxParams({ ...taxParams, tax: Math.max(0, Number(e.target.value) || 0) })}
                    className="input mono text-xs"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Title, Caption & Axes */}
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div>
              <label className="label">
                {pick(uiLang, `Judul (${editLang.toUpperCase()})`, `Title (${editLang.toUpperCase()})`)}
              </label>
              <input
                type="text"
                value={(editLang === 'id' ? graph.title?.id : graph.title?.en) ?? ''}
                onChange={(e) =>
                  updateGraph((g) => ({
                    ...g,
                    title: { ...g.title, [editLang]: e.target.value },
                  }))
                }
                placeholder={pick(uiLang, 'Opsional...', 'Optional...')}
                className="input text-xs"
              />
            </div>
            <div>
              <label className="label">
                {pick(uiLang, `Keterangan (${editLang.toUpperCase()})`, `Caption (${editLang.toUpperCase()})`)}
              </label>
              <input
                type="text"
                value={(editLang === 'id' ? graph.caption?.id : graph.caption?.en) ?? ''}
                onChange={(e) =>
                  updateGraph((g) => ({
                    ...g,
                    caption: { ...g.caption, [editLang]: e.target.value },
                  }))
                }
                placeholder={pick(uiLang, 'Catatan singkat...', 'Short note...')}
                className="input text-xs"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
            <div>
              <label className="label">X Label</label>
              <input
                type="text"
                value={graph.axes.xLabel}
                onChange={(e) => updateGraph((g) => ({ ...g, axes: { ...g.axes, xLabel: e.target.value || 'Q' } }))}
                className="input mono text-xs"
              />
            </div>
            <div>
              <label className="label">Y Label</label>
              <input
                type="text"
                value={graph.axes.yLabel}
                onChange={(e) => updateGraph((g) => ({ ...g, axes: { ...g.axes, yLabel: e.target.value || 'P' } }))}
                className="input mono text-xs"
              />
            </div>
            <div>
              <label className="label">xMin</label>
              <input
                type="number"
                value={graph.axes.xMin}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v < graph.axes.xMax) {
                    updateGraph((g) => ({ ...g, axes: { ...g.axes, xMin: v } }));
                  }
                }}
                className="input mono text-xs"
              />
            </div>
            <div>
              <label className="label">xMax</label>
              <input
                type="number"
                value={graph.axes.xMax}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v > graph.axes.xMin) {
                    updateGraph((g) => ({ ...g, axes: { ...g.axes, xMax: v } }));
                  }
                }}
                className="input mono text-xs"
              />
            </div>
            <div>
              <label className="label">yMin</label>
              <input
                type="number"
                value={graph.axes.yMin}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v < graph.axes.yMax) {
                    updateGraph((g) => ({ ...g, axes: { ...g.axes, yMin: v } }));
                  }
                }}
                className="input mono text-xs"
              />
            </div>
            <div>
              <label className="label">yMax</label>
              <input
                type="number"
                value={graph.axes.yMax}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  if (Number.isFinite(v) && v > graph.axes.yMin) {
                    updateGraph((g) => ({ ...g, axes: { ...g.axes, yMax: v } }));
                  }
                }}
                className="input mono text-xs"
              />
            </div>
          </div>

          <label className="inline-flex cursor-pointer items-center gap-2 text-xs text-[var(--text-muted)]">
            <input
              type="checkbox"
              checked={graph.axes.showNumericTicks}
              onChange={(e) =>
                updateGraph((g) => ({
                  ...g,
                  axes: { ...g.axes, showNumericTicks: e.target.checked },
                }))
              }
            />
            <span>{pick(uiLang, 'Tampilkan angka skala sumbu', 'Show numeric axis ticks')}</span>
          </label>

          {/* Live SVG Preview */}
          <UniversalEconGraph config={graph} uiLang={uiLang} readOnly={false} className="my-0" />

          {/* Element Tabs */}
          <div className="flex flex-wrap gap-1 border-b border-[var(--border-hairline)]">
            {(
              [
                ['curves', pick(uiLang, `Kurva (${graph.curves.length})`, `Curves (${graph.curves.length})`)],
                ['points', pick(uiLang, `Titik (${graph.points.length})`, `Points (${graph.points.length})`)],
                ['regions', pick(uiLang, `Area (${graph.regions.length})`, `Regions (${graph.regions.length})`)],
                ['annotations', pick(uiLang, `Anotasi (${graph.annotations.length})`, `Annotations (${graph.annotations.length})`)],
              ] as const
            ).map(([k, lbl]) => (
              <button
                key={k}
                type="button"
                onClick={() => setActiveTab(k)}
                className={`border-b-2 px-3 py-2 text-[11px] font-semibold uppercase tracking-[0.08em] transition-colors ${
                  activeTab === k
                    ? 'border-[var(--accent-primary)] text-[var(--text-primary)]'
                    : 'border-transparent text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                }`}
              >
                {lbl}
              </button>
            ))}
          </div>

          {/* Curves Editor */}
          {activeTab === 'curves' && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  disabled={graph.curves.length >= 12}
                  onClick={() =>
                    updateGraph((g) => ({
                      ...g,
                      curves: [
                        ...g.curves,
                        {
                          id: uid('c'),
                          kind: 'line',
                          mode: 'slope_intercept',
                          intercept: Math.round((g.axes.yMin + g.axes.yMax) * 0.8),
                          slope: -1,
                          label: `L${g.curves.length + 1}`,
                          color: 'gold',
                          dashed: false,
                          labelPosition: 'end',
                        },
                      ],
                    }))
                  }
                  className="btn-ghost py-1 text-[11px]"
                >
                  <Plus className="h-3 w-3" /> {pick(uiLang, 'Garis (y = a + bx)', 'Line (Slope-Intercept)')}
                </button>
                <button
                  type="button"
                  disabled={graph.curves.length >= 12}
                  onClick={() =>
                    updateGraph((g) => ({
                      ...g,
                      curves: [
                        ...g.curves,
                        {
                          id: uid('c'),
                          kind: 'line',
                          mode: 'endpoints',
                          x1: g.axes.xMin,
                          y1: Math.round((g.axes.yMin + g.axes.yMax) * 0.5),
                          x2: g.axes.xMax,
                          y2: Math.round((g.axes.yMin + g.axes.yMax) * 0.5),
                          label: 'P_c',
                          color: 'red',
                          dashed: true,
                          labelPosition: 'end',
                        },
                      ],
                    }))
                  }
                  className="btn-ghost py-1 text-[11px]"
                >
                  <Plus className="h-3 w-3" /> {pick(uiLang, 'Segmen / Vertikal / Horizontal', 'Segment / Vert / Horiz')}
                </button>
                <button
                  type="button"
                  disabled={graph.curves.length >= 12}
                  onClick={() =>
                    updateGraph((g) => ({
                      ...g,
                      curves: [
                        ...g.curves,
                        {
                          id: uid('c'),
                          kind: 'quadratic',
                          p0: { x: g.axes.xMin + (g.axes.xMax - g.axes.xMin) * 0.1, y: g.axes.yMin + (g.axes.yMax - g.axes.yMin) * 0.7 },
                          p1: { x: g.axes.xMin + (g.axes.xMax - g.axes.xMin) * 0.45, y: g.axes.yMin + (g.axes.yMax - g.axes.yMin) * 0.15 },
                          p2: { x: g.axes.xMin + (g.axes.xMax - g.axes.xMin) * 0.85, y: g.axes.yMin + (g.axes.yMax - g.axes.yMin) * 0.8 },
                          label: 'MC',
                          color: 'sage',
                          dashed: false,
                          labelPosition: 'end',
                        },
                      ],
                    }))
                  }
                  className="btn-ghost py-1 text-[11px]"
                >
                  <Plus className="h-3 w-3" /> {pick(uiLang, 'Kurva Kuadratik', 'Quadratic Curve')}
                </button>
                <button
                  type="button"
                  disabled={graph.curves.length >= 12}
                  onClick={() =>
                    updateGraph((g) => ({
                      ...g,
                      curves: [
                        ...g.curves,
                        {
                          id: uid('c'),
                          kind: 'hyperbola',
                          k: Math.round(((g.axes.xMax - g.axes.xMin) * (g.axes.yMax - g.axes.yMin)) * 0.16),
                          h: g.axes.xMin,
                          v: g.axes.yMin,
                          label: 'IC',
                          color: 'slate',
                          dashed: false,
                          labelPosition: 'end',
                        },
                      ],
                    }))
                  }
                  className="btn-ghost py-1 text-[11px]"
                >
                  <Plus className="h-3 w-3" /> {pick(uiLang, 'Hiperbola', 'Hyperbola')}
                </button>
              </div>

              {graph.curves.map((curve, idx) => {
                const replaceCurve = (nextCurve: GraphCurve) =>
                  updateGraph((g) => ({
                    ...g,
                    curves: g.curves.map((c, i) => (i === idx ? nextCurve : c)),
                  }));
                return (
                  <div
                    key={curve.id}
                    className="space-y-2 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] p-2.5"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={curve.label}
                        onChange={(e) => replaceCurve({ ...curve, label: e.target.value })}
                        placeholder="Label"
                        className="input mono w-24 py-1 text-xs"
                      />
                      <select
                        value={curve.color}
                        onChange={(e) => replaceCurve({ ...curve, color: e.target.value as GraphColorToken })}
                        className="input w-24 py-1 text-xs"
                      >
                        {COLOR_OPTIONS.map((c) => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                      </select>
                      <label className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)]">
                        <input
                          type="checkbox"
                          checked={curve.dashed}
                          onChange={(e) => replaceCurve({ ...curve, dashed: e.target.checked })}
                        />
                        {pick(uiLang, 'Putus-putus', 'Dashed')}
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          updateGraph((g) => ({
                            ...g,
                            curves: g.curves.filter((_, i) => i !== idx),
                          }))
                        }
                        aria-label="Delete curve"
                        className="ml-auto text-[var(--text-muted)] hover:text-[var(--accent-crimson)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>

                    {curve.kind === 'line' && curve.mode === 'slope_intercept' && (
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="label">Intercept</label>
                          <input
                            type="number"
                            step="0.5"
                            value={curve.intercept}
                            onChange={(e) => replaceCurve({ ...curve, intercept: Number(e.target.value) || 0 })}
                            className="input mono py-1 text-xs"
                          />
                        </div>
                        <div>
                          <label className="label">Slope</label>
                          <input
                            type="number"
                            step="0.1"
                            value={curve.slope}
                            onChange={(e) => replaceCurve({ ...curve, slope: Number(e.target.value) || 0 })}
                            className="input mono py-1 text-xs"
                          />
                        </div>
                      </div>
                    )}

                    {curve.kind === 'line' && curve.mode === 'endpoints' && (
                      <div className="grid grid-cols-4 gap-2">
                        {(['x1', 'y1', 'x2', 'y2'] as const).map((field) => (
                          <div key={field}>
                            <label className="label">{field}</label>
                            <input
                              type="number"
                              value={curve[field]}
                              onChange={(e) => replaceCurve({ ...curve, [field]: Number(e.target.value) || 0 })}
                              className="input mono py-1 text-xs"
                            />
                          </div>
                        ))}
                      </div>
                    )}

                    {curve.kind === 'quadratic' && (
                      <div className="grid grid-cols-3 gap-2">
                        {(['p0', 'p1', 'p2'] as const).map((ptKey) => (
                          <div key={ptKey} className="grid grid-cols-2 gap-1">
                            <input
                              type="number"
                              aria-label={`${ptKey}.x`}
                              value={curve[ptKey].x}
                              onChange={(e) =>
                                replaceCurve({
                                  ...curve,
                                  [ptKey]: { ...curve[ptKey], x: Number(e.target.value) || 0 },
                                })
                              }
                              className="input mono py-1 text-xs"
                              placeholder={`${ptKey}.x`}
                            />
                            <input
                              type="number"
                              aria-label={`${ptKey}.y`}
                              value={curve[ptKey].y}
                              onChange={(e) =>
                                replaceCurve({
                                  ...curve,
                                  [ptKey]: { ...curve[ptKey], y: Number(e.target.value) || 0 },
                                })
                              }
                              className="input mono py-1 text-xs"
                              placeholder={`${ptKey}.y`}
                            />
                          </div>
                        ))}
                      </div>
                    )}

                    {curve.kind === 'hyperbola' && (
                      <div className="grid grid-cols-3 gap-2">
                        {(['k', 'h', 'v'] as const).map((field) => (
                          <div key={field}>
                            <label className="label">{field}</label>
                            <input
                              type="number"
                              value={curve[field]}
                              onChange={(e) => replaceCurve({ ...curve, [field]: Number(e.target.value) || 0 })}
                              className="input mono py-1 text-xs"
                            />
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}

          {/* Points Editor + 1-Click Snap to Intersection */}
          {activeTab === 'points' && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center gap-2 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] p-2.5">
                <button
                  type="button"
                  disabled={graph.points.length >= 12}
                  onClick={() =>
                    updateGraph((g) => ({
                      ...g,
                      points: [
                        ...g.points,
                        {
                          id: uid('p'),
                          x: Math.round((g.axes.xMin + g.axes.xMax) * 0.5),
                          y: Math.round((g.axes.yMin + g.axes.yMax) * 0.5),
                          label: `P${g.points.length + 1}`,
                          dropLineX: true,
                          dropLineY: true,
                          color: 'gold',
                        },
                      ],
                    }))
                  }
                  className="btn-ghost py-1 text-[11px]"
                >
                  <Plus className="h-3 w-3" /> {pick(uiLang, 'Tambah Titik', 'Add Point')}
                </button>

                {graph.curves.length >= 2 && (
                  <div className="flex flex-wrap items-center gap-1.5 border-l border-[var(--border-hairline)] pl-2">
                    <select
                      value={snapA}
                      onChange={(e) => setSnapA(e.target.value)}
                      className="input w-24 py-1 text-[11px]"
                      aria-label="Curve A"
                    >
                      <option value="">{pick(uiLang, 'Kurva A', 'Curve A')}</option>
                      {graph.curves.map((c) => (
                        <option key={c.id} value={c.id}>{c.label || c.id}</option>
                      ))}
                    </select>
                    <select
                      value={snapB}
                      onChange={(e) => setSnapB(e.target.value)}
                      className="input w-24 py-1 text-[11px]"
                      aria-label="Curve B"
                    >
                      <option value="">{pick(uiLang, 'Kurva B', 'Curve B')}</option>
                      {graph.curves.map((c) => (
                        <option key={c.id} value={c.id}>{c.label || c.id}</option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={handleSnapIntersection}
                      className="btn-ghost py-1 text-[11px] text-[var(--accent-primary)]"
                    >
                      <Crosshair className="h-3 w-3" />
                      <span>{pick(uiLang, 'Tempel ke Perpotongan', 'Snap to Intersection')}</span>
                    </button>
                  </div>
                )}
              </div>
              {snapError && <p className="text-[11px] text-[var(--accent-crimson)]">{snapError}</p>}

              {graph.points.map((pt, idx) => {
                const replacePt = (nextPt: GraphPoint) =>
                  updateGraph((g) => ({
                    ...g,
                    points: g.points.map((p, i) => (i === idx ? nextPt : p)),
                  }));
                return (
                  <div
                    key={pt.id}
                    className="grid grid-cols-2 items-center gap-2 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] p-2.5 sm:grid-cols-6"
                  >
                    <input
                      type="text"
                      value={pt.label}
                      onChange={(e) => replacePt({ ...pt, label: e.target.value })}
                      placeholder="Label"
                      className="input mono py-1 text-xs"
                    />
                    <input
                      type="number"
                      step="0.5"
                      value={pt.x}
                      onChange={(e) => replacePt({ ...pt, x: Number(e.target.value) || 0 })}
                      className="input mono py-1 text-xs"
                      aria-label="x"
                    />
                    <input
                      type="number"
                      step="0.5"
                      value={pt.y}
                      onChange={(e) => replacePt({ ...pt, y: Number(e.target.value) || 0 })}
                      className="input mono py-1 text-xs"
                      aria-label="y"
                    />
                    <label className="inline-flex items-center gap-1 text-[11px]">
                      <input
                        type="checkbox"
                        checked={pt.dropLineX}
                        onChange={(e) => replacePt({ ...pt, dropLineX: e.target.checked })}
                      />
                      Drop X
                    </label>
                    <label className="inline-flex items-center gap-1 text-[11px]">
                      <input
                        type="checkbox"
                        checked={pt.dropLineY}
                        onChange={(e) => replacePt({ ...pt, dropLineY: e.target.checked })}
                      />
                      Drop Y
                    </label>
                    <button
                      type="button"
                      onClick={() =>
                        updateGraph((g) => ({
                          ...g,
                          points: g.points.filter((_, i) => i !== idx),
                        }))
                      }
                      aria-label="Delete point"
                      className="justify-self-end text-[var(--text-muted)] hover:text-[var(--accent-crimson)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* Regions Editor */}
          {activeTab === 'regions' && (
            <div className="space-y-2.5">
              <button
                type="button"
                disabled={graph.regions.length >= 8}
                onClick={() =>
                  updateGraph((g) => ({
                    ...g,
                    regions: [
                      ...g.regions,
                      {
                        id: uid('r'),
                        label: 'DWL',
                        vertices: [
                          { x: g.axes.xMin + (g.axes.xMax - g.axes.xMin) * 0.3, y: g.axes.yMin + (g.axes.yMax - g.axes.yMin) * 0.6 },
                          { x: g.axes.xMin + (g.axes.xMax - g.axes.xMin) * 0.5, y: g.axes.yMin + (g.axes.yMax - g.axes.yMin) * 0.5 },
                          { x: g.axes.xMin + (g.axes.xMax - g.axes.xMin) * 0.3, y: g.axes.yMin + (g.axes.yMax - g.axes.yMin) * 0.4 },
                        ],
                        color: 'red',
                        opacity: 0.22,
                      },
                    ],
                  }))
                }
                className="btn-ghost py-1 text-[11px]"
              >
                <Plus className="h-3 w-3" /> {pick(uiLang, 'Tambah Area Arsiran', 'Add Shaded Region')}
              </button>

              {graph.regions.map((reg, idx) => {
                const replaceReg = (nextReg: GraphRegion) =>
                  updateGraph((g) => ({
                    ...g,
                    regions: g.regions.map((r, i) => (i === idx ? nextReg : r)),
                  }));
                const verticesStr = reg.vertices.map((v) => `${v.x},${v.y}`).join('; ');
                return (
                  <div
                    key={reg.id}
                    className="space-y-2 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] p-2.5"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={reg.label}
                        onChange={(e) => replaceReg({ ...reg, label: e.target.value })}
                        placeholder="Label"
                        className="input mono w-24 py-1 text-xs"
                      />
                      <select
                        value={reg.color}
                        onChange={(e) => replaceReg({ ...reg, color: e.target.value as GraphRegionColorToken })}
                        className="input w-24 py-1 text-xs"
                      >
                        {REGION_COLORS.map((c) => (
                          <option key={c} value={c}>{c}</option>
                        ))}
                      </select>
                      <button
                        type="button"
                        onClick={() =>
                          updateGraph((g) => ({
                            ...g,
                            regions: g.regions.filter((_, i) => i !== idx),
                          }))
                        }
                        aria-label="Delete region"
                        className="ml-auto text-[var(--text-muted)] hover:text-[var(--accent-crimson)]"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <div>
                      <label className="label">{pick(uiLang, 'Titik Sudut (x,y; x,y; ...)', 'Vertices (x,y; x,y; ...)')}</label>
                      <input
                        type="text"
                        defaultValue={verticesStr}
                        onBlur={(e) => {
                          const parsed = e.target.value
                            .split(';')
                            .map((pair) => pair.trim().split(',').map((s) => Number(s.trim())))
                            .filter((nums) => nums.length === 2 && Number.isFinite(nums[0]) && Number.isFinite(nums[1]))
                            .map(([x, y]) => ({ x, y }));
                          if (parsed.length >= 3) {
                            replaceReg({ ...reg, vertices: parsed });
                          }
                        }}
                        className="input mono py-1 text-xs"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Annotations Editor */}
          {activeTab === 'annotations' && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  disabled={graph.annotations.length >= 8}
                  onClick={() =>
                    updateGraph((g) => ({
                      ...g,
                      annotations: [
                        ...g.annotations,
                        {
                          id: uid('a'),
                          kind: 'text',
                          x: Math.round((g.axes.xMin + g.axes.xMax) * 0.5),
                          y: Math.round((g.axes.yMin + g.axes.yMax) * 0.8),
                          text: 'Note',
                          color: 'gold',
                        },
                      ],
                    }))
                  }
                  className="btn-ghost py-1 text-[11px]"
                >
                  <Plus className="h-3 w-3" /> {pick(uiLang, 'Tambah Teks', 'Add Text')}
                </button>
                <button
                  type="button"
                  disabled={graph.annotations.length >= 8}
                  onClick={() =>
                    updateGraph((g) => ({
                      ...g,
                      annotations: [
                        ...g.annotations,
                        {
                          id: uid('a'),
                          kind: 'arrow',
                          from: { x: Math.round((g.axes.xMin + g.axes.xMax) * 0.35), y: Math.round((g.axes.yMin + g.axes.yMax) * 0.65) },
                          to: { x: Math.round((g.axes.xMin + g.axes.xMax) * 0.6), y: Math.round((g.axes.yMin + g.axes.yMax) * 0.65) },
                          label: 'Shift',
                          color: 'gold',
                        },
                      ],
                    }))
                  }
                  className="btn-ghost py-1 text-[11px]"
                >
                  <Plus className="h-3 w-3" /> {pick(uiLang, 'Tambah Panah', 'Add Arrow')}
                </button>
              </div>

              {graph.annotations.map((ann, idx) => {
                const replaceAnn = (nextAnn: GraphAnnotation) =>
                  updateGraph((g) => ({
                    ...g,
                    annotations: g.annotations.map((a, i) => (i === idx ? nextAnn : a)),
                  }));
                return (
                  <div
                    key={ann.id}
                    className="flex flex-wrap items-center gap-2 rounded-[2px] border border-[var(--border-hairline)] bg-[var(--surface-card)] p-2.5"
                  >
                    {ann.kind === 'text' ? (
                      <>
                        <input
                          type="text"
                          value={ann.text ?? ''}
                          onChange={(e) => replaceAnn({ ...ann, text: e.target.value })}
                          className="input w-32 py-1 text-xs"
                        />
                        <input
                          type="number"
                          value={ann.x ?? 0}
                          onChange={(e) => replaceAnn({ ...ann, x: Number(e.target.value) || 0 })}
                          className="input mono w-16 py-1 text-xs"
                          aria-label="x"
                        />
                        <input
                          type="number"
                          value={ann.y ?? 0}
                          onChange={(e) => replaceAnn({ ...ann, y: Number(e.target.value) || 0 })}
                          className="input mono w-16 py-1 text-xs"
                          aria-label="y"
                        />
                      </>
                    ) : (
                      <>
                        <input
                          type="text"
                          value={ann.label ?? ''}
                          onChange={(e) => replaceAnn({ ...ann, label: e.target.value })}
                          placeholder="Label"
                          className="input w-24 py-1 text-xs"
                        />
                        <input
                          type="number"
                          value={ann.from?.x ?? 0}
                          onChange={(e) =>
                            replaceAnn({ ...ann, from: { x: Number(e.target.value) || 0, y: ann.from?.y ?? 0 } })
                          }
                          className="input mono w-14 py-1 text-xs"
                          aria-label="from.x"
                        />
                        <input
                          type="number"
                          value={ann.from?.y ?? 0}
                          onChange={(e) =>
                            replaceAnn({ ...ann, from: { x: ann.from?.x ?? 0, y: Number(e.target.value) || 0 } })
                          }
                          className="input mono w-14 py-1 text-xs"
                          aria-label="from.y"
                        />
                        <input
                          type="number"
                          value={ann.to?.x ?? 0}
                          onChange={(e) =>
                            replaceAnn({ ...ann, to: { x: Number(e.target.value) || 0, y: ann.to?.y ?? 0 } })
                          }
                          className="input mono w-14 py-1 text-xs"
                          aria-label="to.x"
                        />
                        <input
                          type="number"
                          value={ann.to?.y ?? 0}
                          onChange={(e) =>
                            replaceAnn({ ...ann, to: { x: ann.to?.x ?? 0, y: Number(e.target.value) || 0 } })
                          }
                          className="input mono w-14 py-1 text-xs"
                          aria-label="to.y"
                        />
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        updateGraph((g) => ({
                          ...g,
                          annotations: g.annotations.filter((_, i) => i !== idx),
                        }))
                      }
                      aria-label="Delete annotation"
                      className="ml-auto text-[var(--text-muted)] hover:text-[var(--accent-crimson)]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
