#!/usr/bin/env node
/**
 * Clean reset utility for a Peak Trillion daily puzzle date (defaults to today in Asia/Jakarta).
 *
 * Usage:
 *   node scripts/reset-daily-puzzle.mjs
 *   node scripts/reset-daily-puzzle.mjs 2026-12-16
 *
 * Deletes the date's `daily_puzzles` row (cascading stale `daily_puzzle_secrets` and `daily_runs`)
 * and rolls back same-day `profiles.last_daily_date` streak stamps so the next visit to `/daily`
 * (or Admin "Reset & Regenerate Today") mints a fresh Gemini AI puzzle cleanly.
 */

import fs from 'node:fs';
import path from 'node:path';
import { createClient } from '@supabase/supabase-js';

function loadEnvFile(filePath) {
  if (!fs.existsSync(filePath)) return;
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let val = line.slice(eq + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    if (!process.env[key]) process.env[key] = val;
  }
}

function getJakartaToday() {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Jakarta',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(new Date());
  const y = parts.find((p) => p.type === 'year')?.value;
  const m = parts.find((p) => p.type === 'month')?.value;
  const d = parts.find((p) => p.type === 'day')?.value;
  return `${y}-${m}-${d}`;
}

async function main() {
  const root = process.cwd();
  loadEnvFile(path.join(root, '.env.local'));
  loadEnvFile(path.join(root, '.env'));

  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!supabaseUrl || !serviceKey) {
    console.error('Error: NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required.');
    process.exit(1);
  }

  const argDate = process.argv[2]?.trim();
  const targetDate = argDate || getJakartaToday();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) {
    console.error(`Error: Invalid date "${targetDate}". Expected YYYY-MM-DD.`);
    process.exit(1);
  }

  const supabase = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  console.log(`[PeakTrillion] Resetting daily puzzle & stale runs for ${targetDate}...`);

  const { data: existing, error: findErr } = await supabase
    .from('daily_puzzles')
    .select('id, theme_en, source')
    .eq('puzzle_date', targetDate)
    .maybeSingle();

  if (findErr) {
    console.error('Failed to query daily_puzzles:', findErr.message);
    process.exit(1);
  }

  if (existing) {
    const { data: deletedRuns } = await supabase
      .from('daily_runs')
      .delete()
      .eq('puzzle_id', existing.id)
      .select('id');

    await supabase.from('daily_puzzle_secrets').delete().eq('puzzle_id', existing.id);

    const { error: delErr } = await supabase
      .from('daily_puzzles')
      .delete()
      .eq('id', existing.id);

    if (delErr) {
      console.error('Failed to delete daily_puzzles row:', delErr.message);
      process.exit(1);
    }

    console.log(
      `  ✓ Removed puzzle ${existing.id} ("${existing.theme_en}", source=${existing.source}) and ${deletedRuns?.length ?? 0} stale run(s).`
    );
  } else {
    console.log(`  • No existing daily_puzzles row found for ${targetDate}.`);
  }

  const { data: stamped } = await supabase
    .from('profiles')
    .select('id, daily_streak')
    .eq('last_daily_date', targetDate);

  for (const prof of stamped ?? []) {
    const prev = typeof prof.daily_streak === 'number' ? prof.daily_streak : 0;
    await supabase
      .from('profiles')
      .update({
        daily_streak: Math.max(0, prev - 1),
        last_daily_date: null,
      })
      .eq('id', prof.id);
  }

  console.log(
    `  ✓ Rolled back ${stamped?.length ?? 0} same-day streak stamp(s). Next load of /daily will generate a fresh Gemini AI puzzle.`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
