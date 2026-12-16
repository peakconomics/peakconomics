import { describe, expect, it } from 'vitest';
import {
  autocorrectDailyAnswer,
  canonicalizeSpelling,
  damerauLevenshtein,
  deepNormalizeAnswer,
  extractNumericSignature,
} from '@/lib/daily-autocorrect';
import type { DailyAnswerBankPrompt } from '@/lib/types';

const ECON_BANK: DailyAnswerBankPrompt = {
  index: 0,
  sampleTopAnswers: ['Milton Friedman', 'Deadweight Loss'],
  answers: [
    {
      canonical: 'Inflation',
      aliases: ['Inflasi'],
      tier: 10,
      noteEn: 'General rise in price levels.',
      noteId: 'Kenaikan harga secara umum.',
    },
    {
      canonical: 'John Maynard Keynes',
      aliases: ['Keynes', 'J.M. Keynes'],
      tier: 15,
      noteEn: 'Founder of modern macroeconomics.',
      noteId: 'Pelopor ekonomi makro modern.',
    },
    {
      canonical: 'Milton Friedman',
      aliases: ['Friedman'],
      tier: 30,
      noteEn: 'Monetarist Nobel laureate.',
      noteId: 'Peraih Nobel aliran monetaris.',
    },
    {
      canonical: 'Deadweight Loss',
      aliases: ['DWL', 'Kerugian Bobot Mati'],
      tier: 15,
      noteEn: 'Efficiency loss from market distortion.',
      noteId: 'Hilangnya efisiensi akibat distorsi pasar.',
    },
    {
      canonical: 'Phillips Curve',
      aliases: ['Kurva Phillips'],
      tier: 30,
      noteEn: 'Inflation-unemployment tradeoff.',
      noteId: 'Hubungan inflasi dan pengangguran.',
    },
    {
      canonical: 'Behavioral Economics',
      aliases: ['Ekonomi Perilaku'],
      tier: 60,
      noteEn: 'Psychology in economic decision-making.',
      noteId: 'Psikologi dalam keputusan ekonomi.',
    },
    {
      canonical: 'Tariff',
      aliases: ['Bea Masuk'],
      tier: 10,
      noteEn: 'Tax on imported goods.',
      noteId: 'Pajak atas barang impor.',
    },
    {
      canonical: 'Stagflation',
      aliases: ['Stagflasi'],
      tier: 15,
      noteEn: 'High inflation paired with stagnation.',
      noteId: 'Inflasi tinggi disertai stagnasi.',
    },
    {
      canonical: 'GNP',
      aliases: ['Gross National Product', 'PNB'],
      tier: 30,
      noteEn: 'Output produced by a country’s nationals.',
      noteId: 'Output yang dihasilkan warga negara.',
    },
    {
      canonical: 'Nominal GNP',
      aliases: ['PNB Nominal'],
      tier: 60,
      noteEn: 'GNP measured in current prices.',
      noteId: 'PNB diukur pada harga berlaku.',
    },
    {
      canonical: 'PPI',
      aliases: ['Producer Price Index', 'IHP'],
      tier: 60,
      noteEn: 'Wholesale producer inflation gauge.',
      noteId: 'Indeks harga produsen.',
    },
    {
      canonical: 'M2',
      aliases: ['Broad Money'],
      tier: 30,
      noteEn: 'M1 plus savings and time deposits.',
      noteId: 'M1 ditambah tabungan dan deposito.',
    },
    {
      canonical: 'Basel III',
      aliases: ['Basel 3'],
      tier: 85,
      noteEn: 'Global banking capital adequacy accord.',
      noteId: 'Standar kecukupan modal perbankan global.',
    },
  ],
};

