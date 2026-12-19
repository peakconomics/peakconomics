import type { SupabaseClient } from '@supabase/supabase-js';
import type { UiLanguage } from '@/lib/types';

export const MAX_SOURCE_IMAGE_BYTES = 10 * 1024 * 1024; // 10 MB
export const MAX_COMPRESSED_WEBP_BYTES = 307_200; // 300 KB
export const MAX_IMAGE_WIDTH = 1280;
export const FALLBACK_IMAGE_WIDTH = 960;

export type ImageUploadErrorCode =
  | 'UNSUPPORTED_TYPE'
  | 'SOURCE_TOO_LARGE'
  | 'DECODE_FAILED'
  | 'ENCODE_FAILED'
  | 'COMPRESSED_TOO_LARGE';

export class ImageUploadError extends Error {
  readonly code: ImageUploadErrorCode;
  readonly messageEn: string;
  readonly messageId: string;

  constructor(code: ImageUploadErrorCode, messageEn: string, messageId: string) {
    super(messageEn);
    this.name = 'ImageUploadError';
    this.code = code;
    this.messageEn = messageEn;
    this.messageId = messageId;
  }

  localized(lang: UiLanguage): string {
    return lang === 'id' ? this.messageId : this.messageEn;
  }
}

export interface CompressedImageResult {
  blob: Blob;
  width: number;
  height: number;
  sizeBytes: number;
}

/**
 * Pure pre-decode validation guard (runs synchronously before reading file bytes).
 * Rejects non-image MIME types, SVG (`image/svg+xml`), and files > 10 MB.
 */
export function validateSourceImageFile(file: { type: string; size: number }): void {
  const mime = (file.type || '').toLowerCase().trim();
  if (!mime.startsWith('image/') || mime === 'image/svg+xml') {
    throw new ImageUploadError(
      'UNSUPPORTED_TYPE',
      'Only PNG, JPG, or WebP images are supported.',
      'Hanya gambar PNG, JPG, atau WebP yang didukung.'
    );
  }
  if (file.size > MAX_SOURCE_IMAGE_BYTES) {
    throw new ImageUploadError(
      'SOURCE_TOO_LARGE',
      'Source image must be under 10MB.',
      'Ukuran gambar sumber harus di bawah 10MB.'
    );
  }
}

async function decodeImageSource(
  file: File
): Promise<{ width: number; height: number; draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void; cleanup: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        width: bitmap.width,
        height: bitmap.height,
        draw: (ctx, w, h) => ctx.drawImage(bitmap, 0, 0, w, h),
        cleanup: () => {
          try {
            bitmap.close();
          } catch {
            // ignore
          }
        },
      };
    } catch {
      // Fallback to HTMLImageElement below
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Image decode failed'));
      el.src = objectUrl;
    });
    return {
      width: img.naturalWidth || img.width,
      height: img.naturalHeight || img.height,
      draw: (ctx, w, h) => ctx.drawImage(img, 0, 0, w, h),
      cleanup: () => URL.revokeObjectURL(objectUrl),
    };
  } catch {
    URL.revokeObjectURL(objectUrl);
    throw new ImageUploadError(
      'DECODE_FAILED',
      'Unable to read the selected image file.',
      'Gagal membaca berkas gambar yang dipilih.'
    );
  }
}

function renderCanvasWebp(
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void,
  width: number,
  height: number,
  quality: number
): Promise<Blob> {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return Promise.reject(
      new ImageUploadError(
        'ENCODE_FAILED',
        'Canvas 2D context is unavailable in this browser.',
        'Konteks Canvas 2D tidak tersedia di browser ini.'
      )
    );
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  draw(ctx, canvas.width, canvas.height);

  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(
            new ImageUploadError(
              'ENCODE_FAILED',
              'Failed to compress image to WebP.',
              'Gagal mengompresi gambar ke WebP.'
            )
          );
          return;
        }
        resolve(blob);
      },
      'image/webp',
      quality
    );
  });
}

/**
 * Validates, proportionally resizes (`<= 1280px` width), and compresses an image
 * into WebP (`<= 300KB` hard cap) strictly on the client before upload.
 */
