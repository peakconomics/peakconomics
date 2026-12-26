import { z } from 'zod';
import { isMissingOrCodePlaceholder } from '@/lib/localize';
import {
  getKompleks1234Options,
  getSebabAkibatOptions,
  type Kompleks1234Payload,
  type KompleksBsPayload,
  type SebabAkibatPayload,
} from '@/lib/osn-formats';
import { derivePublicSpec } from '@/lib/problemSpec';
import {
  ESSAY_PART_LABELS,
  type EssaySubQuestionKey,
  type EssaySubQuestionPublic,
} from '@/lib/essay-types';
import type {
  AnswerKey,
  EconomicsDomain,
  EssayCriterion,
  McqOption,
  ProblemFormat,
  PublicSpec,
  QuestionFormat,
} from '@/lib/types';

export const MAX_IMPORT_BYTES = 1_048_576; // 1 MB
export const MAX_IMPORT_QUESTIONS = 100;
export const CONTEST_CODE_REGEX = /^CNT-[A-Z0-9-]{2,16}$/;
export const PUBLIC_PREFIX_REGEX = /^(?:PKO|PKC)-/i;

/**
 * Canonical display domain names exposed in `_template_info.allowed_domains`.
 * Mapped 1-to-1 to the live PostgreSQL `public.problems.domain` CHECK constraint.
 */
export const ALLOWED_CONTEST_DOMAINS = [
  'Microeconomics',
  'Macroeconomics',
  'Monetary & Finance',
  'International Economics',
  'Mathematical Economics',
] as const;

export type ContestImportDomain = (typeof ALLOWED_CONTEST_DOMAINS)[number];

export const DOMAIN_TO_DB_ENUM: Record<ContestImportDomain, EconomicsDomain> = {
  Microeconomics: 'microeconomics',
  Macroeconomics: 'macroeconomics',
  'Monetary & Finance': 'financial_literacy',
  'International Economics': 'international',
  'Mathematical Economics': 'mathematical_economics',
};

export const DB_ENUM_TO_DOMAIN: Record<EconomicsDomain, ContestImportDomain> = {
  microeconomics: 'Microeconomics',
  macroeconomics: 'Macroeconomics',
  financial_literacy: 'Monetary & Finance',
  international: 'International Economics',
  mathematical_economics: 'Mathematical Economics',
};

/**
 * Canonical format slugs exposed in `_template_info.allowed_formats`.
 * Mapped 1-to-1 to live `(problems.format, problems.question_format)`.
 */
export const ALLOWED_CONTEST_FORMATS = [
  'multiple_choice',
  'cause_effect',
  'multi_statement',
  'true_false',
  'case_analysis',
  'curves_calculations',
] as const;

export type ContestImportFormat = (typeof ALLOWED_CONTEST_FORMATS)[number];

export const FORMAT_TO_DB_SPEC: Record<
  ContestImportFormat,
  { format: 'MCQ' | 'ESSAY'; questionFormat: QuestionFormat }
> = {
  multiple_choice: { format: 'MCQ', questionFormat: 'standard' },
  cause_effect: { format: 'MCQ', questionFormat: 'sebab_akibat' },
  multi_statement: { format: 'MCQ', questionFormat: 'kompleks_1234' },
  true_false: { format: 'MCQ', questionFormat: 'kompleks_bs' },
  case_analysis: { format: 'ESSAY', questionFormat: 'case_analysis' },
  curves_calculations: { format: 'ESSAY', questionFormat: 'derivation' },
};

/**
 * Case-insensitive synonym map for `Auto-Map Domains`.
 */
export const DOMAIN_ALIASES: Record<string, ContestImportDomain> = {
  micro: 'Microeconomics',
  mikro: 'Microeconomics',
  mikroekonomi: 'Microeconomics',
  'ekonomi mikro': 'Microeconomics',
  microeconomics: 'Microeconomics',

  macro: 'Macroeconomics',
  makro: 'Macroeconomics',
  makroekonomi: 'Macroeconomics',
  'ekonomi makro': 'Macroeconomics',
  macroeconomics: 'Macroeconomics',

  moneter: 'Monetary & Finance',
  'moneter & keuangan': 'Monetary & Finance',
  'moneter dan keuangan': 'Monetary & Finance',
  monetary: 'Monetary & Finance',
  finance: 'Monetary & Finance',
  keuangan: 'Monetary & Finance',
  'monetary & finance': 'Monetary & Finance',
  'monetary and finance': 'Monetary & Finance',
  'monetary & financial economics': 'Monetary & Finance',
  'monetary and financial economics': 'Monetary & Finance',
  monetary_finance: 'Monetary & Finance',
  financial_literacy: 'Monetary & Finance',
  'literasi keuangan': 'Monetary & Finance',

  'ekonomi internasional': 'International Economics',
  internasional: 'International Economics',
  international: 'International Economics',
  'international economics': 'International Economics',
  'international trade': 'International Economics',

  'ekonomi matematika': 'Mathematical Economics',
  'matematika ekonomi': 'Mathematical Economics',
  'math econ': 'Mathematical Economics',
  'mathematical economics': 'Mathematical Economics',
  mathematical_economics: 'Mathematical Economics',
  math: 'Mathematical Economics',
};

const UNTRUSTED_PRIVILEGE_KEYS = new Set([
  'is_official',
  'is_contest_only',
  'visibility',
  'status',
  'author_id',
  'solved_count',
  'created_at',
]);

export interface BilingualText {
  id: string | null;
  en: string | null;
}

export interface NormalizedMultipleChoiceOption {
  key: 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
  id: string | null;
  en: string | null;
}

export interface NormalizedTrueFalseRow {
  statement: BilingualText;
  isTrue: boolean;
}

export interface NormalizedEssayPart {
  prompt: BilingualText;
  maxPoints: number;
  rubric?: BilingualText;
  referenceKey?: BilingualText;
}

export interface NormalizedContestQuestion {
  format: ContestImportFormat;
  domain: ContestImportDomain;
  code: string | null;
  contestPts: number;
  rating: number;
  title: BilingualText;
  source: string | null;
  editorial: BilingualText | null;
  hint: BilingualText | null;
  statement?: BilingualText;
  options?: NormalizedMultipleChoiceOption[];
  correctKey?: 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
  premise?: BilingualText;
  reason?: BilingualText;
  statements?: [BilingualText, BilingualText, BilingualText, BilingualText];
  rows?: NormalizedTrueFalseRow[];
  caseContext?: BilingualText;
  parts?: NormalizedEssayPart[];
}

export interface ImportFieldIssue {
  field: string;
  code: string;
  message_en: string;
  message_id: string;
  suggestedDomain?: ContestImportDomain;
}

export interface ImportWarning {
  code: 'duplicate_in_batch' | 'duplicate_in_contest';
  message_en: string;
  message_id: string;
  refLabel: string;
}

export interface ValidatedImportRow {
  index: number;
  raw: Record<string, unknown>;
  normalized: NormalizedContestQuestion | null;
  allocatedCode: string | null;
  errors: ImportFieldIssue[];
  warnings: ImportWarning[];
  isValid: boolean;
}

export interface LatexScanResult {
  detectedLatexIssues: number;
  issueSamples: string[];
  flaggedIndices: number[];
}

export interface JsonSyntaxErrorDetail {
  line: number;
  column: number;
  snippet: string;
  message_en: string;
  message_id: string;
}

export interface PreprocessResult {
  ok: boolean;
  cleanedText: string;
  strippedFences: boolean;
  detectedLatexIssues: number;
  issueSamples: string[];
  rawQuestions: unknown[];
  syntaxError: JsonSyntaxErrorDetail | null;
  rootError: { code: string; message_en: string; message_id: string } | null;
}

export interface MappedContestDbRecord {
  code: string | null;
  domain: EconomicsDomain;
  format: ProblemFormat;
  question_format: QuestionFormat;
  format_payload: SebabAkibatPayload | Kompleks1234Payload | KompleksBsPayload | null;
  essay_parts: EssaySubQuestionPublic[] | null;
  rating: number;
  points: number;
  contest_points: number;
  source: string | null;
  hint_id: string | null;
  hint_en: string | null;
  statements: {
    id: { title: string; body: string };
    en: { title: string; body: string };
  };
  public_spec: PublicSpec;
  answer_key: AnswerKey;
  editorial_id: string;
  editorial_en: string;
  essay_part_keys: EssaySubQuestionKey[] | null;
}

/**
 * Generates Excel-style alphabetic contest problem labels (`A`..`Z`, `AA`..`CV`)
 * so contests with more than 26 questions never produce ASCII punctuation characters.
 */
export function contestSlotLabel(index: number): string {
  let n = Math.max(0, Math.floor(index));
  let out = '';
  do {
    out = String.fromCharCode(65 + (n % 26)) + out;
    n = Math.floor(n / 26) - 1;
  } while (n >= 0);
  return out;
}

// ============================================================================
// A. Single-Source Template & AI Prompt Generators
// ============================================================================

