import { beforeEach, describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import {
  ALLOWED_CONTEST_DOMAINS,
  ALLOWED_CONTEST_FORMATS,
  autoMapDomainsInJson,
  buildContestJsonTemplate,
  buildCopyAiPromptText,
  contestSlotLabel,
  mapNormalizedToDbRecord,
  preprocessContestJsonInput,
  previewAllocatedCodes,
  repairLatexEscapes,
  sanitizeRichText,
  scanLatexEscapesInJson,
  validateContestImportBatch,
} from '@/lib/contest-json-import';

const routeMockState = vi.hoisted(() => ({
  authUser: null as { id: string } | null,
  profileRole: 'member' as string,
  rpcResult: { data: null as unknown, error: null as { code?: string; message?: string } | null },
  rpcSpy: vi.fn(),
}));

vi.mock('next/cache', () => ({
  revalidatePath: vi.fn(),
}));

vi.mock('@/lib/supabase/env', () => ({
  getSupabaseEnv: () => ({
    url: 'https://test.supabase.co',
    anonKey: 'anon-key',
    isConfigured: true,
  }),
}));

vi.mock('@/lib/supabase/server', () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: routeMockState.authUser } }),
    },
    from: () => ({
      select: () => ({
        eq: () => ({
          maybeSingle: async () => ({
            data: routeMockState.authUser
              ? { id: routeMockState.authUser.id, role: routeMockState.profileRole }
              : null,
            error: null,
          }),
        }),
      }),
    }),
    rpc: (...args: unknown[]) => {
      routeMockState.rpcSpy(...args);
      return Promise.resolve(routeMockState.rpcResult);
    },
  }),
}));

describe('contest-json-import — template & AI prompt parity', () => {
  it('builds a self-validating downloadable template covering all 4 objective + 1 essay formats', () => {
    const template = buildContestJsonTemplate();
    expect(template._template_info.name).toBe('Peakconomics Contest-Only JSON Template');
    expect(template._template_info.allowed_domains).toEqual([...ALLOWED_CONTEST_DOMAINS]);
    expect(template._template_info.allowed_formats).toEqual([...ALLOWED_CONTEST_FORMATS]);
    expect(template.questions).toHaveLength(5);

    const serialized = JSON.stringify(template, null, 2);
    const pre = preprocessContestJsonInput(serialized);
    expect(pre.ok).toBe(true);
    expect(pre.detectedLatexIssues).toBe(0);
    expect(pre.rawQuestions).toHaveLength(5);

    const rows = validateContestImportBatch(pre.rawQuestions, {
      autoGenerateCodes: true,
      overwriteCodes: false,
    });
    expect(rows.every((r) => r.isValid)).toBe(true);
    expect(rows.map((r) => r.allocatedCode)).toEqual([
      'CNT-0001',
      'CNT-0002',
      'CNT-0003',
      'CNT-0004',
      'CNT-0005',
    ]);
  });

  it('embeds exact allowed domains and formats inside Copy AI Prompt text', () => {
    const prompt = buildCopyAiPromptText();
    for (const d of ALLOWED_CONTEST_DOMAINS) {
      expect(prompt).toContain(`"${d}"`);
    }
    for (const f of ALLOWED_CONTEST_FORMATS) {
      expect(prompt).toContain(`"${f}"`);
    }
    expect(prompt).toContain('\\\\frac{1}{2}');
  });
});