export async function compressAndValidateImage(file: File): Promise<CompressedImageResult> {
  validateSourceImageFile(file);

  const decoded = await decodeImageSource(file);
  try {
    const origW = Math.max(1, decoded.width);
    const origH = Math.max(1, decoded.height);

    const targetW = Math.min(MAX_IMAGE_WIDTH, origW);
    const targetH = Math.max(1, Math.round(origH * (targetW / origW)));

    const qualities = [0.78, 0.68, 0.58, 0.48];
    let bestBlob: Blob | null = null;
    let finalW = targetW;
    let finalH = targetH;

    for (const q of qualities) {
      const candidate = await renderCanvasWebp(decoded.draw, targetW, targetH, q);
      bestBlob = candidate;
      if (candidate.size <= MAX_COMPRESSED_WEBP_BYTES) {
        return {
          blob: candidate,
          width: targetW,
          height: targetH,
          sizeBytes: candidate.size,
        };
      }
    }

    // Final downscale attempt: 960px width at quality 0.62
    if (origW > FALLBACK_IMAGE_WIDTH || targetW > FALLBACK_IMAGE_WIDTH) {
      finalW = Math.min(FALLBACK_IMAGE_WIDTH, origW);
      finalH = Math.max(1, Math.round(origH * (finalW / origW)));
      const resizedBlob = await renderCanvasWebp(decoded.draw, finalW, finalH, 0.62);
      bestBlob = resizedBlob;
      if (resizedBlob.size <= MAX_COMPRESSED_WEBP_BYTES) {
        return {
          blob: resizedBlob,
          width: finalW,
          height: finalH,
          sizeBytes: resizedBlob.size,
        };
      }
    }

    if (!bestBlob || bestBlob.size > MAX_COMPRESSED_WEBP_BYTES) {
      throw new ImageUploadError(
        'COMPRESSED_TOO_LARGE',
        'Compressed image still exceeds 300KB. Use a smaller or simpler diagram.',
        'Gambar terkompresi masih melebihi 300KB. Gunakan diagram yang lebih kecil atau sederhana.'
      );
    }

    return {
      blob: bestBlob,
      width: finalW,
      height: finalH,
      sizeBytes: bestBlob.size,
    };
  } finally {
    decoded.cleanup();
  }
}

async function computeBlobSha256Hex(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  if (typeof crypto !== 'undefined' && crypto.subtle?.digest) {
    const hashBuf = await crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(hashBuf))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  // Safe fallback for non-secure test contexts without SubtleCrypto
  const bytes = new Uint8Array(buf);
  let acc = 2166136261;
  for (let i = 0; i < bytes.length; i++) {
    acc ^= bytes[i];
    acc = Math.imul(acc, 16777619);
  }
  return (acc >>> 0).toString(16).padStart(16, '0');
}

/**
 * Uploads a pre-compressed WebP blob to Supabase Storage bucket `problem-media`
 * with content-hashed filename and 1-year immutable `cacheControl`.
 */
export async function uploadProblemMedia(
  supabase: SupabaseClient,
  blob: Blob,
  folder: string
): Promise<{ publicUrl: string; storagePath: string; sizeBytes: number }> {
  const safeFolder = folder.trim().replace(/^\/+|\/+$/g, '').replace(/\.\./g, '');
  if (!safeFolder) {
    throw new Error('Upload folder is required.');
  }

  const hashHex = await computeBlobSha256Hex(blob);
  const storagePath = `${safeFolder}/${hashHex.slice(0, 16)}-${Date.now()}.webp`;

  const { error: upErr } = await supabase.storage
    .from('problem-media')
    .upload(storagePath, blob, {
      contentType: 'image/webp',
      cacheControl: '31536000',
      upsert: false,
    });

  if (upErr) {
    throw new Error(upErr.message);
  }

  const { data: pub } = supabase.storage.from('problem-media').getPublicUrl(storagePath);
  return {
    publicUrl: pub.publicUrl,
    storagePath,
    sizeBytes: blob.size,
  };
}

const PROBLEM_MEDIA_URL_RE =
  /\/storage\/v1\/object\/(?:public|sign|authenticated)\/problem-media\/([^\s)"'<>\\]+)/gi;

/**
 * Extracts unique relative storage paths inside the `problem-media` bucket from
 * markdown statements, editorials, JSON payloads, or HTML strings.
 */
export function extractProblemMediaPaths(
  markdownTexts: Array<string | null | undefined>
): string[] {
  const found = new Set<string>();

  for (const text of markdownTexts) {
    if (!text || typeof text !== 'string') continue;
    PROBLEM_MEDIA_URL_RE.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = PROBLEM_MEDIA_URL_RE.exec(text)) !== null) {
      const rawSegment = (match[1] ?? '').split(/[?#]/)[0]?.trim() ?? '';
      if (!rawSegment) continue;
      let decoded = rawSegment;
      try {
        decoded = decodeURIComponent(rawSegment);
      } catch {
        // retain raw segment if malformed percent-encoding
      }
      const clean = decoded.replace(/^\/+/, '');
      if (!clean || clean.includes('..') || !clean.includes('/')) continue;
      found.add(clean);
    }
  }

  return [...found];
}

/**
 * Computes which tracked `problem-media` paths are no longer present in any current
 * markdown/content fields so the caller can invoke `/api/storage/cleanup`.
 */
export function computeDroppedMediaPaths(
  trackedPaths: Iterable<string>,
  currentTexts: Array<string | null | undefined>
): string[] {
  const stillReferenced = new Set(extractProblemMediaPaths(currentTexts));
  const dropped: string[] = [];
  for (const p of trackedPaths) {
    if (p && !stillReferenced.has(p)) {
      dropped.push(p);
    }
  }
  return dropped;
}

/**
 * Fire-and-forget client helper invoking `POST /api/storage/cleanup` for dropped media paths.
 */
export async function requestOrphanMediaCleanup(paths: string[]): Promise<void> {
  const unique = [...new Set(paths.map((p) => p.trim()).filter(Boolean))];
  if (unique.length === 0) return;
  try {
    await fetch('/api/storage/cleanup', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ paths: unique }),
    });
  } catch {
    // Non-fatal background cleanup
  }
}