export function buildContestJsonTemplate(
  allowedDomains: readonly string[] = ALLOWED_CONTEST_DOMAINS,
  allowedFormats: readonly string[] = ALLOWED_CONTEST_FORMATS
) {
  return {
    _template_info: {
      name: 'Peakconomics Contest-Only JSON Template',
      version: '1.1',
      allowed_domains: [...allowedDomains],
      allowed_formats: [...allowedFormats],
      instructions_for_ai: [
        'Escape setiap backslash LaTeX menjadi dua backslash di dalam string JSON (contoh: "$Q = A K^{\\alpha} L^{\\beta}$", "$\\frac{1}{2}$", "$\\Delta P$").',
        'Hapus nomor soal di awal teks (mis. "1. ", "2. ") dan hapus huruf opsi di awal teks pilihan (mis. "A. ", "B. ").',
        'Aturan field per format:',
        '- multiple_choice: "statement" (id/en), "options" berisi 2 sampai 6 objek dengan key unik "A".."F", dan "correctKey" sesuai salah satu key opsi.',
        '- cause_effect: "premise" (id/en), "reason" (id/en), opsional "statement", dan "correctKey" ("A".."E").',
        '- multi_statement: "statement" (id/en), tepat 4 item di "statements" (id/en, urutan 1-2-3-4), dan "correctKey" ("A".."E").',
        '- true_false: "statement" (id/en), "rows" berisi 3 sampai 5 objek { "statement": { "id"/"en" }, "isTrue": true/false } (wajib boolean, bukan string).',
        '- case_analysis / curves_calculations (opsional): "caseContext" (id/en), "parts" berisi 1 sampai 10 sub-soal { "prompt": { "id"/"en" }, "maxPoints": integer >= 1, opsional "rubric" & "referenceKey" }; jumlah semua maxPoints harus sama dengan contestPts.',
        'Aturan dwibahasa: isi bahasa sesuai PDF sumber ("id", "en", atau keduanya). Biarkan bahasa yang tidak digunakan kosong ("") atau hapus key tersebut; JANGAN pernah mengisi judul kosong dengan kode CNT-xxxx atau teks placeholder.',
        'rating: bilangan bulat 600 sampai 2600 (default 1300). contestPts (atau alias "weight"): bobot relatif soal (bilangan bulat 1 sampai 1000, default 100) yang otomatis dinormalisasi ke skala total 100 poin per kontes.',
        'Jangan sertakan tag <script>, is_official, visibility, atau is_contest_only. Kode soal boleh dikosongkan agar dibuat otomatis (CNT-xxxx).',
      ],
    },
    questions: [
      {
        format: 'multiple_choice',
        domain: allowedDomains[0] ?? 'Microeconomics',
        rating: 1300,
        contestPts: 100,
        title: {
          id: 'Elastisitas Harga Permintaan Linear',
          en: 'Price Elasticity of Linear Demand',
        },
        statement: {
          id: 'Diketahui fungsi permintaan suatu barang adalah $Q_d = 100 - 2P$. Berapakah nilai elastisitas harga permintaan pada tingkat harga $P = 20$?',
          en: 'Given the demand function $Q_d = 100 - 2P$, what is the price elasticity of demand at $P = 20$?',
        },
        options: [
          { key: 'A', id: '$-\\frac{1}{3}$', en: '$-\\frac{1}{3}$' },
          { key: 'B', id: '$-\\frac{2}{3}$', en: '$-\\frac{2}{3}$' },
          { key: 'C', id: '$-1$', en: '$-1$' },
          { key: 'D', id: '$-\\frac{3}{2}$', en: '$-\\frac{3}{2}$' },
          { key: 'E', id: '$-2$', en: '$-2$' },
        ],
        correctKey: 'B',
        editorial: {
          id: 'Pada $P = 20$, $Q = 100 - 40 = 60$. Maka $E_d = \\frac{dQ}{dP} \\cdot \\frac{P}{Q} = -2 \\cdot \\frac{20}{60} = -\\frac{2}{3}$.',
          en: 'At $P = 20$, $Q = 100 - 40 = 60$. Hence $E_d = \\frac{dQ}{dP} \\cdot \\frac{P}{Q} = -2 \\cdot \\frac{20}{60} = -\\frac{2}{3}$.',
        },
      },
      {
        format: 'cause_effect',
        domain: allowedDomains[1] ?? 'Macroeconomics',
        rating: 1400,
        contestPts: 100,
        title: {
          id: 'Kebijakan Fiskal Ekspansif dan Crowding Out',
          en: '',
        },
        premise: {
          id: 'Kenaikan belanja pemerintah ($\\Delta G > 0$) pada perekonomian terbuka kecil dengan kurs mengambang tidak menggeser output jangka pendek.',
          en: '',
        },
        reason: {
          id: 'Kenaikan tingkat bunga domestik memicu aliran modal masuk dan apresiasi nilai tukar sehingga ekspor neto turun sebesar kenaikan $G$.',
          en: '',
        },
        correctKey: 'A',
        editorial: {
          id: 'Dalam model Mundell-Fleming dengan kurs mengambang dan mobilitas modal sempurna, crowding out penuh melalui apresiasi kurs terjadi, sehingga pernyataan dan alasan benar serta berhubungan sebab-akibat.',
          en: '',
        },
      },
      {
        format: 'multi_statement',
        domain: allowedDomains[2] ?? 'Monetary & Finance',
        rating: 1450,
        contestPts: 100,
        title: {
          id: 'Instrumen Operasi Pasar Terbuka Kontraktif',
          en: '',
        },
        statement: {
          id: 'Ketika bank sentral menjual surat berharga negara di pasar terbuka, dampak langsung yang terjadi adalah:',
          en: '',
        },
        statements: [
          { id: 'Cadangan perbankan berkurang', en: '' },
          { id: 'Jumlah uang beredar ($M_1$) meningkat', en: '' },
          { id: 'Suku bunga pasar uang antarbank cenderung naik', en: '' },
          { id: 'Basis moneter bertambah', en: '' },
        ],
        correctKey: 'B',
        editorial: {
          id: 'Penjualan obligasi menyerap likuiditas sehingga cadangan bank turun (1) dan suku bunga naik (3). Pilihan tepat adalah B (1 dan 3 benar).',
          en: '',
        },
      },
      {
        format: 'true_false',
        domain: allowedDomains[3] ?? 'International Economics',
        rating: 1500,
        contestPts: 100,
        title: {
          id: 'Dampak Tarif Impor Negara Kecil',
          en: '',
        },
        statement: {
          id: 'Tentukan apakah setiap pernyataan berikut mengenai tarif impor spesifik oleh negara kecil ($P_w$ tetap) bernilai Benar atau Salah.',
          en: '',
        },
        rows: [
          {
            statement: { id: 'Surplus konsumen domestik berkurang.', en: '' },
            isTrue: true,
          },
          {
            statement: { id: 'Harga dunia turun akibat penurunan impor negara kecil.', en: '' },
            isTrue: false,
          },
          {
            statement: { id: 'Surplus produsen domestik meningkat.', en: '' },
            isTrue: true,
          },
          {
            statement: { id: 'Timbul kerugian bobot mati (deadweight loss) dari sisi produksi dan konsumsi.', en: '' },
            isTrue: true,
          },
        ],
        editorial: {
          id: 'Negara kecil adalah price taker di pasar dunia sehingga $P_w$ tetap; tarif menaikkan harga domestik, mengurangi surplus konsumen, menambah surplus produsen, dan memunculkan DWL.',
          en: '',
        },
      },
      {
        format: 'case_analysis',
        domain: allowedDomains[4] ?? 'Mathematical Economics',
        rating: 1650,
        contestPts: 100,
        title: {
          id: 'Optimisasi Produksi Cobb-Douglas',
          en: 'Cobb-Douglas Cost Minimization',
        },
        caseContext: {
          id: 'Sebuah perusahaan memiliki fungsi produksi $Q = A K^{\\alpha} L^{\\beta}$ dengan $\\alpha = 0{,}5$, $\\beta = 0{,}5$, dan $A = 2$. Harga sewa modal $r = 4$ dan upah tenaga kerja $w = 1$.',
          en: 'A firm has production function $Q = A K^{\\alpha} L^{\\beta}$ with $\\alpha = 0.5$, $\\beta = 0.5$, and $A = 2$. Factor prices are $r = 4$ and $w = 1$.',
        },
        parts: [
          {
            prompt: {
              id: 'Tentukan rasio input optimal $L/K$ untuk meminimalkan biaya produksi.',
              en: 'Derive the cost-minimizing input ratio $L/K$.',
            },
            maxPoints: 40,
            rubric: {
              id: 'Menyamakan $MRTS_{L,K} = w/r$ dan memperoleh $L = 4K$.',
              en: 'Sets $MRTS_{L,K} = w/r$ and derives $L = 4K$.',
            },
            referenceKey: {
              id: '$MRTS_{L,K} = \\frac{K}{L} = \\frac{1}{4} \\implies L = 4K$.',
              en: '$MRTS_{L,K} = \\frac{K}{L} = \\frac{1}{4} \\implies L = 4K$.',
            },
          },
          {
            prompt: {
              id: 'Turunkan fungsi biaya total jangka panjang $TC(Q)$ dan jelaskan skala hasil produksinya.',
              en: 'Derive the long-run total cost function $TC(Q)$ and state the returns to scale.',
            },
            maxPoints: 60,
            rubric: {
              id: 'Substitusi $L = 4K$ ke $Q = 2K^{0,5}L^{0,5}$ menghasilkan $TC(Q) = 2Q$ dengan CRS.',
              en: 'Substitutes $L = 4K$ into $Q = 2K^{0.5}L^{0.5}$ to get $TC(Q) = 2Q$ with constant returns to scale.',
            },
            referenceKey: {
              id: '$Q = 4K \\implies K = Q/4, L = Q \\implies TC(Q) = 4(Q/4) + 1(Q) = 2Q$ (Constant Returns to Scale).',
              en: '$Q = 4K \\implies K = Q/4, L = Q \\implies TC(Q) = 4(Q/4) + 1(Q) = 2Q$ (Constant Returns to Scale).',
            },
          },
        ],
      },
    ],
  };
}

