/**
 * Refresh-token retry grace window (staff + member planes).
 *
 * A refresh can reach the server and rotate the token while the response is
 * lost (timeout, dropped connection). The client then retries with the old
 * token, which looks exactly like token theft and used to revoke the whole
 * session. Inside this short window, and only while the replacement token has
 * not been used yet, the retry is allowed to continue from the replacement
 * instead. Outside it, reuse detection works exactly as before.
 */
export const REFRESH_RETRY_GRACE_MS = 30_000;

interface RotatedToken {
  family: string;
  revokedAt: Date | null;
  replacedByTokenHash: string | null;
  userAgent: string | null;
}

interface ReplacementToken {
  family: string;
  revokedAt: Date | null;
  expiresAt: Date;
  userAgent: string | null;
}

/**
 * True when `presented` (already revoked) was rotated less than the grace
 * window ago, its replacement is still the live, unused, unexpired token of
 * the same family, and the request comes from the same user agent as the
 * replacement (when both are known). The caller must also check that both
 * rows belong to the same user/member.
 */
export function isRefreshRetryWithinGrace(
  presented: RotatedToken,
  replacement: ReplacementToken | null,
  requestUserAgent: string | undefined,
  now: number = Date.now(),
): boolean {
  if (!presented.revokedAt || !presented.replacedByTokenHash || !replacement) return false;
  const rotatedAgo = now - presented.revokedAt.getTime();
  if (rotatedAgo < 0 || rotatedAgo > REFRESH_RETRY_GRACE_MS) return false;
  if (replacement.revokedAt) return false; // the replacement was already used or logged out
  if (replacement.expiresAt.getTime() <= now) return false;
  if (replacement.family !== presented.family) return false;
  const knownAgent = replacement.userAgent ?? presented.userAgent;
  if (knownAgent && requestUserAgent && knownAgent !== requestUserAgent) return false;
  return true;
}
