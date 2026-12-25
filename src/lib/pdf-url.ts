/**
 * Pure PDF URL security validator and provider-aware normalizer.
 *
 * Strictly enforces HTTPS-only public destinations (blocking http://, javascript:,
 * data:, blob:, credentials, localhost, private/loopback IPv4 & IPv6 literals) and
 * normalizes Google Drive share links into embeddable /preview, /view, and direct download URLs.
 */

export type PdfUrlProvider = 'google_drive' | 'cloudflare_r2' | 'direct_https';

export type PdfUrlValidationResult =
  | {
      valid: true;
      provider: PdfUrlProvider;
      normalizedUrl: string;
      embedUrl: string;
      openUrl: string;
      downloadUrl: string | null;
      fileId: string | null;
    }
  | {
      valid: false;
      errorCode: string;
      message_en: string;
      message_id: string;
    };

export const PDF_URL_MAX_LENGTH = 500;

const CONTROL_CHAR_RE = /[\u0000-\u001F\u007F]/;
const DRIVE_FILE_PATH_RE = /\/file\/d\/([A-Za-z0-9_-]{10,120})(?:\/|$)/;
const DRIVE_ID_PARAM_RE = /^[A-Za-z0-9_-]{10,120}$/;
const IPV4_LITERAL_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;

function isBlockedIpv4(host: string): boolean {
  const m = IPV4_LITERAL_RE.exec(host);
  if (!m) return false;
  const octets = [Number(m[1]), Number(m[2]), Number(m[3]), Number(m[4])];
  if (octets.some((o) => !Number.isInteger(o) || o < 0 || o > 255)) {
    return true;
  }
  const [a, b] = octets;
  // 0.0.0.0/8 (unspecified), 10.0.0.0/8 (RFC1918), 127.0.0.0/8 (loopback)
  if (a === 0 || a === 10 || a === 127) return true;
  // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 169 && b === 254) return true;
  // 172.16.0.0/12 (RFC1918)
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.168.0.0/16 (RFC1918)
  if (a === 192 && b === 168) return true;
  return false;
}

function isBlockedIpv6(host: string): boolean {
  if (!host.startsWith('[') && !host.includes(':')) return false;
  const bare = host.replace(/^\[|\]$/g, '').toLowerCase();
  if (bare === '::1' || bare === '::' || bare === '0:0:0:0:0:0:0:1' || bare === '0:0:0:0:0:0:0:0') {
    return true;
  }
  // Unique local addresses (fc00::/7 -> fc00..fdff) and link-local (fe80::/10 -> fe80..febf)
  if (/^(fc|fd)[0-9a-f]{2}:/.test(bare)) return true;
  if (/^fe[89ab][0-9a-f]:/.test(bare)) return true;
  // IPv4-mapped IPv6 addresses (::ffff:127.0.0.1 etc.)
  const v4Mapped = bare.match(/^::ffff:(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/);
  if (v4Mapped && isBlockedIpv4(v4Mapped[1])) return true;
  return false;
}

function isBlockedHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  if (!lower) return true;
  if (isBlockedIpv6(lower)) return true;
  if (isBlockedIpv4(lower)) return true;
  if (
    lower === 'localhost' ||
    lower.endsWith('.localhost') ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal')
  ) {
    return true;
  }
  if (!lower.includes('.') || lower.startsWith('.') || lower.endsWith('.')) {
    return true;
  }
  return false;
}