export function buildCopyAiPromptText(
  allowedDomains: readonly string[] = ALLOWED_CONTEST_DOMAINS,
  allowedFormats: readonly string[] = ALLOWED_CONTEST_FORMATS
): string {
  const domainsStr = allowedDomains.map((d) => `"${d}"`).join(', ');
  const formatsStr = allowedFormats.map((f) => `"${f}"`).join(', ');

  return [
    'Kamu adalah asisten konversi soal PDF Olimpiade/Kompetisi Ekonomi ke format JSON resmi Peakconomics (Contest-Only).',
    'Keluarkan HANYA JSON valid (tanpa komentar tambahan di luar JSON) mengikuti skema berikut:',
    '',
    '```json',
    '{',
    '  "questions": [',
    '    {',
    '      "format": "multiple_choice",',
    '      "domain": "Microeconomics",',
    '      "rating": 1300,',
    '      "contestPts": 100,',
    '      "title": { "id": "Judul singkat soal", "en": "" },',
    '      "statement": { "id": "Teks soal lengkap dengan rumus $Q = A K^{\\\\alpha} L^{\\\\beta}$", "en": "" },',
    '      "options": [',
    '        { "key": "A", "id": "Pilihan A", "en": "" },',
    '        { "key": "B", "id": "Pilihan B", "en": "" }',
    '      ],',
    '      "correctKey": "A",',
    '      "editorial": { "id": "Pembahasan singkat (opsional)", "en": "" }',
    '    }',
    '  ]',
    '}',
    '```',
    '',
    'ATURAN WAJIB:',
    `1. allowed_domains (pilih persis salah satu): [${domainsStr}]`,
    `2. allowed_formats (pilih persis salah satu): [${formatsStr}]`,
    '3. ESCAPE LATEX: Setiap backslash LaTeX WAJIB ditulis ganda (\\\\) di dalam string JSON, misalnya "\\\\frac{1}{2}", "\\\\alpha", "\\\\beta", "\\\\Delta", "\\\\text{...}", "\\\\times", "\\\\right", "\\\\neq". Jangan biarkan satu backslash tunggal sebelum perintah LaTeX.',
    '4. BERSIHKAN PENOMORAN: Hapus nomor soal di awal teks (seperti "1. ", "2. ") dan huruf opsi di awal pilihan (seperti "A. ", "B. ").',
    '5. STRUKTUR PER FORMAT:',
    '   - multiple_choice: "statement" (id/en), "options" (2-6 item dengan key unik "A".."F"), "correctKey" sesuai salah satu key opsi.',
    '   - cause_effect: "premise" (id/en), "reason" (id/en), opsional "statement", "correctKey" ("A".."E").',
    '   - multi_statement: "statement" (id/en), tepat 4 item di "statements" (id/en, urutan 1-2-3-4), "correctKey" ("A".."E").',
    '   - true_false: "statement" (id/en), "rows" berisi 3-5 item { "statement": { "id": "...", "en": "" }, "isTrue": true/false } (WAJIB boolean true/false, bukan string).',
    '   - case_analysis / curves_calculations: "caseContext" (id/en), "parts" berisi 1-10 item { "prompt": { "id": "...", "en": "" }, "maxPoints": integer >= 1, opsional "rubric" & "referenceKey" }; total maxPoints WAJIB sama dengan contestPts.',
    '6. DWIBAHASA: Isi bahasa sesuai PDF sumber ("id", "en", atau keduanya). Kosongkan ("") atau hapus bahasa yang tidak ada; JANGAN mengisi judul kosong dengan kode CNT-xxxx atau teks placeholder.',
    '7. rating: integer 600-2600 (default 1300). contestPts (atau alias "weight"): bobot relatif soal (1-1000, default 100) yang otomatis dinormalisasi ke total 100 poin kontes. Kosongkan field "code" agar dibuat otomatis.',
    '8. Jangan sertakan tag <script>, "is_official", "is_contest_only", atau "visibility".',
    '',
    'Konversikan seluruh soal dari teks/PDF berikut ke format JSON di atas:',
  ].join('\n');
}

// ============================================================================
// B. Resilient Pre-Parser & LaTeX Escape Scanner / Repair
// ============================================================================

const VALID_JSON_ESCAPE_CHARS = new Set(['"', '\\', '/', 'b', 'f', 'n', 'r', 't', 'u']);
const FOUR_HEX_RE = /^[0-9a-fA-F]{4}/;

const SILENT_TRAP_PATTERNS: Record<'f' | 'b' | 't' | 'r' | 'n', RegExp> = {
  f: /^f(?:rac|orall|box)/,
  b: /^b(?:eta|egin|ar(?![a-zA-Z])|inom|oxed|ig|f(?![a-zA-Z])|ullet)/,
  t: /^t(?:ext|imes|o(?![a-zA-Z])|heta|au(?![a-zA-Z])|ilde|an(?![a-zA-Z])|riangle|op)/,
  r: /^r(?:ightarrow|ight|ho(?![a-zA-Z])|m(?![a-zA-Z])|angle)/,
  n: /^n(?:eq(?![a-zA-Z])|e(?![a-zA-Z])|u(?![a-zA-Z])|abla|eg(?![a-zA-Z])|otin|atural|orm|mid|leq|geq|sim|ot(?![a-zA-Z]))/,
};

function extractSampleToken(text: string, backslashIndex: number): string {
  const after = text.slice(backslashIndex + 1);
  const word = after.match(/^[a-zA-Z]+/)?.[0];
  if (word) return `\\${word}`;
  const ch = after[0] ?? '';
  return `\\${ch}`;
}

/**
 * Scans strictly inside JSON string literals for unescaped LaTeX backslashes
 * (both invalid JSON escapes like `\alpha`, `\Delta`, `\sqrt` and silent control-character
 * traps like `\frac`, `\beta`, `\text`, `\right`, `\neq`) while preserving already-escaped
 * `\\frac`, `\"`, and intentional `\n` paragraph breaks.
 */
export function scanLatexEscapesInJson(text: string): LatexScanResult {
  const flaggedIndices: number[] = [];
  const sampleSet = new Set<string>();
  const issueSamples: string[] = [];

  let inString = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (!inString) {
      if (ch === '"') {
        inString = true;
      }
      continue;
    }

    if (ch === '"') {
      inString = false;
      continue;
    }

    if (ch !== '\\') {
      continue;
    }

    const next = text[i + 1];
    if (next === undefined) {
      break;
    }

    // Already escaped backslash or quote -> advance past pair cleanly
    if (next === '\\' || next === '"') {
      i += 1;
      continue;
    }

    let flagged = false;

    if (!VALID_JSON_ESCAPE_CHARS.has(next)) {
      flagged = true;
    } else if (next === 'u') {
      const hex = text.slice(i + 2, i + 6);
      if (!FOUR_HEX_RE.test(hex)) {
        flagged = true;
      }
    } else if (next === 'f' || next === 'b' || next === 't' || next === 'r' || next === 'n') {
      const rest = text.slice(i + 1);
      if (SILENT_TRAP_PATTERNS[next].test(rest)) {
        flagged = true;
      }
    }

    if (flagged) {
      flaggedIndices.push(i);
      const token = extractSampleToken(text, i);
      if (!sampleSet.has(token) && issueSamples.length < 5) {
        sampleSet.add(token);
        issueSamples.push(token);
      }
    }

    // Skip over the character following `\` so it cannot terminate the string prematurely
    i += 1;
  }

  return {
    detectedLatexIssues: flaggedIndices.length,
    issueSamples,
    flaggedIndices,
  };
}

/**
 * Doubles ONLY the flagged single LaTeX backslashes inside JSON string literals,
 * preserving valid `\\`, `\"`, intentional `\n` paragraph breaks, and surrounding structure.
 */
export function repairLatexEscapes(raw: string): string {
  const scan = scanLatexEscapesInJson(raw);
  if (scan.flaggedIndices.length === 0) return raw;

  let out = '';
  let last = 0;
  for (const idx of scan.flaggedIndices) {
    out += raw.slice(last, idx) + '\\\\';
    last = idx + 1;
  }
  out += raw.slice(last);
  return out;
}

function stripBomAndOuterFences(raw: string): { text: string; strippedFences: boolean } {
  let work = raw.replace(/^\uFEFF/, '').trim();
  const leadingRe = /^```(?:json|JSON)?[ \t]*\r?\n?/;
  const trailingRe = /\r?\n?```[ \t]*$/;
  if (leadingRe.test(work) && trailingRe.test(work)) {
    work = work.replace(leadingRe, '').replace(trailingRe, '').trim();
    return { text: work, strippedFences: true };
  }
  return { text: work, strippedFences: false };
}

function extractSyntaxErrorDetail(text: string, err: unknown): JsonSyntaxErrorDetail {
  const rawMsg = err instanceof Error ? err.message : String(err);

  let line = 1;
  let column = 1;
  let offset = 0;

  const lineColMatch = rawMsg.match(/line\s+(\d+)\s+column\s+(\d+)/i);
  const posMatch = rawMsg.match(/position\s+(\d+)/i);

  if (lineColMatch) {
    line = Math.max(1, Number.parseInt(lineColMatch[1], 10) || 1);
    column = Math.max(1, Number.parseInt(lineColMatch[2], 10) || 1);
    // Compute offset from line/column for context snippet
    let curLine = 1;
    let idx = 0;
    while (idx < text.length && curLine < line) {
      if (text[idx] === '\n') curLine += 1;
      idx += 1;
    }
    offset = Math.min(text.length, idx + Math.max(0, column - 1));
  } else if (posMatch) {
    offset = Math.max(0, Math.min(text.length, Number.parseInt(posMatch[1], 10) || 0));
    let curLine = 1;
    let lastNewline = -1;
    for (let i = 0; i < offset; i += 1) {
      if (text[i] === '\n') {
        curLine += 1;
        lastNewline = i;
      }
    }
    line = curLine;
    column = offset - lastNewline;
  }

  const start = Math.max(0, offset - 24);
  const end = Math.min(text.length, offset + 24);
  const snippet = text.slice(start, end).replace(/\r?\n/g, '↵');

  return {
    line,
    column,
    snippet,
    message_en: `JSON syntax error at Line ${line}, Column ${column}: ${rawMsg}`,
    message_id: `Kesalahan sintaks JSON pada Baris ${line}, Kolom ${column}: ${rawMsg}`,
  };
}

