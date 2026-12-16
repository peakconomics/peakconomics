import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  evaluateEditorialAccess,
  getLockedEditorialCopy,
  LOCKED_EDITORIAL_PAYLOAD,
  sanitizeEditorialPayload,
} from '@/lib/editorial-access';
import { fetchProblemEditorial, saveProblemEditorial } from '@/lib/problems-api';
import { derivePublicSpec } from '@/lib/problemSpec';
import type { AnswerKey, UnlockedEditorialPayload } from '@/lib/types';

const SECRET_PAYLOAD: UnlockedEditorialPayload = {
  locked: false,
  unlocked: true,
  has_attempted: true,
  is_author_or_admin_preview: false,
  access_reason: 'attempted',
  editorial_id: 'Jawaban benar adalah C karena MR = MC menghasilkan Q = 20.',
  editorial_en: 'The correct answer is C because MR = MC yields Q = 20.',
  editorials: {
    id: 'Jawaban benar adalah C karena MR = MC menghasilkan Q = 20.',
    en: 'The correct answer is C because MR = MC yields Q = 20.',
  },
  diagram_config: { model: 'supply_demand', shift: 15 },
  model_answer_id: 'Model jawaban esai rahasia.',
  model_answer_en: 'Secret essay model answer.',
};

describe('Server-side & UI editorial lock (zero pre-solve leaks)', () => {
  it('blocks logged-out visitors from receiving any editorial text or diagram', () => {
    const access = evaluateEditorialAccess({
      viewerUserId: null,
      viewerRole: null,
      problemAuthorId: 'author-1',
      submissionCount: 0,
    });

    expect(access.canAccess).toBe(false);
    expect(access.hasAttempted).toBe(false);
    expect(access.isAuthorOrAdminPreview).toBe(false);
    expect(access.reason).toBe('locked');

    const sanitized = sanitizeEditorialPayload(SECRET_PAYLOAD, access);
    expect(sanitized).toEqual(LOCKED_EDITORIAL_PAYLOAD);
    expect(sanitized.unlocked).toBe(false);
    expect(sanitized.locked).toBe(true);
    expect(sanitized.editorials).toBeNull();
    expect(sanitized.diagram_config).toBeNull();
    expect(sanitized.model_answer_en).toBeNull();
  });

  it('blocks signed-in unattempted users (including setters and non-admin reviewers) from receiving editorials', () => {
    for (const role of ['member', 'user', 'student', 'setter', 'reviewer', null]) {
      const access = evaluateEditorialAccess({
        viewerUserId: 'student-99',
        viewerRole: role,
        problemAuthorId: 'author-1',
        submissionCount: 0,
      });

      expect(access.canAccess).toBe(false);
      expect(access.reason).toBe('locked');

      const sanitized = sanitizeEditorialPayload(SECRET_PAYLOAD, access);
      expect(sanitized.unlocked).toBe(false);
      expect(sanitized.editorials).toBeNull();
      expect(sanitized.diagram_config).toBeNull();
    }
  });

  it('unlocks editorial cleanly once a signed-in user submits Attempt #1', () => {
    const access = evaluateEditorialAccess({
      viewerUserId: 'student-99',
      viewerRole: 'member',
      problemAuthorId: 'author-1',
      submissionCount: 1,
    });

    expect(access.canAccess).toBe(true);
    expect(access.hasAttempted).toBe(true);
    expect(access.isAuthorOrAdminPreview).toBe(false);
    expect(access.reason).toBe('attempted');

    const sanitized = sanitizeEditorialPayload(SECRET_PAYLOAD, access);
    expect(sanitized.unlocked).toBe(true);
    expect(sanitized.locked).toBe(false);
    expect(sanitized.editorials?.en).toContain('MR = MC');
    expect(sanitized.diagram_config).toEqual({ model: 'supply_demand', shift: 15 });
  });

  it('allows problem author and admin to preview before attempting, tagged as Author / Admin Preview', () => {
    const authorAccess = evaluateEditorialAccess({
      viewerUserId: 'author-1',
      viewerRole: 'member',
      problemAuthorId: 'author-1',
      submissionCount: 0,
    });
    expect(authorAccess.canAccess).toBe(true);
    expect(authorAccess.hasAttempted).toBe(false);
    expect(authorAccess.isAuthorOrAdminPreview).toBe(true);
    expect(authorAccess.reason).toBe('author');

    const adminAccess = evaluateEditorialAccess({
      viewerUserId: 'admin-1',
      viewerRole: 'admin',
      problemAuthorId: 'author-1',
      submissionCount: 0,
    });
    expect(adminAccess.canAccess).toBe(true);
    expect(adminAccess.hasAttempted).toBe(false);
    expect(adminAccess.isAuthorOrAdminPreview).toBe(true);
    expect(adminAccess.reason).toBe('admin');

    const previewPayload = sanitizeEditorialPayload(SECRET_PAYLOAD, adminAccess);
    expect(previewPayload.unlocked).toBe(true);
    expect(previewPayload.is_author_or_admin_preview).toBe(true);
  });

  it('fetchProblemEditorial returns strictly locked null payload when server RPC reports locked', async () => {
    const rpcLocked = vi.fn().mockResolvedValue({
      data: {
        locked: true,
        unlocked: false,
        editorials: null,
        diagram_config: null,
      },
      error: null,
    });
    const client = { rpc: rpcLocked } as unknown as SupabaseClient;

    const result = await fetchProblemEditorial(client, 'prob-123');
    expect(rpcLocked).toHaveBeenCalledWith('get_problem_editorial', {
      p_problem_id: 'prob-123',
    });
    expect(result.unlocked).toBe(false);
    expect(result.locked).toBe(true);
    expect(result.editorials).toBeNull();
    expect(result.diagram_config).toBeNull();
    expect(result.model_answer_id).toBeNull();
    expect(result.model_answer_en).toBeNull();
  });

  it('saveProblemEditorial calls save_problem_editorial RPC for problem_secrets writes', async () => {
    const rpcSave = vi.fn().mockResolvedValue({ data: { saved: true }, error: null });
    const client = { rpc: rpcSave } as unknown as SupabaseClient;

    const res = await saveProblemEditorial(client, {
      problemId: 'prob-123',
      editorialId: 'Pembahasan ID',
      editorialEn: 'Editorial EN',
      diagramConfig: { model: 'is_lm' },
      modelAnswerId: null,
      modelAnswerEn: null,
    });

    expect(res).toEqual({ ok: true });
    expect(rpcSave).toHaveBeenCalledWith('save_problem_editorial', {
      p_problem_id: 'prob-123',
      p_editorial_id: 'Pembahasan ID',
      p_editorial_en: 'Editorial EN',
      p_diagram_config: { model: 'is_lm' },
      p_model_answer_id: null,
      p_model_answer_en: null,
    });
  });

  it('strips ESSAY model answers from public_spec via derivePublicSpec', () => {
    const essayKey: AnswerKey = {
      format: 'ESSAY',
      criteria: [
        {
          id: 'c1',
          titleId: 'Analisis',
          titleEn: 'Analysis',
          maxPoints: 10,
          guidanceId: 'Jelaskan kurva',
          guidanceEn: 'Explain curve',
        },
      ],
      modelAnswerId: 'Jawaban lengkap rahasia ID',
      modelAnswerEn: 'Secret complete model answer EN',
    };

    const publicSpec = derivePublicSpec(essayKey);
    expect(JSON.stringify(publicSpec)).not.toContain('Jawaban lengkap rahasia ID');
    expect(JSON.stringify(publicSpec)).not.toContain('Secret complete model answer EN');
  });

  it('returns the exact restrained bilingual locked editorial message', () => {
    expect(getLockedEditorialCopy('en')).toBe(
      'Editorial locked — submit your first attempt to unlock the full solution and interactive diagram.'
    );
    expect(getLockedEditorialCopy('id')).toBe(
      'Pembahasan terkunci — kirim jawaban pertama Anda untuk membuka pembahasan lengkap dan diagram interaktif.'
    );
  });
});
