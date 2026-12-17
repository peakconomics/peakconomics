'use client';

import React from 'react';
import { pick } from '@/lib/i18n/dictionary';
import {
  defaultDiagramConfig,
  type EconDiagramConfig,
  type EconModelKind,
} from '@/lib/econ-models';
import type { UiLanguage } from '@/lib/types';
import { EditorialSelect, type EditorialSelectOption } from '@/components/ui/EditorialSelect';

interface DiagramConfigEditorProps {
  value: EconDiagramConfig | null;
  onChange: (next: EconDiagramConfig | null) => void;
  editLang: UiLanguage;
  uiLang: UiLanguage;
  toggleLabel: string;
}

const MODEL_OPTIONS: EditorialSelectOption<EconModelKind>[] = [
  { value: 'supply-demand', label: 'Supply & Demand + Excise Tax' },
  { value: 'ad-as', label: 'AD–SRAS–LRAS Equilibrium' },
  { value: 'is-lm', label: 'IS–LM Policy Model' },
  { value: 'monopoly', label: 'Monopoly vs. Competitive' },
  { value: 'ppf', label: 'Production Possibility Frontier (PPF)' },
  { value: 'trade-tariff', label: 'International Trade & Tariff' },
  { value: 'phillips-curve', label: 'Phillips Curve (SRPC & LRPC)' },
  { value: 'lorenz-gini', label: 'Lorenz Curve & Gini Coefficient' },
];