describe('contest-json-import — pre-parser, fences, LaTeX repair & syntax errors', () => {
  it('accepts BOTH wrapped { _template_info, questions } AND raw [...] arrays, stripping Markdown fences & BOM', () => {
    const rawWrapped = '\uFEFF```json\n{"_template_info":{"version":"1.1"},"questions":[{"format":"multiple_choice"}]}\n```';
    const pre1 = preprocessContestJsonInput(rawWrapped);
    expect(pre1.ok).toBe(true);
    expect(pre1.strippedFences).toBe(true);
    expect(pre1.rawQuestions).toHaveLength(1);

    const rawArray = '```JSON\n[{"format":"cause_effect"},{"format":"true_false"}]\n```';
    const pre2 = preprocessContestJsonInput(rawArray);
    expect(pre2.ok).toBe(true);
    expect(pre2.strippedFences).toBe(true);
    expect(pre2.rawQuestions).toHaveLength(2);
  });

  it('rejects batches exceeding 100 questions', () => {
    const big = JSON.stringify(Array.from({ length: 101 }, () => ({ format: 'multiple_choice' })));
    const pre = preprocessContestJsonInput(big);
    expect(pre.ok).toBe(false);
    expect(pre.rootError?.code).toBe('batch_limit_exceeded');
    expect(pre.rootError?.message_en).toContain('100');
  });

  it('detects and repairs invalid JSON LaTeX escapes and silent control-char traps without breaking \\n or double-escaping \\\\frac', () => {
    // Raw JSON text containing unescaped \alpha, \Delta, \sqrt, \leq, \cdot,
    // silent traps \frac, \beta, \begin, \text, \to, \right, \rho, \neq, \nu,
    // an already-valid \\frac{3}{4}, and intentional \n\n paragraph break.
    const broken =
      '{"questions":[{"statement":{"id":"Hitung $\\alpha + \\Delta + \\sqrt{x} \\leq y \\cdot z$\\n\\nPersamaan: $\\frac{1}{2} + \\beta + \\begin{pmatrix}1\\end{pmatrix} + \\text{ok} + a \\to b + \\right) + \\rho + x \\neq y + \\nu$ dan valid $\\\\frac{3}{4}$"}}]}';

    // Build literal single-backslash test payload
    const singleBackslashJson =
      '{"questions":[{"statement":{"id":"Hitung $\\alpha + \\Delta + \\sqrt{x} \\leq y \\cdot z$\\n\\n' +
      'Persamaan: $\\frac{1}{2} + \\beta + \\begin{matrix}1\\end{matrix} + \\text{ok} + a \\to b + \\right) + \\rho + x \\neq y + \\nu$ ' +
      'dan valid $\\\\frac{3}{4}$"}}]}';

    // Notice in JS string literal: '\\alpha' is single backslash + alpha; '\\\\frac' is double backslash + frac; '\\n' is backslash + n!
    expect(broken).toContain('\\alpha');

    const scan = scanLatexEscapesInJson(singleBackslashJson);
    expect(scan.detectedLatexIssues).toBeGreaterThanOrEqual(14);
    expect(scan.issueSamples.length).toBeGreaterThan(0);

    const repaired = repairLatexEscapes(singleBackslashJson);
    // Re-scanning repaired JSON must report 0 remaining LaTeX escape issues
    const rescan = scanLatexEscapesInJson(repaired);
    expect(rescan.detectedLatexIssues).toBe(0);

    // Must parse cleanly with JSON.parse
    const parsed = JSON.parse(repaired) as {
      questions: Array<{ statement: { id: string } }>;
    };
    const text = parsed.questions[0].statement.id;

    // Preserved intentional paragraph break \n\n -> actual double newline
    expect(text).toContain('\n\n');
    // Repaired LaTeX commands intact with single backslash in runtime string
    expect(text).toContain('\\alpha');
    expect(text).toContain('\\Delta');
    expect(text).toContain('\\sqrt{x}');
    expect(text).toContain('\\leq');
    expect(text).toContain('\\cdot');
    expect(text).toContain('\\frac{1}{2}');
    expect(text).toContain('\\beta');
    expect(text).toContain('\\begin{matrix}');
    expect(text).toContain('\\text{ok}');
    expect(text).toContain('\\to');
    expect(text).toContain('\\right)');
    expect(text).toContain('\\rho');
    expect(text).toContain('\\neq');
    expect(text).toContain('\\nu');
    // Did NOT double-escape already-valid \\frac{3}{4} into \\\\frac{3}{4}
    expect(text).toContain('\\frac{3}{4}');
    expect(text).not.toContain('\\\\frac{3}{4}');
  });

  it('reports exact line and column on broken JSON syntax', () => {
    const invalidJson = '{\n  "questions": [\n    { "format": "multiple_choice", }\n  ]\n}';
    const pre = preprocessContestJsonInput(invalidJson);
    expect(pre.ok).toBe(false);
    expect(pre.syntaxError).not.toBeNull();
    expect(pre.syntaxError!.line).toBeGreaterThanOrEqual(3);
    expect(pre.syntaxError!.column).toBeGreaterThanOrEqual(1);
    expect(pre.syntaxError!.snippet.length).toBeGreaterThan(0);
  });
});