export function preprocessContestJsonInput(raw: string): PreprocessResult {
  const { text: cleanedText, strippedFences } = stripBomAndOuterFences(raw);

  if (!cleanedText) {
    return {
      ok: false,
      cleanedText: '',
      strippedFences,
      detectedLatexIssues: 0,
      issueSamples: [],
      rawQuestions: [],
      syntaxError: null,
      rootError: {
        code: 'empty_input',
        message_en: 'Paste or upload JSON to validate.',
        message_id: 'Tempel atau unggah JSON untuk memvalidasi.',
      },
    };
  }

  const latexScan = scanLatexEscapesInJson(cleanedText);

  let parsed: unknown;
  try {
    parsed = JSON.parse(cleanedText);
  } catch (err) {
    return {
      ok: false,
      cleanedText,
      strippedFences,
      detectedLatexIssues: latexScan.detectedLatexIssues,
      issueSamples: latexScan.issueSamples,
      rawQuestions: [],
      syntaxError: extractSyntaxErrorDetail(cleanedText, err),
      rootError: null,
    };
  }

  let rawQuestions: unknown[] | null = null;
  if (Array.isArray(parsed)) {
    rawQuestions = parsed;
  } else if (
    parsed &&
    typeof parsed === 'object' &&
    !Array.isArray(parsed) &&
    Array.isArray((parsed as { questions?: unknown }).questions)
  ) {
    rawQuestions = (parsed as { questions: unknown[] }).questions;
  }

  if (!rawQuestions) {
    return {
      ok: false,
      cleanedText,
      strippedFences,
      detectedLatexIssues: latexScan.detectedLatexIssues,
      issueSamples: latexScan.issueSamples,
      rawQuestions: [],
      syntaxError: null,
      rootError: {
        code: 'invalid_root',
        message_en: 'JSON root must be an array of questions or an object containing a "questions" array.',
        message_id: 'Akar JSON harus berupa array soal atau objek yang memiliki array "questions".',
      },
    };
  }

  if (rawQuestions.length === 0) {
    return {
      ok: false,
      cleanedText,
      strippedFences,
      detectedLatexIssues: latexScan.detectedLatexIssues,
      issueSamples: latexScan.issueSamples,
      rawQuestions: [],
      syntaxError: null,
      rootError: {
        code: 'empty_questions',
        message_en: 'The "questions" array is empty. Add at least 1 question.',
        message_id: 'Array "questions" masih kosong. Tambahkan minimal 1 soal.',
      },
    };
  }

  if (rawQuestions.length > MAX_IMPORT_QUESTIONS) {
    return {
      ok: false,
      cleanedText,
      strippedFences,
      detectedLatexIssues: latexScan.detectedLatexIssues,
      issueSamples: latexScan.issueSamples,
      rawQuestions: [],
      syntaxError: null,
      rootError: {
        code: 'batch_limit_exceeded',
        message_en: `Maximum ${MAX_IMPORT_QUESTIONS} questions per import batch.`,
        message_id: `Maksimal ${MAX_IMPORT_QUESTIONS} soal per batch impor.`,
      },
    };
  }

  return {
    ok: true,
    cleanedText,
    strippedFences,
    detectedLatexIssues: latexScan.detectedLatexIssues,
    issueSamples: latexScan.issueSamples,
    rawQuestions,
    syntaxError: null,
    rootError: null,
  };
}

// ============================================================================
// C. Math-Safe Sanitizer, Domain Aliases & Per-Format Zod Validator
// ============================================================================

/**
 * Detects raw ASCII control characters caused by previously corrupted JSON LaTeX
 * escapes (`\b` -> `\u0008`, `\f` -> `\u000C`, stray `\r` -> `\u000D` not followed by `\n`).
 */
export function findCorruptedControlChars(value: string | null | undefined): string[] {
  if (!value) return [];
  const found: string[] = [];
  if (value.includes('\u0008')) found.push('\\b (backspace)');
  if (value.includes('\u000C')) found.push('\\f (form-feed)');
  if (/\r(?!\n)/.test(value)) found.push('\\r (carriage-return)');
  return found;
}

function collectCorruptedFields(
  value: unknown,
  pathPrefix: string,
  hits: Array<{ field: string; kinds: string[] }>
): void {
  if (typeof value === 'string') {
    const kinds = findCorruptedControlChars(value);
    if (kinds.length > 0) {
      hits.push({ field: pathPrefix, kinds });
    }
    return;
  }
  if (Array.isArray(value)) {
    for (let idx = 0; idx < value.length; idx += 1) {
      collectCorruptedFields(value[idx], `${pathPrefix}[${idx}]`, hits);
    }
    return;
  }
  if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      const nextPath = pathPrefix ? `${pathPrefix}.${k}` : k;
      collectCorruptedFields(v, nextPath, hits);
    }
  }
}

/**
 * Strips dangerous embedded HTML tags (`<script>`, `<iframe>`, `<object>`, `<embed>`,
 * `<style>`) and inline event attributes (`on*=`) inside HTML tags while preserving
 * literal `<` and `>` economics inequalities (e.g. `$x < y$`, `$P > MC$`).
 */
export function sanitizeRichText(raw: string): string {
  if (!raw) return '';
  let out = raw;
  out = out.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
  out = out.replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '');
  out = out.replace(/<object\b[^>]*>[\s\S]*?<\/object>/gi, '');
  out = out.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '');
  out = out.replace(/<embed\b[^>]*>/gi, '');
  // Strip inline on*= event handlers and javascript: URIs strictly inside HTML-like tags `<tag ...>`
  out = out.replace(/<[a-zA-Z][a-zA-Z0-9-]*\b[^>]*>/g, (tag) =>
    tag
      .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
      .replace(/\b(href|src)\s*=\s*(['"])\s*javascript:[^'"]*\2/gi, '$1=$2#$2')
  );
  return out;
}

export function resolveDomainAlias(raw: string): ContestImportDomain | null {
  const key = raw.trim().toLowerCase();
  return DOMAIN_ALIASES[key] ?? null;
}

const ALLOWED_DOMAIN_SET = new Set<string>(ALLOWED_CONTEST_DOMAINS);
const ALLOWED_FORMAT_SET = new Set<string>(ALLOWED_CONTEST_FORMATS);
const MCQ_KEYS_SET = new Set(['A', 'B', 'C', 'D', 'E', 'F']);
const AE_KEYS_SET = new Set(['A', 'B', 'C', 'D', 'E']);

const BilingualInputSchema = z.object({
  id: z.string().optional().nullable(),
  en: z.string().optional().nullable(),
});

function parseBilingual(
  raw: unknown,
  maxLen: number
): { value: BilingualText | null; invalidType: boolean; tooLong: boolean } {
  if (raw === undefined || raw === null) {
    return { value: null, invalidType: false, tooLong: false };
  }
  const parsed = BilingualInputSchema.safeParse(raw);
  if (!parsed.success) {
    return { value: null, invalidType: true, tooLong: false };
  }
  const cleanId =
    typeof parsed.data.id === 'string' && parsed.data.id.trim().length > 0
      ? sanitizeRichText(parsed.data.id).trim()
      : null;
  const cleanEn =
    typeof parsed.data.en === 'string' && parsed.data.en.trim().length > 0
      ? sanitizeRichText(parsed.data.en).trim()
      : null;

  const tooLong =
    (cleanId !== null && cleanId.length > maxLen) ||
    (cleanEn !== null && cleanEn.length > maxLen);

  return {
    value: cleanId || cleanEn ? { id: cleanId, en: cleanEn } : null,
    invalidType: false,
    tooLong,
  };
}

function stripUntrustedKeys(rawObj: Record<string, unknown>): Record<string, unknown> {
  const clean: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawObj)) {
    if (!UNTRUSTED_PRIVILEGE_KEYS.has(k)) {
      clean[k] = v;
    }
  }
  return clean;
}

function normalizeForDuplicateCheck(text: string | null | undefined): string {
  if (!text) return '';
  return text.trim().toLowerCase().replace(/\s+/g, ' ');
}

function getCoreTextFingerprint(q: NormalizedContestQuestion): string {
  if (q.format === 'cause_effect') {
    const p = q.premise?.id || q.premise?.en || '';
    const r = q.reason?.id || q.reason?.en || '';
    return normalizeForDuplicateCheck(`${p} || ${r}`);
  }
  if (q.format === 'case_analysis' || q.format === 'curves_calculations') {
    return normalizeForDuplicateCheck(q.caseContext?.id || q.caseContext?.en || '');
  }
  return normalizeForDuplicateCheck(q.statement?.id || q.statement?.en || '');
}

function getTitleFingerprint(q: NormalizedContestQuestion): string {
  return normalizeForDuplicateCheck(q.title.id || q.title.en || '');
}

export interface ExistingContestQuestionHint {
  code: string;
  titleId?: string;
  titleEn?: string;
  coreText?: string;
}

export interface ValidateBatchOptions {
  autoGenerateCodes: boolean;
  overwriteCodes: boolean;
  existingContestCodes?: string[];
  existingContestQuestions?: ExistingContestQuestionHint[];
}

