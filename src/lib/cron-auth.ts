/**
 * Authorization helper for scheduled Vercel Cron endpoints.
 * When `CRON_SECRET` is configured, requires exact `Authorization: Bearer <CRON_SECRET>` header.
 */
export function verifyCronAuthorization(
  authHeader: string | null | undefined,
  configuredSecret: string | null | undefined
): { authorized: boolean; status: 200 | 401; error?: string } {
  const secret = (configuredSecret ?? '').trim();
  if (!secret) {
    // Allow local/unconfigured dev runs when CRON_SECRET is intentionally unset
    return { authorized: true, status: 200 };
  }

  const header = (authHeader ?? '').trim();
  if (header !== `Bearer ${secret}`) {
    return {
      authorized: false,
      status: 401,
      error: 'Unauthorized: invalid or missing CRON_SECRET bearer token.',
    };
  }

  return { authorized: true, status: 200 };
}
