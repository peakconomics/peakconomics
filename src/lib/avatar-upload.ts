/**
 * Client-side avatar validation and square center-crop + 256×256 resize via <canvas>.
 */

export const MAX_AVATAR_BYTES = 2 * 1024 * 1024; // 2 MB raw limit
export const AVATAR_OUTPUT_SIZE = 256;
export const ALLOWED_AVATAR_TYPES = ['image/png', 'image/jpeg', 'image/webp'] as const;

export type AvatarValidationError = 'invalid_type' | 'too_large';

export function validateAvatarFile(file: { type: string; size: number }): AvatarValidationError | null {
  if (!ALLOWED_AVATAR_TYPES.includes(file.type as (typeof ALLOWED_AVATAR_TYPES)[number])) {
    return 'invalid_type';
  }
  if (file.size > MAX_AVATAR_BYTES) {
    return 'too_large';
  }
  return null;
}

export interface SquareCropRect {
  sx: number;
  sy: number;
  size: number;
}

/** Computes the largest centered square crop inside an arbitrary width × height image. */
export function computeCenterSquareCrop(width: number, height: number): SquareCropRect {
  const size = Math.max(1, Math.min(width, height));
  return {
    sx: Math.floor((width - size) / 2),
    sy: Math.floor((height - size) / 2),
    size,
  };
}

export interface ProcessedAvatar {
  blob: Blob;
  contentType: 'image/webp' | 'image/jpeg';
  ext: 'webp' | 'jpg';
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality: number): Promise<Blob | null> {
  return new Promise((resolve) => {
    canvas.toBlob((blob) => resolve(blob), type, quality);
  });
}

function loadImageFromFile(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Failed to decode image file.'));
    };
    img.src = url;
  });
}

/**
 * Center-crops and resizes a user-selected avatar file to 256×256 WebP (or JPEG fallback).
 */
export async function processAvatarImage(file: File): Promise<ProcessedAvatar> {
  const img = await loadImageFromFile(file);
  const { sx, sy, size } = computeCenterSquareCrop(img.naturalWidth, img.naturalHeight);

  const canvas = document.createElement('canvas');
  canvas.width = AVATAR_OUTPUT_SIZE;
  canvas.height = AVATAR_OUTPUT_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context is unavailable.');

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, sx, sy, size, size, 0, 0, AVATAR_OUTPUT_SIZE, AVATAR_OUTPUT_SIZE);

  const webpBlob = await canvasToBlob(canvas, 'image/webp', 0.88);
  if (webpBlob && webpBlob.type === 'image/webp') {
    return { blob: webpBlob, contentType: 'image/webp', ext: 'webp' };
  }

  const jpegBlob = await canvasToBlob(canvas, 'image/jpeg', 0.9);
  if (!jpegBlob) throw new Error('Failed to encode processed avatar.');
  return { blob: jpegBlob, contentType: 'image/jpeg', ext: 'jpg' };
}

/** Extracts the storage path inside the `avatars` bucket from a Supabase public URL, if applicable. */
export function extractAvatarStoragePath(avatarUrl: string | null | undefined, userId: string): string | null {
  if (!avatarUrl) return null;
  const marker = '/storage/v1/object/public/avatars/';
  const idx = avatarUrl.indexOf(marker);
  if (idx === -1) return null;
  const rawPath = decodeURIComponent(avatarUrl.slice(idx + marker.length).split('?')[0]);
  // Safety guard: only return paths strictly inside the current user's folder
  if (!rawPath.startsWith(`${userId}/`)) return null;
  return rawPath;
}