export function previewAllocatedCodes(
  items: Array<{ code?: string | null }>,
  existingCodes: string[],
  options: { autoGenerate: boolean; overwriteExisting: boolean }
): Array<string | null> {
  const used = new Set<string>();
  let maxNum = 0;

  const registerNumeric = (code: string) => {
    const upper = code.trim().toUpperCase();
    if (!upper) return;
    used.add(upper);
    const m = upper.match(/^CNT-(\d+)$/);
    if (m) {
      const n = Number.parseInt(m[1], 10);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  };

  for (const c of existingCodes) {
    registerNumeric(c);
  }

  // Reserve explicit manual CNT- codes that will NOT be overwritten
  for (const item of items) {
    const rawCode = typeof item.code === 'string' ? item.code.trim().toUpperCase() : '';
    if (
      rawCode &&
      CONTEST_CODE_REGEX.test(rawCode) &&
      (!options.autoGenerate || !options.overwriteExisting)
    ) {
      registerNumeric(rawCode);
    }
  }

  let nextNum = maxNum + 1;

  return items.map((item) => {
    const rawCode = typeof item.code === 'string' ? item.code.trim().toUpperCase() : '';
    const shouldGenerate =
      options.autoGenerate && (options.overwriteExisting || rawCode.length === 0);

    if (!shouldGenerate) {
      return rawCode || null;
    }

    while (true) {
      const width = Math.max(4, String(nextNum).length);
      const candidate = `CNT-${String(nextNum).padStart(width, '0')}`;
      nextNum += 1;
      if (!used.has(candidate)) {
        used.add(candidate);
        return candidate;
      }
    }
  });
}

export function validateContestImportBatch(
  rawItems: unknown[],
  options: ValidateBatchOptions
): ValidatedImportRow[] {
  const existingCodeSet = new Set(
    (options.existingContestCodes ?? []).map((c) => c.trim().toUpperCase()).filter(Boolean)
  );

  // Preliminary pass to compute code allocation previews cleanly
  const prelimCodes = rawItems.map((item) => ({
    code:
      item && typeof item === 'object' && !Array.isArray(item) && typeof (item as { code?: unknown }).code === 'string'
        ? (item as { code: string }).code
        : null,
  }));
  const allocatedPreview = previewAllocatedCodes(prelimCodes, options.existingContestCodes ?? [], {
    autoGenerate: options.autoGenerateCodes,
    overwriteExisting: options.overwriteCodes,
  });

  const seenManualCodes = new Map<string, number>();
  const rows: ValidatedImportRow[] = [];

  for (let i = 0; i < rawItems.length; i += 1) {
    const rawEntry = rawItems[i];
    const errors: ImportFieldIssue[] = [];
    const warnings: ImportWarning[] = [];

    if (!rawEntry || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) {
      rows.push({
        index: i,
        raw: {},
        normalized: null,
        allocatedCode: allocatedPreview[i] ?? null,
        errors: [
          {
            field: 'root',
            code: 'invalid_object',
            message_en: 'Question entry must be a JSON object.',
            message_id: 'Setiap entri soal harus berupa objek JSON.',
          },
        ],
        warnings: [],
        isValid: false,
      });
      continue;
    }

    const cleanRaw = stripUntrustedKeys(rawEntry as Record<string, unknown>);

    // 0. Post-parse control-character sanity check (catches previously corrupted `\b`, `\f`, stray `\r` LaTeX commands)
    const corruptedHits: Array<{ field: string; kinds: string[] }> = [];
    collectCorruptedFields(cleanRaw, '', corruptedHits);
    for (const hit of corruptedHits) {
      const joined = hit.kinds.join(', ');
      errors.push({
        field: hit.field || 'text',
        code: 'corrupted_latex_escape',
        message_en: `Corrupted control character (${joined}) detected in "${hit.field || 'text'}". Unescaped LaTeX commands like \\beta, \\frac, or \\right must use double backslashes (\\\\).`,
        message_id: `Karakter kontrol rusak (${joined}) terdeteksi pada "${hit.field || 'text'}". Perintah LaTeX seperti \\beta, \\frac, atau \\right wajib memakai backslash ganda (\\\\).`,
      });
    }

    // 1. Format
    const rawFormat = typeof cleanRaw.format === 'string' ? cleanRaw.format.trim() : '';
    const formatValid = ALLOWED_FORMAT_SET.has(rawFormat);
    if (!formatValid) {
      errors.push({
        field: 'format',
        code: 'invalid_format',
        message_en: `Invalid format "${rawFormat || '(empty)'}". Allowed: ${ALLOWED_CONTEST_FORMATS.join(', ')}.`,
        message_id: `Format tidak valid "${rawFormat || '(kosong)'}". Diizinkan: ${ALLOWED_CONTEST_FORMATS.join(', ')}.`,
      });
    }
    const format = (formatValid ? rawFormat : 'multiple_choice') as ContestImportFormat;

    // 2. Domain (with alias detection)
    const rawDomain = typeof cleanRaw.domain === 'string' ? cleanRaw.domain.trim() : '';
    let domainValid = ALLOWED_DOMAIN_SET.has(rawDomain);
    if (!domainValid) {
      const alias = rawDomain ? resolveDomainAlias(rawDomain) : null;
      if (alias) {
        errors.push({
          field: 'domain',
          code: 'domain_alias',
          suggestedDomain: alias,
          message_en: `Unrecognized domain "${rawDomain}". Did you mean "${alias}"?`,
          message_id: `Domain "${rawDomain}" tidak dikenali. Maksud Anda "${alias}"?`,
        });
      } else {
        errors.push({
          field: 'domain',
          code: 'invalid_domain',
          message_en: `Invalid domain "${rawDomain || '(empty)'}". Allowed: ${ALLOWED_CONTEST_DOMAINS.join(', ')}.`,
          message_id: `Domain tidak valid "${rawDomain || '(kosong)'}". Diizinkan: ${ALLOWED_CONTEST_DOMAINS.join(', ')}.`,
        });
      }
    }
    const domain = (domainValid ? rawDomain : 'Microeconomics') as ContestImportDomain;

    // 3. Code (strict CNT- prefix & PKO-/PKC- rejection)
    const rawCodeInput = typeof cleanRaw.code === 'string' ? cleanRaw.code.trim() : '';
    const manualCodeUpper = rawCodeInput.toUpperCase();
    const willAutoGenerate =
      options.autoGenerateCodes && (options.overwriteCodes || manualCodeUpper.length === 0);

    let effectiveManualCode: string | null = null;
    if (!willAutoGenerate) {
      if (!manualCodeUpper) {
        errors.push({
          field: 'code',
          code: 'code_required',
          message_en: 'Contest code (CNT-xxxx) is required when auto-generation is disabled.',
          message_id: 'Kode kontes (CNT-xxxx) wajib diisi saat pembuatan kode otomatis dimatikan.',
        });
      } else if (PUBLIC_PREFIX_REGEX.test(manualCodeUpper)) {
        errors.push({
          field: 'code',
          code: 'public_prefix_forbidden',
          message_en: 'Public prefixes (PKO-/PKC-) are forbidden in contest imports. Use CNT-.',
          message_id: 'Awalan publik (PKO-/PKC-) dilarang dalam impor kontes. Gunakan CNT-.',
        });
      } else if (!CONTEST_CODE_REGEX.test(manualCodeUpper)) {
        errors.push({
          field: 'code',
          code: 'invalid_code',
          message_en: 'Code must match CNT-[A-Z0-9-]{2,16} (e.g. CNT-0101).',
          message_id: 'Kode harus sesuai pola CNT-[A-Z0-9-]{2,16} (mis. CNT-0101).',
        });
      } else {
        effectiveManualCode = manualCodeUpper;
        if (seenManualCodes.has(manualCodeUpper)) {
          const firstIdx = seenManualCodes.get(manualCodeUpper)! + 1;
          errors.push({
            field: 'code',
            code: 'duplicate_code_in_batch',
            message_en: `Duplicate code "${manualCodeUpper}" (already used by row #${firstIdx}).`,
            message_id: `Kode duplikat "${manualCodeUpper}" (sudah digunakan di baris #${firstIdx}).`,
          });
        } else {
          seenManualCodes.set(manualCodeUpper, i);
        }
        if (existingCodeSet.has(manualCodeUpper)) {
          errors.push({
            field: 'code',
            code: 'duplicate_code_in_contest',
            message_en: `Code "${manualCodeUpper}" is already attached to this contest.`,
            message_id: `Kode "${manualCodeUpper}" sudah terlampir di kontes ini.`,
          });
        }
      }
    }

    // 4. Rating (600..2600, default 1300)
    let rating = 1300;
    if (cleanRaw.rating !== undefined && cleanRaw.rating !== null && cleanRaw.rating !== '') {
      const rCheck = z.number().int().min(600).max(2600).safeParse(cleanRaw.rating);
      if (!rCheck.success) {
        errors.push({
          field: 'rating',
          code: 'invalid_rating',
          message_en: 'Rating must be an integer between 600 and 2600.',
          message_id: 'Rating harus bilangan bulat antara 600 sampai 2600.',
        });
      } else {
        rating = rCheck.data;
      }
    }

    // 5. Title (code-placeholder guard via localize.ts)
    const rawTitleParsed = parseBilingual(cleanRaw.title, 180);
    const codeForPlaceholderCheck = effectiveManualCode ?? allocatedPreview[i] ?? null;
    const cleanTitleId =
      rawTitleParsed.value?.id && !isMissingOrCodePlaceholder(rawTitleParsed.value.id, codeForPlaceholderCheck)
        ? rawTitleParsed.value.id
        : null;
    const cleanTitleEn =
      rawTitleParsed.value?.en && !isMissingOrCodePlaceholder(rawTitleParsed.value.en, codeForPlaceholderCheck)
        ? rawTitleParsed.value.en
        : null;

    if (rawTitleParsed.invalidType) {
      errors.push({
        field: 'title',
        code: 'invalid_title',
        message_en: 'Title must be an object with "id" and/or "en" strings.',
        message_id: 'Judul harus berupa objek dengan string "id" dan/atau "en".',
      });
    } else if (rawTitleParsed.tooLong) {
      errors.push({
        field: 'title',
        code: 'title_too_long',
        message_en: 'Title must be at most 180 characters.',
        message_id: 'Judul maksimal 180 karakter.',
      });
    } else if (!cleanTitleId && !cleanTitleEn) {
      errors.push({
        field: 'title',
        code: 'title_required',
        message_en: 'Enter a real title in Indonesian or English (not blank or the problem code).',
        message_id: 'Masukkan judul asli dalam Bahasa Indonesia atau Bahasa Inggris (bukan kosong atau kode soal).',
      });
    }

    // 6. Optional source, editorial, hint
    let source: string | null = null;
    if (cleanRaw.source !== undefined && cleanRaw.source !== null) {
      if (typeof cleanRaw.source !== 'string') {
        errors.push({
          field: 'source',
          code: 'invalid_source',
          message_en: 'Source must be a string.',
          message_id: 'Sumber harus berupa teks.',
        });
      } else {
        const sClean = sanitizeRichText(cleanRaw.source).trim();
        if (sClean.length > 120) {
          errors.push({
            field: 'source',
            code: 'source_too_long',
            message_en: 'Source must be at most 120 characters.',
            message_id: 'Sumber maksimal 120 karakter.',
          });
        } else if (sClean) {
          source = sClean;
        }
      }
    }

    const editorialParsed = parseBilingual(cleanRaw.editorial, 20_000);
    if (editorialParsed.invalidType) {
      errors.push({
        field: 'editorial',
        code: 'invalid_editorial',
        message_en: 'Editorial must be an object with "id" and/or "en" strings.',
        message_id: 'Pembahasan harus berupa objek dengan string "id" dan/atau "en".',
      });
    } else if (editorialParsed.tooLong) {
      errors.push({
        field: 'editorial',
        code: 'editorial_too_long',
        message_en: 'Editorial must be at most 20,000 characters.',
        message_id: 'Pembahasan maksimal 20.000 karakter.',
      });
    }

    const hintParsed = parseBilingual(cleanRaw.hint, 1_000);
    if (hintParsed.invalidType) {
      errors.push({
        field: 'hint',
        code: 'invalid_hint',
        message_en: 'Hint must be an object with "id" and/or "en" strings.',
        message_id: 'Petunjuk harus berupa objek dengan string "id" dan/atau "en".',
      });
    } else if (hintParsed.tooLong) {
      errors.push({
        field: 'hint',
        code: 'hint_too_long',
        message_en: 'Hint must be at most 1,000 characters.',
        message_id: 'Petunjuk maksimal 1.000 karakter.',
      });
    }

    // 7. Explicit contestPts (or optional `weight` alias) parsing (validated against essay sum below if essay)
    let explicitContestPts: number | null = null;
    const rawWeightVal =
      cleanRaw.contestPts !== undefined && cleanRaw.contestPts !== null && cleanRaw.contestPts !== ''
        ? cleanRaw.contestPts
        : cleanRaw.weight;
    if (rawWeightVal !== undefined && rawWeightVal !== null && rawWeightVal !== '') {
      const pCheck = z.number().int().min(1).max(1000).safeParse(rawWeightVal);
      if (!pCheck.success) {
        errors.push({
          field: cleanRaw.contestPts !== undefined ? 'contestPts' : 'weight',
          code: 'invalid_contest_pts',
          message_en: 'contestPts / weight must be an integer between 1 and 1000.',
          message_id: 'contestPts / weight harus bilangan bulat antara 1 sampai 1000.',
        });
      } else {
        explicitContestPts = pCheck.data;
      }
    }

    // 8. Format-specific rules
    let contestPts = explicitContestPts ?? 100;
    let statement: BilingualText | undefined;
    let optionsList: NormalizedMultipleChoiceOption[] | undefined;
    let correctKey: 'A' | 'B' | 'C' | 'D' | 'E' | 'F' | undefined;
    let premise: BilingualText | undefined;
    let reason: BilingualText | undefined;
    let statements4: [BilingualText, BilingualText, BilingualText, BilingualText] | undefined;
    let tfRows: NormalizedTrueFalseRow[] | undefined;
    let caseContext: BilingualText | undefined;
    let essayParts: NormalizedEssayPart[] | undefined;

    if (format === 'multiple_choice') {
      const stmtParsed = parseBilingual(cleanRaw.statement, 20_000);
      if (stmtParsed.invalidType || !stmtParsed.value) {
        errors.push({
          field: 'statement',
          code: 'statement_required',
          message_en: 'Multiple choice requires a non-empty statement (id or en).',
          message_id: 'Pilihan ganda memerlukan teks soal (id atau en) yang tidak kosong.',
        });
      } else if (stmtParsed.tooLong) {
        errors.push({
          field: 'statement',
          code: 'statement_too_long',
          message_en: 'Statement is too long (max 20,000 characters).',
          message_id: 'Teks soal terlalu panjang (maksimal 20.000 karakter).',
        });
      } else {
        statement = stmtParsed.value;
      }

      if (!Array.isArray(cleanRaw.options) || cleanRaw.options.length < 2 || cleanRaw.options.length > 6) {
        errors.push({
          field: 'options',
          code: 'invalid_options_count',
          message_en: 'Multiple choice requires between 2 and 6 options.',
          message_id: 'Pilihan ganda memerlukan 2 sampai 6 opsi jawaban.',
        });
      } else {
        const seenKeys = new Set<string>();
        const built: NormalizedMultipleChoiceOption[] = [];
        for (let oi = 0; oi < cleanRaw.options.length; oi += 1) {
          const opt = cleanRaw.options[oi];
          if (!opt || typeof opt !== 'object' || Array.isArray(opt)) {
            errors.push({
              field: `options[${oi}]`,
              code: 'invalid_option',
              message_en: `Option #${oi + 1} must be an object.`,
              message_id: `Opsi #${oi + 1} harus berupa objek.`,
            });
            continue;
          }
          const oRec = opt as Record<string, unknown>;
          const rawKey = typeof oRec.key === 'string' ? oRec.key.trim().toUpperCase() : '';
          if (!MCQ_KEYS_SET.has(rawKey)) {
            errors.push({
              field: `options[${oi}].key`,
              code: 'invalid_option_key',
              message_en: `Option #${oi + 1} key must be A through F.`,
              message_id: `Key opsi #${oi + 1} harus A sampai F.`,
            });
            continue;
          }
          if (seenKeys.has(rawKey)) {
            errors.push({
              field: `options[${oi}].key`,
              code: 'duplicate_option_key',
              message_en: `Duplicate option key "${rawKey}".`,
              message_id: `Key opsi duplikat "${rawKey}".`,
            });
            continue;
          }
          seenKeys.add(rawKey);
          const optText = parseBilingual({ id: oRec.id, en: oRec.en }, 4_000);
          if (optText.invalidType || !optText.value) {
            errors.push({
              field: `options[${oi}]`,
              code: 'option_text_required',
              message_en: `Option ${rawKey} must have non-empty "id" or "en" text.`,
              message_id: `Opsi ${rawKey} harus memiliki teks "id" atau "en".`,
            });
            continue;
          }
          built.push({
            key: rawKey as NormalizedMultipleChoiceOption['key'],
            id: optText.value.id,
            en: optText.value.en,
          });
        }
        optionsList = built;

        const ck = typeof cleanRaw.correctKey === 'string' ? cleanRaw.correctKey.trim().toUpperCase() : '';
        if (!ck || !seenKeys.has(ck)) {
          errors.push({
            field: 'correctKey',
            code: 'invalid_correct_key',
            message_en: `correctKey "${ck || '(empty)'}" must match one of the option keys (${Array.from(seenKeys).join(', ') || 'A..F'}).`,
            message_id: `correctKey "${ck || '(kosong)'}" harus cocok dengan salah satu key opsi (${Array.from(seenKeys).join(', ') || 'A..F'}).`,
          });
        } else {
          correctKey = ck as NormalizedContestQuestion['correctKey'];
        }
      }
    } else if (format === 'cause_effect') {
      const premParsed = parseBilingual(cleanRaw.premise, 10_000);
      const reasParsed = parseBilingual(cleanRaw.reason, 10_000);
      const optStmtParsed = parseBilingual(cleanRaw.statement, 10_000);

      if (premParsed.invalidType || !premParsed.value) {
        errors.push({
          field: 'premise',
          code: 'premise_required',
          message_en: 'Cause & Effect requires a non-empty "premise" (id or en).',
          message_id: 'Sebab-Akibat memerlukan "premise" (pernyataan) dalam id atau en.',
        });
      } else {
        premise = premParsed.value;
      }

      if (reasParsed.invalidType || !reasParsed.value) {
        errors.push({
          field: 'reason',
          code: 'reason_required',
          message_en: 'Cause & Effect requires a non-empty "reason" (id or en).',
          message_id: 'Sebab-Akibat memerlukan "reason" (alasan) dalam id atau en.',
        });
      } else {
        reason = reasParsed.value;
      }

      if (optStmtParsed.value) {
        statement = optStmtParsed.value;
      }

      const ck = typeof cleanRaw.correctKey === 'string' ? cleanRaw.correctKey.trim().toUpperCase() : '';
      if (!AE_KEYS_SET.has(ck)) {
        errors.push({
          field: 'correctKey',
          code: 'invalid_correct_key',
          message_en: 'Cause & Effect correctKey must be one of A, B, C, D, or E.',
          message_id: 'correctKey Sebab-Akibat harus salah satu dari A, B, C, D, atau E.',
        });
      } else {
        correctKey = ck as 'A' | 'B' | 'C' | 'D' | 'E';
      }
    } else if (format === 'multi_statement') {
      const stmtParsed = parseBilingual(cleanRaw.statement, 10_000);
      if (stmtParsed.invalidType) {
        errors.push({
          field: 'statement',
          code: 'invalid_statement',
          message_en: 'Statement must be an object with "id" and/or "en" strings.',
          message_id: 'Teks soal harus berupa objek dengan string "id" dan/atau "en".',
        });
      } else if (stmtParsed.value) {
        statement = stmtParsed.value;
      } else {
        // Default stem matching OSN Kompleks 1-2-3-4 convention if omitted
        statement = {
          id: 'Perhatikan pernyataan-pernyataan berikut:',
          en: 'Consider the following statements:',
        };
      }

      if (!Array.isArray(cleanRaw.statements) || cleanRaw.statements.length !== 4) {
        errors.push({
          field: 'statements',
          code: 'invalid_statements_count',
          message_en: 'Multi-Statement (1-2-3-4) requires exactly 4 statements.',
          message_id: 'Kompleks 1-2-3-4 wajib memiliki tepat 4 pernyataan.',
        });
      } else {
        const items4: BilingualText[] = [];
        for (let si = 0; si < 4; si += 1) {
          const sp = parseBilingual(cleanRaw.statements[si], 4_000);
          if (sp.invalidType || !sp.value) {
            errors.push({
              field: `statements[${si}]`,
              code: 'statement_item_required',
              message_en: `Statement (${si + 1}) must have non-empty "id" or "en" text.`,
              message_id: `Pernyataan (${si + 1}) harus memiliki teks "id" atau "en".`,
            });
          } else {
            items4.push(sp.value);
          }
        }
        if (items4.length === 4) {
          statements4 = items4 as [BilingualText, BilingualText, BilingualText, BilingualText];
        }
      }

      const ck = typeof cleanRaw.correctKey === 'string' ? cleanRaw.correctKey.trim().toUpperCase() : '';
      if (!AE_KEYS_SET.has(ck)) {
        errors.push({
          field: 'correctKey',
          code: 'invalid_correct_key',
          message_en: 'Multi-Statement correctKey must be one of A, B, C, D, or E.',
          message_id: 'correctKey Kompleks 1-2-3-4 harus salah satu dari A, B, C, D, atau E.',
        });
      } else {
        correctKey = ck as 'A' | 'B' | 'C' | 'D' | 'E';
      }
    } else if (format === 'true_false') {
      const stmtParsed = parseBilingual(cleanRaw.statement, 10_000);
      if (stmtParsed.invalidType || !stmtParsed.value) {
        errors.push({
          field: 'statement',
          code: 'statement_required',
          message_en: 'True/False requires a non-empty stem "statement" (id or en).',
          message_id: 'Benar-Salah memerlukan teks pengantar "statement" (id atau en).',
        });
      } else {
        statement = stmtParsed.value;
      }

      if (!Array.isArray(cleanRaw.rows) || cleanRaw.rows.length < 3 || cleanRaw.rows.length > 5) {
        errors.push({
          field: 'rows',
          code: 'invalid_rows_count',
          message_en: 'True/False requires between 3 and 5 rows.',
          message_id: 'Benar-Salah memerlukan 3 sampai 5 baris pernyataan.',
        });
      } else {
        const builtRows: NormalizedTrueFalseRow[] = [];
        for (let ri = 0; ri < cleanRaw.rows.length; ri += 1) {
          const rObj = cleanRaw.rows[ri];
          if (!rObj || typeof rObj !== 'object' || Array.isArray(rObj)) {
            errors.push({
              field: `rows[${ri}]`,
              code: 'invalid_row',
              message_en: `Row #${ri + 1} must be an object with "statement" and boolean "isTrue".`,
              message_id: `Baris #${ri + 1} harus berupa objek dengan "statement" dan boolean "isTrue".`,
            });
            continue;
          }
          const rec = rObj as Record<string, unknown>;
          const rp = parseBilingual(rec.statement, 4_000);
          if (rp.invalidType || !rp.value) {
            errors.push({
              field: `rows[${ri}].statement`,
              code: 'row_statement_required',
              message_en: `Row #${ri + 1} statement must have non-empty "id" or "en" text.`,
              message_id: `Pernyataan baris #${ri + 1} harus memiliki teks "id" atau "en".`,
            });
          }
          if (typeof rec.isTrue !== 'boolean') {
            errors.push({
              field: `rows[${ri}].isTrue`,
              code: 'invalid_boolean',
              message_en: `Row #${ri + 1} "isTrue" must be a strict boolean (true or false, not string or number).`,
              message_id: `Field "isTrue" baris #${ri + 1} harus boolean murni (true atau false, bukan string atau angka).`,
            });
          }
          if (rp.value && typeof rec.isTrue === 'boolean') {
            builtRows.push({ statement: rp.value, isTrue: rec.isTrue });
          }
        }
        tfRows = builtRows;
      }
    } else if (format === 'case_analysis' || format === 'curves_calculations') {
      const ctxParsed = parseBilingual(cleanRaw.caseContext, 20_000);
      if (ctxParsed.invalidType || !ctxParsed.value) {
        errors.push({
          field: 'caseContext',
          code: 'case_context_required',
          message_en: 'Essay requires a non-empty "caseContext" (id or en).',
          message_id: 'Esai memerlukan "caseContext" (konteks kasus) dalam id atau en.',
        });
      } else {
        caseContext = ctxParsed.value;
      }

      if (!Array.isArray(cleanRaw.parts) || cleanRaw.parts.length < 1 || cleanRaw.parts.length > 10) {
        errors.push({
          field: 'parts',
          code: 'invalid_parts_count',
          message_en: 'Essay requires between 1 and 10 sub-question parts.',
          message_id: 'Esai memerlukan 1 sampai 10 sub-soal (parts).',
        });
      } else {
        const builtParts: NormalizedEssayPart[] = [];
        let partSum = 0;
        for (let pi = 0; pi < cleanRaw.parts.length; pi += 1) {
          const pObj = cleanRaw.parts[pi];
          if (!pObj || typeof pObj !== 'object' || Array.isArray(pObj)) {
            errors.push({
              field: `parts[${pi}]`,
              code: 'invalid_part',
              message_en: `Part #${pi + 1} must be an object.`,
              message_id: `Sub-soal #${pi + 1} harus berupa objek.`,
            });
            continue;
          }
          const rec = pObj as Record<string, unknown>;
          const pp = parseBilingual(rec.prompt, 10_000);
          if (pp.invalidType || !pp.value) {
            errors.push({
              field: `parts[${pi}].prompt`,
              code: 'part_prompt_required',
              message_en: `Part #${pi + 1} requires a non-empty "prompt" (id or en).`,
              message_id: `Sub-soal #${pi + 1} memerlukan "prompt" (id atau en).`,
            });
          }
          const mpCheck = z.number().int().min(1).max(1000).safeParse(rec.maxPoints);
          if (!mpCheck.success) {
            errors.push({
              field: `parts[${pi}].maxPoints`,
              code: 'invalid_part_points',
              message_en: `Part #${pi + 1} maxPoints must be an integer between 1 and 1000.`,
              message_id: `maxPoints sub-soal #${pi + 1} harus bilangan bulat antara 1 sampai 1000.`,
            });
          }
          const rubParsed = parseBilingual(rec.rubric, 5_000);
          if (rubParsed.invalidType) {
            errors.push({
              field: `parts[${pi}].rubric`,
              code: 'invalid_rubric',
              message_en: `Part #${pi + 1} rubric must be an object with "id" and/or "en".`,
              message_id: `Rubrik sub-soal #${pi + 1} harus berupa objek dengan "id" dan/atau "en".`,
            });
          }
          const refParsed = parseBilingual(rec.referenceKey, 10_000);
          if (refParsed.invalidType) {
            errors.push({
              field: `parts[${pi}].referenceKey`,
              code: 'invalid_reference_key',
              message_en: `Part #${pi + 1} referenceKey must be an object with "id" and/or "en".`,
              message_id: `Kunci referensi sub-soal #${pi + 1} harus berupa objek dengan "id" dan/atau "en".`,
            });
          }

          if (pp.value && mpCheck.success) {
            partSum += mpCheck.data;
            builtParts.push({
              prompt: pp.value,
              maxPoints: mpCheck.data,
              ...(rubParsed.value ? { rubric: rubParsed.value } : {}),
              ...(refParsed.value ? { referenceKey: refParsed.value } : {}),
            });
          }
        }

        essayParts = builtParts;

        if (builtParts.length === cleanRaw.parts.length && partSum > 0) {
          if (explicitContestPts === null) {
            if (partSum > 1000) {
              errors.push({
                field: 'contestPts',
                code: 'essay_sum_exceeds_max',
                message_en: `Sum of part points (${partSum}) exceeds maximum 1000.`,
                message_id: `Jumlah poin sub-soal (${partSum}) melebihi batas maksimal 1000.`,
              });
            } else {
              contestPts = partSum;
            }
          } else if (partSum !== explicitContestPts) {
            errors.push({
              field: 'contestPts',
              code: 'essay_points_mismatch',
              message_en: `Sum of part points (${partSum}) must equal contestPts (${explicitContestPts}).`,
              message_id: `Jumlah poin sub-soal (${partSum}) harus sama dengan contestPts (${explicitContestPts}).`,
            });
          }
        }
      }
    }

    const isValid = errors.length === 0;
    const normalized: NormalizedContestQuestion | null = isValid
      ? {
          format,
          domain,
          code: effectiveManualCode,
          contestPts,
          rating,
          title: { id: cleanTitleId, en: cleanTitleEn },
          source,
          editorial: editorialParsed.value,
          hint: hintParsed.value,
          ...(statement ? { statement } : {}),
          ...(optionsList ? { options: optionsList } : {}),
          ...(correctKey ? { correctKey } : {}),
          ...(premise ? { premise } : {}),
          ...(reason ? { reason } : {}),
          ...(statements4 ? { statements: statements4 } : {}),
          ...(tfRows ? { rows: tfRows } : {}),
          ...(caseContext ? { caseContext } : {}),
          ...(essayParts ? { parts: essayParts } : {}),
        }
      : null;

    rows.push({
      index: i,
      raw: cleanRaw,
      normalized,
      allocatedCode: allocatedPreview[i] ?? null,
      errors,
      warnings,
      isValid,
    });
  }

  // Duplicate content detection pass (non-blocking amber warnings)
  const existingTitles = new Map<string, string>();
  const existingBodies = new Map<string, string>();
  for (const ex of options.existingContestQuestions ?? []) {
    const tId = normalizeForDuplicateCheck(ex.titleId);
    const tEn = normalizeForDuplicateCheck(ex.titleEn);
    const core = normalizeForDuplicateCheck(ex.coreText);
    if (tId && !isMissingOrCodePlaceholder(ex.titleId, ex.code)) existingTitles.set(tId, ex.code);
    if (tEn && !isMissingOrCodePlaceholder(ex.titleEn, ex.code)) existingTitles.set(tEn, ex.code);
    if (core && core.length >= 16) existingBodies.set(core, ex.code);
  }

  const batchTitles = new Map<string, number>();
  const batchBodies = new Map<string, number>();

  for (const row of rows) {
    if (!row.normalized) continue;
    const titleFp = getTitleFingerprint(row.normalized);
    const coreFp = getCoreTextFingerprint(row.normalized);

    const matchedContestCode =
      (titleFp ? existingTitles.get(titleFp) : undefined) ??
      (coreFp.length >= 16 ? existingBodies.get(coreFp) : undefined);

    if (matchedContestCode) {
      row.warnings.push({
        code: 'duplicate_in_contest',
        refLabel: matchedContestCode,
        message_en: `Possible duplicate of existing contest question ${matchedContestCode}.`,
        message_id: `Kemungkinan duplikat dari soal kontes yang sudah ada (${matchedContestCode}).`,
      });
    }

    const matchedBatchIdx =
      (titleFp ? batchTitles.get(titleFp) : undefined) ??
      (coreFp.length >= 16 ? batchBodies.get(coreFp) : undefined);

    if (matchedBatchIdx !== undefined) {
      const refNum = `#${matchedBatchIdx + 1}`;
      row.warnings.push({
        code: 'duplicate_in_batch',
        refLabel: refNum,
        message_en: `Possible duplicate of row ${refNum} in this batch.`,
        message_id: `Kemungkinan duplikat dari baris ${refNum} dalam batch ini.`,
      });
    } else {
      if (titleFp) batchTitles.set(titleFp, row.index);
      if (coreFp.length >= 16) batchBodies.set(coreFp, row.index);
    }
  }

  return rows;
}

/**
 * Rewrites unrecognized domain strings that match `DOMAIN_ALIASES` inside the JSON text
 * and returns the formatted JSON string plus count of mapped items.
 */
export function autoMapDomainsInJson(raw: string): { text: string; mappedCount: number } {
  const pre = preprocessContestJsonInput(raw);
  if (!pre.cleanedText || pre.syntaxError) {
    return { text: raw, mappedCount: 0 };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(pre.cleanedText);
  } catch {
    return { text: raw, mappedCount: 0 };
  }

  const list = Array.isArray(parsed)
    ? parsed
    : parsed &&
        typeof parsed === 'object' &&
        Array.isArray((parsed as { questions?: unknown }).questions)
      ? (parsed as { questions: unknown[] }).questions
      : null;

  if (!list) return { text: raw, mappedCount: 0 };

  let mappedCount = 0;
  for (const item of list) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) continue;
    const rec = item as Record<string, unknown>;
    if (typeof rec.domain === 'string' && !ALLOWED_DOMAIN_SET.has(rec.domain.trim())) {
      const mapped = resolveDomainAlias(rec.domain);
      if (mapped) {
        rec.domain = mapped;
        mappedCount += 1;
      }
    }
  }

  if (mappedCount === 0) return { text: raw, mappedCount: 0 };
  return { text: JSON.stringify(parsed, null, 2), mappedCount };
}