describe('Peak Trillion — Server-Side Damerau-Levenshtein Autocorrect', () => {
  it('computes true Optimal String Alignment (Damerau-Levenshtein) distance with cost 1 for transpositions', () => {
    expect(damerauLevenshtein('inflatoin', 'inflation')).toBe(1);
    expect(damerauLevenshtein('freidman', 'friedman')).toBe(1);
    expect(damerauLevenshtein('keyns', 'keynes')).toBe(1);
    expect(damerauLevenshtein('stagflatoin', 'stagflation')).toBe(1);
  });

  it('harmonizes UK/US and bilingual economics spelling cleanly without marking exact variants as autocorrected', () => {
    expect(canonicalizeSpelling(deepNormalizeAnswer('Behavioural Economics'))).toBe(
      'behavioral economics'
    );

    const ukMatch = autocorrectDailyAnswer('Behavioural Economics', ECON_BANK);
    expect(ukMatch.matched).toBe(true);
    expect(ukMatch.wasAutocorrected).toBe(false);
    expect(ukMatch.entry?.canonical).toBe('Behavioral Economics');

    const idMatch = autocorrectDailyAnswer('Inflasi', ECON_BANK);
    expect(idMatch.matched).toBe(true);
    expect(idMatch.wasAutocorrected).toBe(false);
    expect(idMatch.entry?.canonical).toBe('Inflation');
  });

  it('autocorrects transpositions, missing letters, and single-word typos cleanly', () => {
    const infl = autocorrectDailyAnswer('inflatoin', ECON_BANK);
    expect(infl.matched).toBe(true);
    expect(infl.wasAutocorrected).toBe(true);
    expect(infl.entry?.canonical).toBe('Inflation');

    const keynes = autocorrectDailyAnswer('Keyns', ECON_BANK);
    expect(keynes.matched).toBe(true);
    expect(keynes.wasAutocorrected).toBe(true);
    expect(keynes.entry?.canonical).toBe('John Maynard Keynes');

    const stag = autocorrectDailyAnswer('stagflatoin', ECON_BANK);
    expect(stag.matched).toBe(true);
    expect(stag.wasAutocorrected).toBe(true);
    expect(stag.entry?.canonical).toBe('Stagflation');

    const tariff = autocorrectDailyAnswer('tarif', ECON_BANK);
    expect(tariff.matched).toBe(true);
    expect(tariff.entry?.canonical).toBe('Tariff');
  });

  it('autocorrects multi-word typos and swapped word order', () => {
    const miltonTypo = autocorrectDailyAnswer('Miltn Freidman', ECON_BANK);
    expect(miltonTypo.matched).toBe(true);
    expect(miltonTypo.wasAutocorrected).toBe(true);
    expect(miltonTypo.entry?.canonical).toBe('Milton Friedman');

    const swapped = autocorrectDailyAnswer('Friedman Milton', ECON_BANK);
    expect(swapped.matched).toBe(true);
    expect(swapped.wasAutocorrected).toBe(true);
    expect(swapped.entry?.canonical).toBe('Milton Friedman');

    const dwlTypo = autocorrectDailyAnswer('Deadwieght Los', ECON_BANK);
    expect(dwlTypo.matched).toBe(true);
    expect(dwlTypo.wasAutocorrected).toBe(true);
    expect(dwlTypo.entry?.canonical).toBe('Deadweight Loss');

    const phillipsTypo = autocorrectDailyAnswer('Philips Curfe', ECON_BANK);
    expect(phillipsTypo.matched).toBe(true);
    expect(phillipsTypo.wasAutocorrected).toBe(true);
    expect(phillipsTypo.entry?.canonical).toBe('Phillips Curve');
  });

  it('strictly protects short acronyms (<= 4 chars) and numeric/Roman variants from false fuzzy collisions', () => {
    expect(extractNumericSignature('m1')).not.toBe(extractNumericSignature('m2'));
    expect(extractNumericSignature('basel ii')).not.toBe(extractNumericSignature('basel iii'));

    // GDP MUST NOT autocorrect to GNP
    expect(autocorrectDailyAnswer('GDP', ECON_BANK).matched).toBe(false);
    // Nominal GDP MUST NOT autocorrect to Nominal GNP
    expect(autocorrectDailyAnswer('Nominal GDP', ECON_BANK).matched).toBe(false);
    // CPI MUST NOT autocorrect to PPI
    expect(autocorrectDailyAnswer('CPI', ECON_BANK).matched).toBe(false);
    // M1 MUST NOT autocorrect to M2
    expect(autocorrectDailyAnswer('M1', ECON_BANK).matched).toBe(false);
    // Basel II MUST NOT autocorrect to Basel III
    expect(autocorrectDailyAnswer('Basel II', ECON_BANK).matched).toBe(false);

    // Exact acronyms still match cleanly with wasAutocorrected: false
    const exactGnp = autocorrectDailyAnswer('GNP', ECON_BANK);
    expect(exactGnp.matched).toBe(true);
    expect(exactGnp.wasAutocorrected).toBe(false);
    expect(exactGnp.entry?.canonical).toBe('GNP');

    const exactM2 = autocorrectDailyAnswer('M2', ECON_BANK);
    expect(exactM2.matched).toBe(true);
    expect(exactM2.wasAutocorrected).toBe(false);
    expect(exactM2.entry?.canonical).toBe('M2');
  });

  it('rejects unrelated gibberish and repeated-character spam', () => {
    expect(autocorrectDailyAnswer('asdfghjkl', ECON_BANK).matched).toBe(false);
    expect(autocorrectDailyAnswer('qwertyuiop', ECON_BANK).matched).toBe(false);
    expect(autocorrectDailyAnswer('zzzzzzzz', ECON_BANK).matched).toBe(false);
    expect(autocorrectDailyAnswer('x', ECON_BANK).matched).toBe(false);
  });
});