describe('contest-json-import — per-format validation, sanitizer, domains, duplicates & codes', () => {
  it('validates 6-option MCQ (key F), cause_effect (A-E), multi_statement (exact 4), true_false (strict boolean), and essay parts sum', () => {
    const items = [
      // 1. 6-option MCQ with correctKey F
      {
        format: 'multiple_choice',
        domain: 'Microeconomics',
        title: { en: 'Six-Option Equilibrium' },
        statement: { en: 'Find equilibrium when $P > MC$ and $x < y$.' },
        options: [
          { key: 'A', en: '1' },
          { key: 'B', en: '2' },
          { key: 'C', en: '3' },
          { key: 'D', en: '4' },
          { key: 'E', en: '5' },
          { key: 'F', en: '6' },
        ],
        correctKey: 'F',
      },
      // 2. Cause & Effect (valid A-E)
      {
        format: 'cause_effect',
        domain: 'Macroeconomics',
        title: { id: 'Kurva Phillips' },
        premise: { id: 'Pernyataan A' },
        reason: { id: 'Alasan B' },
        correctKey: 'C',
      },
      // 3. Multi-statement with only 3 items (INVALID: requires exact 4)
      {
        format: 'multi_statement',
        domain: 'Monetary & Finance',
        title: { id: 'Bank Sentral' },
        statement: { id: 'Perhatikan:' },
        statements: [{ id: '1' }, { id: '2' }, { id: '3' }],
        correctKey: 'A',
      },
      // 4. True/False with string "true" (INVALID: requires strict boolean)
      {
        format: 'true_false',
        domain: 'International Economics',
        title: { en: 'Tariff' },
        statement: { en: 'Evaluate:' },
        rows: [
          { statement: { en: 'Row 1' }, isTrue: 'true' },
          { statement: { en: 'Row 2' }, isTrue: false },
          { statement: { en: 'Row 3' }, isTrue: true },
        ],
      },
      // 5. Case Analysis essay where parts sum (70) != explicit contestPts (100) (INVALID)
      {
        format: 'case_analysis',
        domain: 'Mathematical Economics',
        contestPts: 100,
        title: { en: 'Optimization Case' },
        caseContext: { en: 'Firm minimizes $C = wL + rK$.' },
        parts: [
          { prompt: { en: 'Part a' }, maxPoints: 30 },
          { prompt: { en: 'Part b' }, maxPoints: 40 },
        ],
      },
      // 6. Case Analysis essay where contestPts omitted -> defaults cleanly to sum (70) (VALID)
      {
        format: 'case_analysis',
        domain: 'Mathematical Economics',
        title: { en: 'Optimization Case Default Pts' },
        caseContext: { en: 'Firm minimizes $C = wL + rK$ subject to $Q = K^{0.5}L^{0.5}$.' },
        parts: [
          { prompt: { en: 'Part a' }, maxPoints: 30 },
          { prompt: { en: 'Part b' }, maxPoints: 40 },
        ],
      },
    ];

    const res = validateContestImportBatch(items, {
      autoGenerateCodes: true,
      overwriteCodes: false,
    });

    expect(res[0].isValid).toBe(true);
    expect(res[0].normalized?.correctKey).toBe('F');

    expect(res[1].isValid).toBe(true);
    expect(res[1].normalized?.correctKey).toBe('C');

    expect(res[2].isValid).toBe(false);
    expect(res[2].errors.some((e) => e.field === 'statements')).toBe(true);

    expect(res[3].isValid).toBe(false);
    expect(res[3].errors.some((e) => e.field === 'rows[0].isTrue' && e.code === 'invalid_boolean')).toBe(true);

    expect(res[4].isValid).toBe(false);
    expect(res[4].errors.some((e) => e.code === 'essay_points_mismatch')).toBe(true);

    expect(res[5].isValid).toBe(true);
    expect(res[5].normalized?.contestPts).toBe(70);
  });

  it('sanitizeRichText strips script/iframe/event attributes while preserving math inequalities $x < y$ and $P > MC$', () => {
    const dirty =
      'If $x < y$ and $P > MC$, <script>alert(1)</script> profit rises <img src="x" onerror="evil()">.';
    const clean = sanitizeRichText(dirty);
    expect(clean).not.toContain('<script');
    expect(clean).not.toContain('alert(1)');
    expect(clean).not.toContain('onerror');
    expect(clean).toContain('$x < y$');
    expect(clean).toContain('$P > MC$');
  });

  it('detects domain aliases and autoMapDomainsInJson normalizes them cleanly', () => {
    const raw = JSON.stringify({
      questions: [
        {
          format: 'cause_effect',
          domain: 'Mikroekonomi',
          title: { id: 'Permintaan' },
          premise: { id: 'P' },
          reason: { id: 'R' },
          correctKey: 'A',
        },
        {
          format: 'cause_effect',
          domain: 'Monetary & Financial Economics',
          title: { en: 'Inflation' },
          premise: { en: 'P2' },
          reason: { en: 'R2' },
          correctKey: 'B',
        },
      ],
    });

    const pre = preprocessContestJsonInput(raw);
    const before = validateContestImportBatch(pre.rawQuestions, {
      autoGenerateCodes: true,
      overwriteCodes: false,
    });
    expect(before[0].errors.some((e) => e.code === 'domain_alias' && e.suggestedDomain === 'Microeconomics')).toBe(true);
    expect(before[1].errors.some((e) => e.code === 'domain_alias' && e.suggestedDomain === 'Monetary & Finance')).toBe(true);

    const mapped = autoMapDomainsInJson(raw);
    expect(mapped.mappedCount).toBe(2);

    const preAfter = preprocessContestJsonInput(mapped.text);
    const after = validateContestImportBatch(preAfter.rawQuestions, {
      autoGenerateCodes: true,
      overwriteCodes: false,
    });
    expect(after.every((r) => r.isValid)).toBe(true);
  });

  it('emits non-blocking duplicate warnings for intra-batch and existing contest matches', () => {
    const items = [
      {
        format: 'cause_effect',
        domain: 'Microeconomics',
        title: { id: 'Keseimbangan Monopoli' },
        premise: { id: 'Monopolis menetapkan $MR = MC$.' },
        reason: { id: 'Permintaan miring ke bawah.' },
        correctKey: 'A',
      },
      {
        format: 'cause_effect',
        domain: 'Microeconomics',
        title: { id: '  keseimbangan   monopoli ' },
        premise: { id: 'Pernyataan berbeda.' },
        reason: { id: 'Alasan berbeda.' },
        correctKey: 'B',
      },
    ];

    const res = validateContestImportBatch(items, {
      autoGenerateCodes: true,
      overwriteCodes: false,
      existingContestQuestions: [
        { code: 'CNT-0042', titleId: 'Keseimbangan Monopoli', titleEn: '' },
      ],
    });

    expect(res[0].isValid).toBe(true);
    expect(res[0].warnings.some((w) => w.code === 'duplicate_in_contest' && w.refLabel === 'CNT-0042')).toBe(true);

    expect(res[1].isValid).toBe(true);
    expect(res[1].warnings.some((w) => w.code === 'duplicate_in_batch' && w.refLabel === '#1')).toBe(true);
  });

  it('rejects PKO-/PKC- prefixes, rejects duplicate manual CNT- codes, and allocates sequential CNT-xxxx including CNT-9999 -> CNT-10000', () => {
    const items = [
      {
        code: 'PKO-9999',
        format: 'cause_effect',
        domain: 'Microeconomics',
        title: { en: 'Forbidden Public Prefix' },
        premise: { en: 'P' },
        reason: { en: 'R' },
        correctKey: 'A',
      },
      {
        code: 'PKC-1010',
        format: 'cause_effect',
        domain: 'Microeconomics',
        title: { en: 'Forbidden Community Prefix' },
        premise: { en: 'P' },
        reason: { en: 'R' },
        correctKey: 'A',
      },
      {
        code: 'CNT-0050',
        format: 'cause_effect',
        domain: 'Microeconomics',
        title: { en: 'Manual Code 1' },
        premise: { en: 'P1' },
        reason: { en: 'R1' },
        correctKey: 'A',
      },
      {
        code: 'CNT-0050',
        format: 'cause_effect',
        domain: 'Microeconomics',
        title: { en: 'Manual Code Duplicate' },
        premise: { en: 'P2' },
        reason: { en: 'R2' },
        correctKey: 'B',
      },
    ];

    const res = validateContestImportBatch(items, {
      autoGenerateCodes: false,
      overwriteCodes: false,
    });
    expect(res[0].errors.some((e) => e.code === 'public_prefix_forbidden')).toBe(true);
    expect(res[1].errors.some((e) => e.code === 'public_prefix_forbidden')).toBe(true);
    expect(res[2].isValid).toBe(true);
    expect(res[3].errors.some((e) => e.code === 'duplicate_code_in_batch')).toBe(true);

    // Sequential CNT-xxxx rollover past 9999
    const allocated = previewAllocatedCodes(
      [{ code: null }, { code: null }],
      ['CNT-9999', 'CNT-0010'],
      { autoGenerate: true, overwriteExisting: false }
    );
    expect(allocated).toEqual(['CNT-10000', 'CNT-10001']);

    // Alphabetic contest slot labels beyond Z
    expect(contestSlotLabel(0)).toBe('A');
    expect(contestSlotLabel(25)).toBe('Z');
    expect(contestSlotLabel(26)).toBe('AA');
    expect(contestSlotLabel(27)).toBe('AB');
  });

  it('strips untrusted privilege keys (is_official, is_contest_only, visibility) and maps cleanly to live DB schema', () => {
    const untrusted = [
      {
        is_official: true,
        is_contest_only: false,
        visibility: 'public',
        status: 'published',
        format: 'true_false',
        domain: 'Monetary & Finance',
        title: { id: 'CNT-0001', en: 'Real English Title' },
        statement: { en: 'Determine True or False:' },
        rows: [
          { statement: { en: 'S1' }, isTrue: true },
          { statement: { en: 'S2' }, isTrue: false },
          { statement: { en: 'S3' }, isTrue: true },
        ],
      },
    ];

    const rows = validateContestImportBatch(untrusted, {
      autoGenerateCodes: true,
      overwriteCodes: false,
    });
    expect(rows[0].isValid).toBe(true);
    // Code-placeholder Indonesian title stripped cleanly to null
    expect(rows[0].normalized?.title.id).toBeNull();
    expect(rows[0].normalized?.title.en).toBe('Real English Title');

    const dbRecord = mapNormalizedToDbRecord(rows[0].normalized!, 'CNT-0001');
    expect(dbRecord.code).toBe('CNT-0001');
    expect(dbRecord.domain).toBe('financial_literacy');
    expect(dbRecord.format).toBe('MCQ');
    expect(dbRecord.question_format).toBe('kompleks_bs');
    expect(dbRecord.answer_key).toMatchObject({ format: 'MCQ', bsSequence: 'TFT' });
    expect(dbRecord.statements.id.title).toBe('');
    expect(dbRecord.statements.en.title).toBe('Real English Title');

    // Privilege flags strictly absent from mapped payload (hardcoded server-side in SQL RPC)
    const keys = Object.keys(dbRecord);
    expect(keys).not.toContain('is_official');
    expect(keys).not.toContain('is_contest_only');
    expect(keys).not.toContain('visibility');
    expect(keys).not.toContain('status');
    expect(keys).not.toContain('author_id');
  });
});