// ============================================================================
// D. Field-Mapping Adapter -> Exact Live Supabase DB Record Shape
// ============================================================================

/**
 * Maps a validated, sanitized contest question onto the EXACT live `public.problems` +
 * `public.problem_keys` + `public.problem_secrets` structure used by
 * `EmbeddedQuestionDrawer` (`+ Create New Question -> Save & Attach`).
 *
 * Strictly omits privilege columns (`is_official`, `visibility`, `status`, `author_id`),
 * which are hardcoded server-side inside the PostgreSQL `bulk_import_contest_questions` RPC.
 */
export function mapNormalizedToDbRecord(
  item: NormalizedContestQuestion,
  allocatedCode: string | null = item.code
): MappedContestDbRecord {
  const dbDomain = DOMAIN_TO_DB_ENUM[item.domain];
  const { format, questionFormat } = FORMAT_TO_DB_SPEC[item.format];

  const titleId =
    item.title.id && !isMissingOrCodePlaceholder(item.title.id, allocatedCode)
      ? item.title.id.trim()
      : '';
  const titleEn =
    item.title.en && !isMissingOrCodePlaceholder(item.title.en, allocatedCode)
      ? item.title.en.trim()
      : '';

  const editorialId = item.editorial?.id?.trim() ?? '';
  const editorialEn = item.editorial?.en?.trim() ?? '';
  const hintId = item.hint?.id?.trim() || null;
  const hintEn = item.hint?.en?.trim() || null;

  if (item.format === 'multiple_choice') {
    const mcqOptions: McqOption[] = (item.options ?? []).map((o) => ({
      id: o.key,
      labelId: o.id ?? '',
      labelEn: o.en ?? '',
    }));
    const answerKey: AnswerKey = {
      format: 'MCQ',
      multiSelect: false,
      options: mcqOptions,
      correctOptionIds: item.correctKey ? [item.correctKey] : [],
    };
    return {
      code: allocatedCode,
      domain: dbDomain,
      format,
      question_format: questionFormat,
      format_payload: null,
      essay_parts: null,
      rating: item.rating,
      points: item.contestPts,
      contest_points: item.contestPts,
      source: item.source,
      hint_id: hintId,
      hint_en: hintEn,
      statements: {
        id: { title: titleId, body: item.statement?.id ?? '' },
        en: { title: titleEn, body: item.statement?.en ?? '' },
      },
      public_spec: derivePublicSpec(answerKey),
      answer_key: answerKey,
      editorial_id: editorialId,
      editorial_en: editorialEn,
      essay_part_keys: null,
    };
  }

  if (item.format === 'cause_effect') {
    const payload: SebabAkibatPayload = {
      statement: { id: item.premise?.id ?? '', en: item.premise?.en ?? '' },
      reason: { id: item.reason?.id ?? '', en: item.reason?.en ?? '' },
    };
    const answerKey: AnswerKey = {
      format: 'MCQ',
      multiSelect: false,
      options: getSebabAkibatOptions(),
      correctOptionIds: item.correctKey ? [item.correctKey] : [],
    };
    return {
      code: allocatedCode,
      domain: dbDomain,
      format,
      question_format: questionFormat,
      format_payload: payload,
      essay_parts: null,
      rating: item.rating,
      points: item.contestPts,
      contest_points: item.contestPts,
      source: item.source,
      hint_id: hintId,
      hint_en: hintEn,
      statements: {
        id: { title: titleId, body: item.statement?.id ?? '' },
        en: { title: titleEn, body: item.statement?.en ?? '' },
      },
      public_spec: derivePublicSpec(answerKey),
      answer_key: answerKey,
      editorial_id: editorialId,
      editorial_en: editorialEn,
      essay_part_keys: null,
    };
  }

  if (item.format === 'multi_statement') {
    const stmts = item.statements ?? [
      { id: null, en: null },
      { id: null, en: null },
      { id: null, en: null },
      { id: null, en: null },
    ];
    const payload: Kompleks1234Payload = {
      statements: [
        { id: stmts[0].id ?? '', en: stmts[0].en ?? '' },
        { id: stmts[1].id ?? '', en: stmts[1].en ?? '' },
        { id: stmts[2].id ?? '', en: stmts[2].en ?? '' },
        { id: stmts[3].id ?? '', en: stmts[3].en ?? '' },
      ],
    };
    const answerKey: AnswerKey = {
      format: 'MCQ',
      multiSelect: false,
      options: getKompleks1234Options(),
      correctOptionIds: item.correctKey ? [item.correctKey] : [],
    };
    return {
      code: allocatedCode,
      domain: dbDomain,
      format,
      question_format: questionFormat,
      format_payload: payload,
      essay_parts: null,
      rating: item.rating,
      points: item.contestPts,
      contest_points: item.contestPts,
      source: item.source,
      hint_id: hintId,
      hint_en: hintEn,
      statements: {
        id: { title: titleId, body: item.statement?.id ?? '' },
        en: { title: titleEn, body: item.statement?.en ?? '' },
      },
      public_spec: derivePublicSpec(answerKey),
      answer_key: answerKey,
      editorial_id: editorialId,
      editorial_en: editorialEn,
      essay_part_keys: null,
    };
  }

  if (item.format === 'true_false') {
    const tfRows = item.rows ?? [];
    const payload: KompleksBsPayload = {
      statements: tfRows.map((r) => ({
        id: r.statement.id ?? '',
        en: r.statement.en ?? '',
      })),
    };
    const bsSequence = tfRows.map((r) => (r.isTrue ? 'T' : 'F')).join('');
    const answerKey: AnswerKey = {
      format: 'MCQ',
      multiSelect: false,
      options: [],
      correctOptionIds: [bsSequence],
      bsSequence,
    };
    return {
      code: allocatedCode,
      domain: dbDomain,
      format,
      question_format: questionFormat,
      format_payload: payload,
      essay_parts: null,
      rating: item.rating,
      points: item.contestPts,
      contest_points: item.contestPts,
      source: item.source,
      hint_id: hintId,
      hint_en: hintEn,
      statements: {
        id: { title: titleId, body: item.statement?.id ?? '' },
        en: { title: titleEn, body: item.statement?.en ?? '' },
      },
      public_spec: derivePublicSpec(answerKey),
      answer_key: answerKey,
      editorial_id: editorialId,
      editorial_en: editorialEn,
      essay_part_keys: null,
    };
  }

  // Essays: `case_analysis` | `curves_calculations`
  const parts = item.parts ?? [];
  const essayParts: EssaySubQuestionPublic[] = parts.map((p, idx) => {
    const label = ESSAY_PART_LABELS[idx] ?? String.fromCharCode(97 + idx);
    return {
      id: `part_${label}`,
      label,
      prompt_id: p.prompt.id ?? '',
      prompt_en: p.prompt.en ?? '',
      max_points: p.maxPoints,
    };
  });

  const essayPartKeys: EssaySubQuestionKey[] = parts.map((p, idx) => {
    const label = ESSAY_PART_LABELS[idx] ?? String.fromCharCode(97 + idx);
    return {
      part_id: `part_${label}`,
      label,
      key_points_id: p.referenceKey?.id ?? '',
      key_points_en: p.referenceKey?.en ?? '',
    };
  });

  const criteria: EssayCriterion[] = parts.map((p, idx) => {
    const label = ESSAY_PART_LABELS[idx] ?? String.fromCharCode(97 + idx);
    const partId = `part_${label}`;
    return {
      id: `c_${label}`,
      titleId: `Sub-soal (${label})`,
      titleEn: `Part (${label})`,
      maxPoints: p.maxPoints,
      guidanceId: p.rubric?.id ?? '',
      guidanceEn: p.rubric?.en ?? '',
      partId,
      part_id: partId,
    };
  });

  const answerKey: AnswerKey = {
    format: 'ESSAY',
    criteria,
    modelAnswerId: '',
    modelAnswerEn: '',
  };

  return {
    code: allocatedCode,
    domain: dbDomain,
    format,
    question_format: questionFormat,
    format_payload: null,
    essay_parts: essayParts,
    rating: item.rating,
    points: item.contestPts,
    contest_points: item.contestPts,
    source: item.source,
    hint_id: hintId,
    hint_en: hintEn,
    statements: {
      id: { title: titleId, body: item.caseContext?.id ?? '' },
      en: { title: titleEn, body: item.caseContext?.en ?? '' },
    },
    public_spec: derivePublicSpec(answerKey),
    answer_key: answerKey,
    editorial_id: editorialId,
    editorial_en: editorialEn,
    essay_part_keys: essayPartKeys,
  };
}