export function validateAndNormalizePdfUrl(raw: string): PdfUrlValidationResult {
  if (typeof raw !== 'string') {
    return {
      valid: false,
      errorCode: 'EMPTY_URL',
      message_en: 'PDF URL is required.',
      message_id: 'URL PDF wajib diisi.',
    };
  }

  const trimmed = raw.trim();
  if (!trimmed) {
    return {
      valid: false,
      errorCode: 'EMPTY_URL',
      message_en: 'PDF URL is required.',
      message_id: 'URL PDF wajib diisi.',
    };
  }

  if (trimmed.length > PDF_URL_MAX_LENGTH) {
    return {
      valid: false,
      errorCode: 'URL_TOO_LONG',
      message_en: `URL must be ${PDF_URL_MAX_LENGTH} characters or fewer.`,
      message_id: `URL maksimal ${PDF_URL_MAX_LENGTH} karakter.`,
    };
  }

  if (/\s/.test(trimmed) || CONTROL_CHAR_RE.test(trimmed)) {
    return {
      valid: false,
      errorCode: 'URL_INVALID_CHARS',
      message_en: 'URL must not contain spaces or control characters.',
      message_id: 'URL tidak boleh mengandung spasi atau karakter kontrol.',
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      valid: false,
      errorCode: 'MALFORMED_URL',
      message_en: 'Enter a valid HTTPS URL (e.g. Google Drive share link or direct .pdf link).',
      message_id: 'Masukkan URL HTTPS yang valid (mis. tautan Google Drive atau tautan .pdf langsung).',
    };
  }

  if (parsed.protocol !== 'https:') {
    return {
      valid: false,
      errorCode: 'HTTPS_REQUIRED',
      message_en: 'Only secure https:// URLs are allowed.',
      message_id: 'Hanya URL https:// yang aman yang diperbolehkan.',
    };
  }

  if (parsed.username || parsed.password) {
    return {
      valid: false,
      errorCode: 'CREDENTIALS_FORBIDDEN',
      message_en: 'URLs with embedded credentials are not allowed.',
      message_id: 'URL dengan kredensial tersemat tidak diperbolehkan.',
    };
  }

  if (isBlockedHostname(parsed.hostname)) {
    return {
      valid: false,
      errorCode: 'HOST_FORBIDDEN',
      message_en: 'Localhost, private IPs, and internal network hosts are not allowed.',
      message_id: 'Host lokal, IP privat, dan alamat jaringan internal tidak diperbolehkan.',
    };
  }

  const hostLower = parsed.hostname.toLowerCase();

  // 1. Google Drive share / preview / open / uc links
  if (hostLower === 'drive.google.com') {
    let fileId: string | null = null;
    const pathMatch = DRIVE_FILE_PATH_RE.exec(parsed.pathname);
    if (pathMatch) {
      fileId = pathMatch[1];
    } else if (parsed.pathname === '/open' || parsed.pathname === '/uc') {
      const idParam = parsed.searchParams.get('id')?.trim() ?? '';
      if (DRIVE_ID_PARAM_RE.test(idParam)) {
        fileId = idParam;
      }
    }

    if (fileId) {
      const openUrl = `https://drive.google.com/file/d/${fileId}/view`;
      return {
        valid: true,
        provider: 'google_drive',
        normalizedUrl: openUrl,
        embedUrl: `https://drive.google.com/file/d/${fileId}/preview`,
        openUrl,
        downloadUrl: `https://drive.google.com/uc?export=download&id=${fileId}`,
        fileId,
      };
    }

    return {
      valid: false,
      errorCode: 'DRIVE_ID_NOT_FOUND',
      message_en: 'Could not extract a Google Drive file ID. Use a share link like drive.google.com/file/d/.../view.',
      message_id: 'ID file Google Drive tidak ditemukan. Gunakan tautan berbagi seperti drive.google.com/file/d/.../view.',
    };
  }

  // 2. Cloudflare R2 public buckets
  if (hostLower.endsWith('.r2.dev') || hostLower.endsWith('.r2.cloudflarestorage.com')) {
    return {
      valid: true,
      provider: 'cloudflare_r2',
      normalizedUrl: trimmed,
      embedUrl: trimmed,
      openUrl: trimmed,
      downloadUrl: parsed.pathname.toLowerCase().endsWith('.pdf') ? trimmed : null,
      fileId: null,
    };
  }

  // 3. Direct HTTPS URL
  return {
    valid: true,
    provider: 'direct_https',
    normalizedUrl: trimmed,
    embedUrl: trimmed,
    openUrl: trimmed,
    downloadUrl: parsed.pathname.toLowerCase().endsWith('.pdf') ? trimmed : null,
    fileId: null,
  };
}
