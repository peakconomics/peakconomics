'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import { ArrowLeft, Plus, ShieldCheck, Trash2 } from 'lucide-react';
import { useAuth } from '@/contexts/AuthContext';
import { STANDARD_ACCOUNTS } from '@/lib/grading/engine';
import { ALL_DOMAINS, domainLabel, pick, t } from '@/lib/i18n/dictionary';
import { defaultAnswerKey, derivePublicSpec, validateAnswerKey } from '@/lib/problemSpec';
import type {
  AnswerKey,
  EconomicsDomain,
  OsnLevel,
  Problem,
  ProblemFormat,
  ProblemReview,
  ProblemStatus,
  UiLanguage,
} from '@/lib/types';
import { Container, ErrorNote, Loading, LoginPrompt, Panel } from '@/components/ui/Primitives';
import { MarkdownMath } from '@/components/ui/MarkdownMath';

export default function SetterEditorPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const { supabase, status, user, isAdmin, isReviewer, uiLang } = useAuth();

  const [loading, setLoading] = useState(true);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [problem, setProblem] = useState<Problem | null>(null);
  const [answerKey, setAnswerKey] = useState<AnswerKey>(defaultAnswerKey('NUMERIC'));
  const [reviews, setReviews] = useState<ProblemReview[]>([]);
  const [editLang, setEditLang] = useState<UiLanguage>('id');
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [saveErr, setSaveErr] = useState<string | null>(null);

  useEffect(() => {
    if (!supabase || !user) return;
    let active = true;
    (async () => {
      setLoading(true);
      const [pRes, kRes, rRes] = await Promise.all([
        supabase.from('problems').select('*').eq('id', params.id).maybeSingle(),
        supabase.from('problem_keys').select('answer_key').eq('problem_id', params.id).maybeSingle(),
        supabase
          .from('problem_reviews')
          .select('*')
          .eq('problem_id', params.id)
          .order('created_at', { ascending: false }),
      ]);
      if (!active) return;
      if (pRes.error || !pRes.data) {
        setLoadErr(pRes.error?.message || 'Problem not found.');
      } else {
        const p = pRes.data as Problem;
        setProblem(p);
        setAnswerKey((kRes.data?.answer_key as AnswerKey | undefined) ?? defaultAnswerKey(p.format));
        setReviews((rRes.data ?? []) as ProblemReview[]);
      }
      setLoading(false);
    })();
    return () => {
      active = false;
    };
  }, [supabase, user?.id, params.id]);

  if (status !== 'authed') {
    return (
      <Container>
        <Panel>
          <LoginPrompt />
        </Panel>
      </Container>
    );
  }
  if (loading) return <Container><Loading /></Container>;
  if (loadErr || !problem) return <Container><ErrorNote message={loadErr || 'Not found'} /></Container>;

  const curStatement = problem.statements[editLang] ?? { title: '', body: '' };
  const curEditorial = problem.editorials[editLang] ?? '';

  const updateStatement = (patch: Partial<{ title: string; body: string }>) => {
    setProblem((prev) =>
      prev
        ? {
            ...prev,
            statements: {
              ...prev.statements,
              [editLang]: { ...(prev.statements[editLang] ?? { title: '', body: '' }), ...patch },
            },
          }
        : prev
    );
  };

  const persist = async (targetStatus: ProblemStatus) => {
    if (!supabase || !problem) return;
    setSaveErr(null);
    setNotice(null);

    if (targetStatus === 'in_review' || targetStatus === 'published') {
      const hasStmt = Boolean(problem.statements.id?.body?.trim() || problem.statements.en?.body?.trim());
      const hasEd = Boolean(problem.editorials.id?.trim() || problem.editorials.en?.trim());
      const keyErrs = validateAnswerKey(answerKey);
      if (!hasStmt) {
        setSaveErr(pick(uiLang, 'Pernyataan soal (ID atau EN) wajib diisi.', 'Statement (ID or EN) is required.'));
        return;
      }
      if (!hasEd) {
        setSaveErr(pick(uiLang, 'Pembahasan resmi wajib diisi sebelum mengajukan/menerbitkan.', 'An official editorial is required before submitting or publishing.'));
        return;
      }
      if (keyErrs.length > 0) {
        setSaveErr(keyErrs.join(' '));
        return;
      }
    }

    setSaving(true);
    const effectiveSource = isAdmin ? (problem.problem_source ?? 'community') : 'community';
    const { error: pErr } = await supabase
      .from('problems')
      .update({
        code: problem.code.trim().toUpperCase(),
        domain: problem.domain,
        tags: problem.tags,
        format: problem.format,
        osn_level: problem.osn_level,
        rating: problem.rating,
        points: problem.points,
        suggested_minutes: problem.suggested_minutes,
        source: problem.source,
        statements: problem.statements,
        editorials: problem.editorials,
        public_spec: derivePublicSpec(answerKey),
        problem_source: effectiveSource,
        status: targetStatus,
      })
      .eq('id', problem.id);

    if (pErr) {
      setSaveErr(pErr.message);
      setSaving(false);
      return;
    }

    const { error: kErr } = await supabase
      .from('problem_keys')
      .upsert({ problem_id: problem.id, answer_key: answerKey }, { onConflict: 'problem_id' });

    setSaving(false);
    if (kErr) {
      setSaveErr(kErr.message);
      return;
    }

    setProblem((prev) => (prev ? { ...prev, status: targetStatus } : prev));
    if (targetStatus === 'published') {
      router.push(`/problems/${problem.code.trim().toUpperCase()}`);
    } else if (targetStatus === 'in_review') {
      router.push('/setter');
    } else {
      setNotice(pick(uiLang, 'Draf tersimpan.', 'Draft saved.'));
    }
  };

  return (
    <Container className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link href="/setter" className="inline-flex items-center gap-1 text-xs text-muted hover:text-fg">
            <ArrowLeft className="h-3.5 w-3.5" />
            <span>{t(uiLang, 'setter_studio')}</span>
          </Link>
          <span className="mono text-sm font-bold text-link">{problem.code}</span>
          <span className="mono text-xs text-muted">({problem.status})</span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => void persist('draft')} disabled={saving} className="btn-ghost text-xs">
            {pick(uiLang, 'Simpan Draf', 'Save Draft')}
          </button>
          <button type="button" onClick={() => void persist('in_review')} disabled={saving} className="btn-ghost text-xs">
            {pick(uiLang, 'Ajukan Review', 'Submit for Review')}
          </button>
          {isReviewer && (
            <button type="button" onClick={() => void persist('published')} disabled={saving} className="btn text-xs">
              {pick(uiLang, 'Terbitkan Langsung', 'Publish Now')}
            </button>
          )}
        </div>
      </div>

      {saveErr && <ErrorNote message={saveErr} />}
      {notice && (
        <div className="rounded-md border border-ac/40 bg-ac/10 px-3 py-2 text-xs text-ac">{notice}</div>
      )}

      {reviews.length > 0 && (
        <Panel title={pick(uiLang, 'Catatan Reviewer', 'Reviewer Feedback')}>
          <div className="divide-y divide-line/60 text-xs">
            {reviews.map((r) => (
              <div key={r.id} className="px-4 py-2.5">
                <span className="mono font-semibold text-pr">{r.decision}</span>: {r.note}
              </div>
            ))}
          </div>
        </Panel>
      )}

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Editor */}
        <section className="card space-y-4 p-5 lg:col-span-7">
          {isAdmin && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-ac/30 bg-ac/5 px-3.5 py-2.5">
              <div className="flex items-center gap-2">
                <ShieldCheck className="h-4 w-4 text-ac" />
                <div>
                  <div className="text-xs font-semibold text-fg">
                    {pick(uiLang, 'Soal Resmi Peakconomics (Admin)', 'Official Problem (Admin Only)')}
                  </div>
                  <div className="text-[11px] text-muted">
                    {pick(
                      uiLang,
                      'Aktifkan untuk menandai sebagai Soal Resmi (prefix otomatis PKO-). Nonaktif = Soal Komunitas (PKC-).',
                      'Enable to publish under Official Problems (auto-prefix PKO-). Disabled = Community Problem (PKC-).'
                    )}
                  </div>
                </div>
              </div>
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-fg">
                <input
                  type="checkbox"
                  checked={(problem.problem_source ?? 'community') === 'official'}
                  onChange={(e) => {
                    const nextSource = e.target.checked ? 'official' : 'community';
                    let nextCode = problem.code;
                    if (nextSource === 'official' && /^PKC-/i.test(nextCode)) {
                      nextCode = nextCode.replace(/^PKC-/i, 'PKO-');
                    } else if (nextSource === 'community' && /^PKO-/i.test(nextCode)) {
                      nextCode = nextCode.replace(/^PKO-/i, 'PKC-');
                    }
                    setProblem({ ...problem, problem_source: nextSource, code: nextCode });
                  }}
                />
                <span className="mono">
                  {(problem.problem_source ?? 'community') === 'official' ? 'PKO · Official' : 'PKC · Community'}
                </span>
              </label>
            </div>
          )}

          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div>
              <label className="label">{t(uiLang, 'col_code')}</label>
              <input
                type="text"
                value={problem.code}
                onChange={(e) => setProblem({ ...problem, code: e.target.value.toUpperCase() })}
                className="input mono"
              />
            </div>
            <div>
              <label className="label">{t(uiLang, 'col_type')}</label>
              <select
                value={problem.format}
                onChange={(e) => {
                  const fmt = e.target.value as ProblemFormat;
                  setProblem({ ...problem, format: fmt });
                  setAnswerKey(defaultAnswerKey(fmt));
                }}
                className="input mono"
              >
                <option value="MCQ">MCQ</option>
                <option value="NUMERIC">NUMERIC</option>
                <option value="JOURNAL">JOURNAL</option>
                <option value="ESSAY">ESSAY</option>
              </select>
            </div>
            <div>
              <label className="label">{t(uiLang, 'col_level')}</label>
              <select
                value={problem.osn_level}
                onChange={(e) => setProblem({ ...problem, osn_level: e.target.value as OsnLevel })}
                className="input mono"
              >
                <option value="OSN-K">OSN-K</option>
                <option value="OSN-P">OSN-P</option>
                <option value="OSN-N">OSN-N</option>
                <option value="IEO">IEO</option>
              </select>
            </div>
            <div>
              <label className="label">{t(uiLang, 'col_rating')}</label>
              <input
                type="number"
                step={50}
                value={problem.rating}
                onChange={(e) => setProblem({ ...problem, rating: Number(e.target.value) || 1200 })}
                className="input mono"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <div>
              <label className="label">{t(uiLang, 'col_domain')}</label>
              <select
                value={problem.domain}
                onChange={(e) => setProblem({ ...problem, domain: e.target.value as EconomicsDomain })}
                className="input"
              >
                {ALL_DOMAINS.map((d) => (
                  <option key={d} value={d}>
                    {domainLabel(uiLang, d)}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="label">{pick(uiLang, 'Poin / Menit', 'Points / Min')}</label>
              <div className="flex gap-2">
                <input
                  type="number"
                  value={problem.points}
                  onChange={(e) => setProblem({ ...problem, points: Number(e.target.value) || 100 })}
                  className="input mono"
                />
                <input
                  type="number"
                  value={problem.suggested_minutes}
                  onChange={(e) => setProblem({ ...problem, suggested_minutes: Number(e.target.value) || 5 })}
                  className="input mono"
                />
              </div>
            </div>
            <div>
              <label className="label">Tags</label>
              <input
                type="text"
                value={problem.tags.join(', ')}
                onChange={(e) =>
                  setProblem({
                    ...problem,
                    tags: e.target.value
                      .split(',')
                      .map((s) => s.trim())
                      .filter(Boolean),
                  })
                }
                placeholder="elasticity, tax"
                className="input mono text-xs"
              />
            </div>
          </div>

          {/* Bilingual Statement & Editorial */}
          <div className="border-t border-line pt-4">
            <div className="mb-3 flex gap-1 border-b border-line">
              <button type="button" onClick={() => setEditLang('id')} className={`tab ${editLang === 'id' ? 'tab-active' : ''}`}>
                Bahasa Indonesia
              </button>
              <button type="button" onClick={() => setEditLang('en')} className={`tab ${editLang === 'en' ? 'tab-active' : ''}`}>
                English
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="label">{t(uiLang, 'col_title')}</label>
                <input
                  type="text"
                  value={curStatement.title}
                  onChange={(e) => updateStatement({ title: e.target.value })}
                  className="input"
                />
              </div>
              <div>
                <label className="label">{pick(uiLang, 'Pernyataan Soal (Markdown + $LaTeX$)', 'Statement (Markdown + $LaTeX$)')}</label>
                <textarea
                  rows={6}
                  value={curStatement.body}
                  onChange={(e) => updateStatement({ body: e.target.value })}
                  className="input mono text-xs"
                />
              </div>
              <div>
                <label className="label">{pick(uiLang, 'Pembahasan Resmi (Wajib)', 'Official Editorial (Required)')}</label>
                <textarea
                  rows={4}
                  value={curEditorial}
                  onChange={(e) =>
                    setProblem({
                      ...problem,
                      editorials: { ...problem.editorials, [editLang]: e.target.value },
                    })
                  }
                  className="input mono text-xs"
                />
              </div>
            </div>
          </div>

          {/* Format-Specific Answer Key Builder */}
          <div className="space-y-3 border-t border-line pt-4">
            <h2 className="font-serif text-sm font-bold text-fg">
              {pick(uiLang, 'Kunci Jawaban', 'Answer Key')} ({answerKey.format})
            </h2>

            {answerKey.format === 'NUMERIC' && (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div>
                  <label className="label">Expected</label>
                  <input
                    type="number"
                    step="any"
                    value={answerKey.expected}
                    onChange={(e) => setAnswerKey({ ...answerKey, expected: Number(e.target.value) || 0 })}
                    className="input mono"
                  />
                </div>
                <div>
                  <label className="label">Unit</label>
                  <input
                    type="text"
                    value={answerKey.unit}
                    onChange={(e) => setAnswerKey({ ...answerKey, unit: e.target.value })}
                    className="input mono"
                  />
                </div>
                <div>
                  <label className="label">Tolerance</label>
                  <input
                    type="number"
                    step="any"
                    value={answerKey.tolerance}
                    onChange={(e) => setAnswerKey({ ...answerKey, tolerance: Number(e.target.value) || 0 })}
                    className="input mono"
                  />
                </div>
                <div>
                  <label className="label">Mode</label>
                  <select
                    value={answerKey.toleranceMode}
                    onChange={(e) =>
                      setAnswerKey({ ...answerKey, toleranceMode: e.target.value as 'absolute' | 'percent' })
                    }
                    className="input"
                  >
                    <option value="absolute">Absolute</option>
                    <option value="percent">Percent (%)</option>
                  </select>
                </div>
              </div>
            )}

            {answerKey.format === 'MCQ' && (
              <div className="space-y-2">
                <label className="flex items-center gap-2 text-xs text-muted">
                  <input
                    type="checkbox"
                    checked={answerKey.multiSelect}
                    onChange={(e) => setAnswerKey({ ...answerKey, multiSelect: e.target.checked })}
                  />
                  <span>Multi-select</span>
                </label>

                {answerKey.options.map((opt, idx) => {
                  const correct = answerKey.correctOptionIds.includes(opt.id);
                  return (
                    <div key={opt.id} className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={correct}
                        onChange={() => {
                          const nextIds = correct
                            ? answerKey.correctOptionIds.filter((x) => x !== opt.id)
                            : answerKey.multiSelect
                              ? [...answerKey.correctOptionIds, opt.id]
                              : [opt.id];
                          setAnswerKey({ ...answerKey, correctOptionIds: nextIds });
                        }}
                      />
                      <span className="mono w-5 text-xs font-bold">{opt.id}</span>
                      <input
                        type="text"
                        value={editLang === 'id' ? opt.labelId : opt.labelEn}
                        onChange={(e) => {
                          const next = answerKey.options.map((o, i) =>
                            i === idx ? { ...o, [editLang === 'id' ? 'labelId' : 'labelEn']: e.target.value } : o
                          );
                          setAnswerKey({ ...answerKey, options: next });
                        }}
                        placeholder={`Option ${opt.id} (${editLang.toUpperCase()})`}
                        className="input text-xs"
                      />
                    </div>
                  );
                })}

                <button
                  type="button"
                  onClick={() => {
                    const nextId = String.fromCharCode(65 + answerKey.options.length);
                    setAnswerKey({
                      ...answerKey,
                      options: [...answerKey.options, { id: nextId, labelId: '', labelEn: '' }],
                    });
                  }}
                  className="btn-ghost py-1 text-xs"
                >
                  <Plus className="h-3.5 w-3.5" /> Add Option
                </button>
              </div>
            )}

            {answerKey.format === 'JOURNAL' && (
              <div className="space-y-2">
                {answerKey.expectedLines.map((line, idx) => (
                  <div key={idx} className="flex items-center gap-2">
                    <select
                      value={line.accountCode}
                      onChange={(e) => {
                        const next = answerKey.expectedLines.map((l, i) =>
                          i === idx ? { ...l, accountCode: e.target.value } : l
                        );
                        setAnswerKey({ ...answerKey, expectedLines: next });
                      }}
                      className="input mono text-xs"
                    >
                      {STANDARD_ACCOUNTS.map((a) => (
                        <option key={a.code} value={a.code}>
                          {a.code} · {uiLang === 'id' ? a.nameId : a.nameEn}
                        </option>
                      ))}
                    </select>
                    <select
                      value={line.side}
                      onChange={(e) => {
                        const next = answerKey.expectedLines.map((l, i) =>
                          i === idx ? { ...l, side: e.target.value as 'D' | 'C' } : l
                        );
                        setAnswerKey({ ...answerKey, expectedLines: next });
                      }}
                      className="input mono w-20 text-xs"
                    >
                      <option value="D">D</option>
                      <option value="C">C</option>
                    </select>
                    <input
                      type="number"
                      value={line.amount}
                      onChange={(e) => {
                        const next = answerKey.expectedLines.map((l, i) =>
                          i === idx ? { ...l, amount: Number(e.target.value) || 0 } : l
                        );
                        setAnswerKey({ ...answerKey, expectedLines: next });
                      }}
                      className="input mono w-32 text-right text-xs"
                    />
                    <button
                      type="button"
                      onClick={() =>
                        setAnswerKey({
                          ...answerKey,
                          expectedLines: answerKey.expectedLines.filter((_, i) => i !== idx),
                        })
                      }
                      className="text-muted hover:text-wa"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    setAnswerKey({
                      ...answerKey,
                      expectedLines: [...answerKey.expectedLines, { accountCode: '1101', side: 'D', amount: 0 }],
                    })
                  }
                  className="btn-ghost py-1 text-xs"
                >
                  <Plus className="h-3.5 w-3.5" /> Add Line
                </button>
              </div>
            )}

            {answerKey.format === 'ESSAY' && (
              <div className="space-y-2.5">
                {answerKey.criteria.map((c, idx) => (
                  <div key={c.id} className="grid grid-cols-1 gap-2 rounded-md border border-line p-2.5 sm:grid-cols-4">
                    <input
                      type="text"
                      value={editLang === 'id' ? c.titleId : c.titleEn}
                      onChange={(e) => {
                        const next = answerKey.criteria.map((cr, i) =>
                          i === idx ? { ...cr, [editLang === 'id' ? 'titleId' : 'titleEn']: e.target.value } : cr
                        );
                        setAnswerKey({ ...answerKey, criteria: next });
                      }}
                      placeholder="Criterion title"
                      className="input text-xs sm:col-span-3"
                    />
                    <input
                      type="number"
                      value={c.maxPoints}
                      onChange={(e) => {
                        const next = answerKey.criteria.map((cr, i) =>
                          i === idx ? { ...cr, maxPoints: Number(e.target.value) || 0 } : cr
                        );
                        setAnswerKey({ ...answerKey, criteria: next });
                      }}
                      className="input mono text-right text-xs"
                    />
                    <input
                      type="text"
                      value={editLang === 'id' ? c.guidanceId : c.guidanceEn}
                      onChange={(e) => {
                        const next = answerKey.criteria.map((cr, i) =>
                          i === idx ? { ...cr, [editLang === 'id' ? 'guidanceId' : 'guidanceEn']: e.target.value } : cr
                        );
                        setAnswerKey({ ...answerKey, criteria: next });
                      }}
                      placeholder="Scoring guidance"
                      className="input text-xs sm:col-span-4"
                    />
                  </div>
                ))}
                <button
                  type="button"
                  onClick={() =>
                    setAnswerKey({
                      ...answerKey,
                      criteria: [
                        ...answerKey.criteria,
                        { id: `c${answerKey.criteria.length + 1}`, titleId: '', titleEn: '', maxPoints: 10, guidanceId: '', guidanceEn: '' },
                      ],
                    })
                  }
                  className="btn-ghost py-1 text-xs"
                >
                  <Plus className="h-3.5 w-3.5" /> Add Criterion
                </button>
                <div>
                  <label className="label">{pick(uiLang, 'Contoh Jawaban Model', 'Model Answer')}</label>
                  <textarea
                    rows={3}
                    value={editLang === 'id' ? answerKey.modelAnswerId : answerKey.modelAnswerEn}
                    onChange={(e) =>
                      setAnswerKey({
                        ...answerKey,
                        [editLang === 'id' ? 'modelAnswerId' : 'modelAnswerEn']: e.target.value,
                      })
                    }
                    className="input text-xs"
                  />
                </div>
              </div>
            )}
          </div>
        </section>

        {/* Live KaTeX Preview */}
        <section className="card h-fit space-y-4 p-5 lg:col-span-5">
          <div className="border-b border-line pb-2 text-xs font-semibold text-muted">
            {pick(uiLang, 'Pratinjau Langsung', 'Live Preview')} ({editLang.toUpperCase()})
          </div>
          <div>
            <h2 className="font-serif text-lg font-bold text-fg">
              {curStatement.title || pick(uiLang, '(Tanpa judul)', '(Untitled)')}
            </h2>
            <div className="mt-2">
              <MarkdownMath content={curStatement.body || '*Empty*'} />
            </div>
          </div>
          <div className="border-t border-line pt-3">
            <div className="mb-1 text-xs font-semibold text-muted">
              {pick(uiLang, 'Pratinjau Pembahasan', 'Editorial Preview')}
            </div>
            <MarkdownMath content={curEditorial || '*Empty*'} />
          </div>
        </section>
      </div>
    </Container>
  );
}