/**
 * Formats a concise Key / Summary string for the preview table cell.
 */
export function formatQuestionKeySummary(q: NormalizedContestQuestion, lang: 'id' | 'en'): string {
  switch (q.format) {
    case 'multiple_choice':
      return q.correctKey ?? '—';
    case 'cause_effect':
      return q.correctKey ?? '—';
    case 'multi_statement':
      return `1-2-3-4: ${q.correctKey ?? '—'}`;
    case 'true_false': {
      const rows = q.rows ?? [];
      const seq = rows.map((r) => (r.isTrue ? 'T' : 'F')).join('/');
      return lang === 'id' ? `${rows.length} baris (${seq})` : `${rows.length} rows (${seq})`;
    }
    case 'case_analysis':
    case 'curves_calculations': {
      const count = q.parts?.length ?? 0;
      return lang === 'id'
        ? `${count} sub-soal / ${q.contestPts} pts`
        : `${count} ${count === 1 ? 'part' : 'parts'} / ${q.contestPts} pts`;
    }
  }
}

export function importFormatLabel(format: ContestImportFormat, lang: 'id' | 'en'): string {
  switch (format) {
    case 'multiple_choice':
      return lang === 'id' ? 'Pilihan Ganda' : 'Multiple Choice';
    case 'cause_effect':
      return lang === 'id' ? 'Sebab-Akibat' : 'Cause & Effect';
    case 'multi_statement':
      return lang === 'id' ? 'Kompleks 1-2-3-4' : 'Multi-Statement';
    case 'true_false':
      return lang === 'id' ? 'Benar-Salah' : 'True / False';
    case 'case_analysis':
      return lang === 'id' ? 'Analisis Kasus' : 'Case Analysis';
    case 'curves_calculations':
      return lang === 'id' ? 'Kurva & Hitungan' : 'Curves & Calc';
  }
}