export function DiagramConfigEditor({
  value,
  onChange,
  editLang,
  uiLang,
  toggleLabel,
}: DiagramConfigEditorProps) {
  return (
    <div className="space-y-3 rounded-[2px] border border-line bg-canvas p-3.5 text-xs">
      <label className="flex cursor-pointer items-center gap-2 font-medium text-fg">
        <input
          type="checkbox"
          checked={Boolean(value)}
          onChange={(e) => onChange(e.target.checked ? defaultDiagramConfig('supply-demand') : null)}
        />
        <span>{toggleLabel}</span>
      </label>

      {value && (
        <div className="space-y-3 pt-1">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="label">{pick(uiLang, 'Diagram Ekonomi Interaktif (8 Model)', 'Interactive Economics Diagrams (8 Models)')}</label>
              <EditorialSelect
                value={value.model}
                options={MODEL_OPTIONS}
                onChange={(nextModel) => {
                  const nextDef = defaultDiagramConfig(nextModel);
                  onChange({
                    ...nextDef,
                    titleId: value.titleId,
                    titleEn: value.titleEn,
                    captionId: value.captionId,
                    captionEn: value.captionEn,
                  });
                }}
              />
            </div>

            <div>
              <label className="label">
                {pick(uiLang, `Judul Kustom (${editLang.toUpperCase()})`, `Custom Title (${editLang.toUpperCase()})`)}
              </label>
              <input
                type="text"
                value={(editLang === 'id' ? value.titleId : value.titleEn) ?? ''}
                onChange={(e) =>
                  onChange({
                    ...value,
                    [editLang === 'id' ? 'titleId' : 'titleEn']: e.target.value,
                  })
                }
                placeholder={pick(uiLang, 'Opsional…', 'Optional…')}
                className="input text-xs"
              />
            </div>
          </div>

          <div>
            <label className="label">
              {pick(uiLang, `Keterangan (${editLang.toUpperCase()})`, `Caption (${editLang.toUpperCase()})`)}
            </label>
            <input
              type="text"
              value={(editLang === 'id' ? value.captionId : value.captionEn) ?? ''}
              onChange={(e) =>
                onChange({
                  ...value,
                  [editLang === 'id' ? 'captionId' : 'captionEn']: e.target.value,
                })
              }
              placeholder={pick(uiLang, 'Catatan singkat untuk siswa…', 'Short takeaway note…')}
              className="input text-xs"
            />
          </div>

          {/* Model-Specific Parameters */}
          {value.model === 'supply-demand' && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              <div>
                <label className="label">a0 (Dem)</label>
                <input type="number" value={value.a0} onChange={(e) => onChange({ ...value, a0: Number(e.target.value) || 100 })} className="input mono text-xs" />
              </div>
              <div>
                <label className="label">b (Slope)</label>
                <input type="number" step="0.1" min="0.1" value={value.b} onChange={(e) => onChange({ ...value, b: Math.max(0.1, Number(e.target.value) || 1) })} className="input mono text-xs" />
              </div>
              <div>
                <label className="label">c0 (Sup)</label>
                <input type="number" value={value.c0} onChange={(e) => onChange({ ...value, c0: Number(e.target.value) || 10 })} className="input mono text-xs" />
              </div>
              <div>
                <label className="label">d (Slope)</label>
                <input type="number" step="0.1" min="0.1" value={value.d} onChange={(e) => onChange({ ...value, d: Math.max(0.1, Number(e.target.value) || 0.8) })} className="input mono text-xs" />
              </div>
              <div>
                <label className="label">Tax t</label>
                <input type="number" min="0" value={value.initialTax ?? 0} onChange={(e) => onChange({ ...value, initialTax: Math.max(0, Number(e.target.value) || 0) })} className="input mono text-xs" />
              </div>
            </div>
          )}

          {value.model === 'ad-as' && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
              <div>
                <label className="label">Yp (LRAS)</label>
                <input type="number" min="20" value={value.yp} onChange={(e) => onChange({ ...value, yp: Math.max(20, Number(e.target.value) || 100) })} className="input mono text-xs" />
              </div>
              <div>
                <label className="label">a0 (AD)</label>
                <input type="number" value={value.a0} onChange={(e) => onChange({ ...value, a0: Number(e.target.value) || 200 })} className="input mono text-xs" />
              </div>
              <div>
                <label className="label">c0 (SRAS)</label>
                <input type="number" value={value.c0} onChange={(e) => onChange({ ...value, c0: Number(e.target.value) || 20 })} className="input mono text-xs" />
              </div>
              <div>
                <label className="label">Init ΔAD</label>
                <input type="number" value={value.initialDeltaAD ?? 0} onChange={(e) => onChange({ ...value, initialDeltaAD: Number(e.target.value) || 0 })} className="input mono text-xs" />
              </div>
              <div>
                <label className="label">Init ΔSRAS</label>
                <input type="number" value={value.initialDeltaSRAS ?? 0} onChange={(e) => onChange({ ...value, initialDeltaSRAS: Number(e.target.value) || 0 })} className="input mono text-xs" />
              </div>
            </div>
          )}

          {value.model === 'is-lm' && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div>
                <label className="label">a0 (IS)</label>
                <input type="number" step="0.5" value={value.a0} onChange={(e) => onChange({ ...value, a0: Number(e.target.value) || 12 })} className="input mono text-xs" />
              </div>
              <div>
                <label className="label">c0 (LM)</label>
                <input type="number" step="0.5" value={value.c0} onChange={(e) => onChange({ ...value, c0: Number(e.target.value) || 1 })} className="input mono text-xs" />
              </div>
              <div>
                <label className="label">Init ΔG</label>
                <input type="number" step="0.5" value={value.initialDeltaG ?? 0} onChange={(e) => onChange({ ...value, initialDeltaG: Number(e.target.value) || 0 })} className="input mono text-xs" />
              </div>
              <div>
                <label className="label">Init ΔM</label>
                <input type="number" step="0.5" value={value.initialDeltaM ?? 0} onChange={(e) => onChange({ ...value, initialDeltaM: Number(e.target.value) || 0 })} className="input mono text-xs" />
              </div>
            </div>
          )}

          {value.model === 'monopoly' && (
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="label">a (Demand)</label>
                <input type="number" value={value.a} onChange={(e) => onChange({ ...value, a: Number(e.target.value) || 100 })} className="input mono text-xs" />
              </div>
              <div>
                <label className="label">b (Slope)</label>
                <input type="number" step="0.1" min="0.1" value={value.b} onChange={(e) => onChange({ ...value, b: Math.max(0.1, Number(e.target.value) || 1) })} className="input mono text-xs" />
              </div>
              <div>
                <label className="label">MC (c)</label>
                <input type="number" min="0" value={value.c} onChange={(e) => onChange({ ...value, c: Math.max(0, Number(e.target.value) || 20) })} className="input mono text-xs" />
              </div>
            </div>
          )}

          {value.model === 'ppf' && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <div>
                <label className="label">Max Good X</label>
                <input type="number" min="20" value={value.xMax} onChange={(e) => onChange({ ...value, xMax: Math.max(20, Number(e.target.value) || 100) })} className="input mono text-xs" />
              </div>
              <div>
                <label className="label">Max Good Y</label>
                <input type="number" min="20" value={value.yMax} onChange={(e) => onChange({ ...value, yMax: Math.max(20, Number(e.target.value) || 100) })} className="input mono text-xs" />
              </div>
              <div>
                <label className="label">Curvature (γ)</label>
                <input type="number" step="0.2" min="1" max="4" value={value.curvature} onChange={(e) => onChange({ ...value, curvature: Math.min(4, Math.max(1, Number(e.target.value) || 2)) })} className="input mono text-xs" />
              </div>
            </div>
          )}

          {value.model === 'trade-tariff' && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              <div>
                <label className="label">a0 (Dem)</label>
                <input type="number" value={value.a0} onChange={(e) => onChange({ ...value, a0: Number(e.target.value) || 100 })} className="input mono text-xs" />
              </div>
              <div>
                <label className="label">c0 (Sup)</label>
                <input type="number" value={value.c0} onChange={(e) => onChange({ ...value, c0: Number(e.target.value) || 10 })} className="input mono text-xs" />
              </div>
              <div>
                <label className="label">World Pw</label>
                <input type="number" min="0" value={value.worldPrice} onChange={(e) => onChange({ ...value, worldPrice: Math.max(0, Number(e.target.value) || 30) })} className="input mono text-xs" />
              </div>
              <div>
                <label className="label">Tariff t</label>
                <input type="number" min="0" value={value.initialTariff ?? 0} onChange={(e) => onChange({ ...value, initialTariff: Math.max(0, Number(e.target.value) || 0) })} className="input mono text-xs" />
              </div>
            </div>
          )}

          {value.model === 'phillips-curve' && (
            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="label">Natural uₙ (%)</label>
                <input type="number" step="0.5" min="1" max="10" value={value.un} onChange={(e) => onChange({ ...value, un: Math.max(1, Number(e.target.value) || 5) })} className="input mono text-xs" />
              </div>
              <div>
                <label className="label">Exp πᵉ (%)</label>
                <input type="number" step="0.5" value={value.expectedInflation} onChange={(e) => onChange({ ...value, expectedInflation: Number(e.target.value) || 3 })} className="input mono text-xs" />
              </div>
              <div>
                <label className="label">Slope β</label>
                <input type="number" step="0.1" min="0.1" value={value.slope} onChange={(e) => onChange({ ...value, slope: Math.max(0.1, Number(e.target.value) || 0.8) })} className="input mono text-xs" />
              </div>
            </div>
          )}

          {value.model === 'lorenz-gini' && (
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="label">Exponent α (1–8)</label>
                <input type="number" step="0.1" min="1" max="8" value={value.alpha} onChange={(e) => onChange({ ...value, alpha: Math.min(8, Math.max(1, Number(e.target.value) || 2.4)) })} className="input mono text-xs" />
              </div>
              <div>
                <label className="label">Init Redistribution</label>
                <input type="number" step="0.1" min="-1.4" max="1.4" value={value.initialRedistribution ?? 0} onChange={(e) => onChange({ ...value, initialRedistribution: Number(e.target.value) || 0 })} className="input mono text-xs" />
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