describe('contest-json-import API routes — Admin-only access control, 400/409/413 & draft attach', () => {
  beforeEach(() => {
    routeMockState.authUser = null;
    routeMockState.profileRole = 'member';
    routeMockState.rpcResult = { data: null, error: null };
    routeMockState.rpcSpy.mockReset();
  });

  it('returns 401 for unauthenticated guests on both POST import and DELETE undo', async () => {
    const importRoute = await import('@/app/api/contests/import-questions/route');
    const undoRoute = await import('@/app/api/contests/import-questions/undo/route');

    const rPost = await importRoute.POST(
      new NextRequest('http://localhost/api/contests/import-questions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ questions: [] }),
      })
    );
    expect(rPost.status).toBe(401);

    const rDel = await undoRoute.DELETE(
      new NextRequest('http://localhost/api/contests/import-questions/undo', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ problemIds: ['00000000-0000-0000-0000-000000000001'] }),
      })
    );
    expect(rDel.status).toBe(401);
    expect(routeMockState.rpcSpy).not.toHaveBeenCalled();
  });

  it('returns 403 for non-admin authenticated users and never invokes SQL RPCs', async () => {
    routeMockState.authUser = { id: 'user-setter-1' };
    routeMockState.profileRole = 'setter';

    const importRoute = await import('@/app/api/contests/import-questions/route');
    const undoRoute = await import('@/app/api/contests/import-questions/undo/route');

    const rPost = await importRoute.POST(
      new NextRequest('http://localhost/api/contests/import-questions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ questions: [] }),
      })
    );
    expect(rPost.status).toBe(403);

    const rDel = await undoRoute.DELETE(
      new NextRequest('http://localhost/api/contests/import-questions/undo', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ problemIds: ['00000000-0000-0000-0000-000000000001'] }),
      })
    );
    expect(rDel.status).toBe(403);
    expect(routeMockState.rpcSpy).not.toHaveBeenCalled();
  });

  it('rejects PKO-9999 payload with 400 and translates RPC 23505/UNDO_CONFLICT to 409', async () => {
    routeMockState.authUser = { id: 'admin-1' };
    routeMockState.profileRole = 'admin';

    const importRoute = await import('@/app/api/contests/import-questions/route');
    const undoRoute = await import('@/app/api/contests/import-questions/undo/route');

    // 1. PKO-9999 rejected at validation layer with 400
    const rPko = await importRoute.POST(
      new NextRequest('http://localhost/api/contests/import-questions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          autoGenerateCodes: true,
          overwriteCodes: false,
          questions: [
            {
              is_official: true,
              is_contest_only: false,
              code: 'PKO-9999',
              format: 'cause_effect',
              domain: 'Microeconomics',
              title: { en: 'Attempted Archive Leak' },
              premise: { en: 'P' },
              reason: { en: 'R' },
              correctKey: 'A',
            },
          ],
        }),
      })
    );
    expect(rPko.status).toBe(400);
    expect(routeMockState.rpcSpy).not.toHaveBeenCalled();

    // 2. Duplicate manual CNT- code conflict from RPC -> 409
    routeMockState.rpcResult = {
      data: null,
      error: { code: '23505', message: 'CODE_CONFLICT:0:CNT-0001' },
    };
    const rConflict = await importRoute.POST(
      new NextRequest('http://localhost/api/contests/import-questions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          autoGenerateCodes: false,
          questions: [
            {
              code: 'CNT-0001',
              format: 'cause_effect',
              domain: 'Microeconomics',
              title: { en: 'Existing Code' },
              premise: { en: 'P' },
              reason: { en: 'R' },
              correctKey: 'A',
            },
          ],
        }),
      })
    );
    expect(rConflict.status).toBe(409);

    // 3. Undo conflict (row already has submissions) -> 409
    routeMockState.rpcResult = {
      data: null,
      error: { code: 'P0001', message: 'UNDO_CONFLICT' },
    };
    const rUndoConflict = await undoRoute.DELETE(
      new NextRequest('http://localhost/api/contests/import-questions/undo', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          problemIds: ['00000000-0000-0000-0000-000000000001'],
          contestId: null,
        }),
      })
    );
    expect(rUndoConflict.status).toBe(409);
  });

  it('imports template into an unsaved contest draft (201) with p_contest_id=null and stripped privilege keys', async () => {
    routeMockState.authUser = { id: 'admin-1' };
    routeMockState.profileRole = 'admin';
    routeMockState.rpcResult = {
      data: {
        inserted_count: 5,
        contest_id: null,
        batch_ids: ['u1', 'u2', 'u3', 'u4', 'u5'],
        questions: [
          {
            id: 'u1',
            code: 'CNT-0001',
            titleId: 'Elastisitas Harga Permintaan Linear',
            titleEn: 'Price Elasticity of Linear Demand',
            format: 'MCQ',
            questionFormat: 'standard',
            domain: 'microeconomics',
            rating: 1300,
            points: 100,
            visibility: 'contest_only',
          },
        ],
      },
      error: null,
    };

    const importRoute = await import('@/app/api/contests/import-questions/route');
    const tpl = buildContestJsonTemplate();
    const res = await importRoute.POST(
      new NextRequest('http://localhost/api/contests/import-questions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          rawJson: JSON.stringify(tpl),
          contestId: null,
          autoGenerateCodes: true,
          overwriteCodes: false,
        }),
      })
    );
    expect(res.status).toBe(201);
    const body = (await res.json()) as { insertedCount: number; contestId: string | null };
    expect(body.insertedCount).toBe(5);
    expect(body.contestId).toBeNull();
    expect(routeMockState.rpcSpy).toHaveBeenCalledTimes(1);
    const [rpcName, rpcArgs] = routeMockState.rpcSpy.mock.calls[0] as [
      string,
      { p_contest_id: string | null; p_items: Array<Record<string, unknown>> },
    ];
    expect(rpcName).toBe('bulk_import_contest_questions');
    expect(rpcArgs.p_contest_id).toBeNull();
    expect(rpcArgs.p_items).toHaveLength(5);
    for (const item of rpcArgs.p_items) {
      expect(item).not.toHaveProperty('is_official');
      expect(item).not.toHaveProperty('is_contest_only');
      expect(item).not.toHaveProperty('visibility');
    }
  });

  it('catches unescaped \\frac, \\beta, \\begin, \\text, \\to, \\right, \\rightarrow, \\rho, \\nu, \\Rightarrow, \\Delta, \\Sigma without double-escaping \\\\Rightarrow and rejects raw \\u0008/\\u000C control chars', () => {
    const brokenRaw = `{
      "questions": [{
        "format": "multiple_choice",
        "domain": "Microeconomics",
        "weight": 2,
        "title": { "en": "LaTeX Escape Coverage" },
        "statement": {
          "en": "Line1\\n$\\\\Rightarrow \\Rightarrow \\Delta \\Sigma \\frac{1}{2} \\beta \\begin{aligned} \\text{MC} \\to \\right) \\rightarrow \\rho \\nu$"
        },
        "options": [
          { "key": "A", "en": "1" },
          { "key": "B", "en": "2" }
        ],
        "correctKey": "A"
      }]
    }`;

    const preBefore = preprocessContestJsonInput(brokenRaw);
    expect(preBefore.detectedLatexIssues).toBeGreaterThanOrEqual(11);

    const repaired = repairLatexEscapes(brokenRaw);
    // Already-escaped \\Rightarrow MUST NOT become \\\\Rightarrow
    expect(repaired).not.toContain('\\\\\\\\Rightarrow');
    const preAfter = preprocessContestJsonInput(repaired);
    expect(preAfter.ok).toBe(true);
    expect(preAfter.detectedLatexIssues).toBe(0);

    const validatedRepaired = validateContestImportBatch(preAfter.rawQuestions, {
      autoGenerateCodes: true,
      overwriteCodes: false,
    });
    expect(validatedRepaired[0].isValid).toBe(true);
    expect(validatedRepaired[0].normalized?.contestPts).toBe(2);
    expect(validatedRepaired[0].normalized?.statement?.en).toContain('\\Rightarrow');
    expect(validatedRepaired[0].normalized?.statement?.en).toContain('\\Delta');
    expect(validatedRepaired[0].normalized?.statement?.en).toContain('\\Sigma');
    expect(validatedRepaired[0].normalized?.statement?.en).toContain('\\frac{1}{2}');
    expect(validatedRepaired[0].normalized?.statement?.en).toContain('\\beta');
    expect(validatedRepaired[0].normalized?.statement?.en).toContain('\\rho');
    expect(validatedRepaired[0].normalized?.statement?.en).toContain('\\nu');

    // Post-parse sanity check rejects raw \u0008 (backspace) and \u000C (form-feed)
    const corruptedItems = [
      {
        format: 'multiple_choice',
        domain: 'Microeconomics',
        title: { en: 'Corrupted Backspace' },
        statement: { en: 'Corrupted \u0008eta and \u000Crac{1}{2}' },
        options: [
          { key: 'A', en: '1' },
          { key: 'B', en: '2' },
        ],
        correctKey: 'A',
      },
    ];
    const corruptedValidated = validateContestImportBatch(corruptedItems, {
      autoGenerateCodes: true,
      overwriteCodes: false,
    });
    expect(corruptedValidated[0].isValid).toBe(false);
    expect(
      corruptedValidated[0].errors.some((e) => e.code === 'corrupted_latex_escape')
    ).toBe(true);
  });
});
