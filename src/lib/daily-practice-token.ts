import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'crypto';
import type { DailyAnswerBankPrompt, DailyPromptPublic } from '@/lib/types';

export interface SealedPracticePayload {
  prompts: DailyPromptPublic[];
  answerBank: DailyAnswerBankPrompt[];
  createdAt: number;
}

const TOKEN_MAX_AGE_MS = 4 * 60 * 60 * 1000; // 4 hours

function derivePracticeKey(): Buffer {
  const secret =
    process.env.SUPABASE_SERVICE_ROLE_KEY?.trim() ||
    process.env.GEMINI_API_KEY?.trim() ||
    process.env.CRON_SECRET?.trim() ||
    'peakconomics-local-dev-practice-secret';
  return createHash('sha256').update(`pkc-daily-practice-v1:${secret}`).digest();
}

/**
 * Encrypts an on-demand AI practice puzzle + answerBank using AES-256-GCM so the browser
 * holds an opaque token without ever seeing answers prior to round 7 completion.
 */
export function sealPracticePayload(payload: SealedPracticePayload): string {
  const key = derivePracticeKey();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const plaintext = Buffer.from(JSON.stringify(payload), 'utf8');
  const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return Buffer.concat([iv, authTag, encrypted]).toString('base64url');
}

/** Decrypts and verifies an opaque practice token on the server. Returns null if tampered or expired. */
export function unsealPracticePayload(token: string): SealedPracticePayload | null {
  try {
    const raw = Buffer.from(token, 'base64url');
    if (raw.length < 29) return null;
    const iv = raw.subarray(0, 12);
    const authTag = raw.subarray(12, 28);
    const ciphertext = raw.subarray(28);
    const key = derivePracticeKey();

    const decipher = createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(authTag);
    const decrypted = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(decrypted) as SealedPracticePayload;

    if (
      !parsed ||
      !Array.isArray(parsed.prompts) ||
      !Array.isArray(parsed.answerBank) ||
      typeof parsed.createdAt !== 'number'
    ) {
      return null;
    }
    if (Date.now() - parsed.createdAt > TOKEN_MAX_AGE_MS) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}
