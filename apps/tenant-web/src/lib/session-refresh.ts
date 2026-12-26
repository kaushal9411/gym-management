import axios from 'axios';

/**
 * What one refresh attempt ended in. Only `rejected` ends a session: the
 * API looked at the refresh token and said no (expired, revoked, reused).
 * `unavailable` means we never got a real answer (offline, timeout, 429,
 * 5xx) — the session may be perfectly fine, so it is kept and the refresh
 * is tried again later. Signing people out on a blip was the old bug.
 */
export type RefreshOutcome<T> = { status: 'ok'; tokens: T } | { status: 'rejected' } | { status: 'unavailable' };

/** Waits between tries: ~1 s, then ~3 s, then ~6 s — about 10 s in all. */
const RETRY_DELAYS_MS = [1_000, 3_000, 6_000];
const MAX_RETRY_AFTER_MS = 10_000;

/** No real answer about the token: no response at all, a timeout, a rate limit or a server error. */
export function isTransientRefreshError(error: unknown): boolean {
  if (!axios.isAxiosError(error)) return false;
  const status = error.response?.status;
  if (status === undefined) return true;
  return status === 408 || status === 425 || status === 429 || status >= 500;
}

function retryAfterMs(error: unknown): number | null {
  if (!axios.isAxiosError(error) || error.response?.status !== 429) return null;
  const header = error.response.headers?.['retry-after'] as string | undefined;
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.min(Math.max(seconds, 0) * 1_000, MAX_RETRY_AFTER_MS);
  const at = Date.parse(header);
  return Number.isNaN(at) ? null : Math.min(Math.max(at - Date.now(), 0), MAX_RETRY_AFTER_MS);
}

/**
 * Runs `attempt` and retries it on transient failures. `attempt` returns
 * the new tokens, or `null` when the API answered but gave no tokens.
 * Any other 4xx (401/403 for a dead token, 400/422 for a bad one) is a
 * definite rejection and is never retried.
 */
export async function refreshWithRetry<T>(attempt: () => Promise<T | null>): Promise<RefreshOutcome<T>> {
  for (let tryIndex = 0; ; tryIndex += 1) {
    try {
      const tokens = await attempt();
      return tokens ? { status: 'ok', tokens } : { status: 'rejected' };
    } catch (error) {
      if (!isTransientRefreshError(error)) return { status: 'rejected' };
      if (tryIndex >= RETRY_DELAYS_MS.length) return { status: 'unavailable' };
      const wait = retryAfterMs(error) ?? RETRY_DELAYS_MS[tryIndex]!;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  }
}

/**
 * After a refresh came back `unavailable`, try again when the network
 * returns or the tab is looked at again, until it settles one way or the
 * other. Returns a cleanup function.
 */
export function retryRefreshWhenBack<T>(refresh: () => Promise<RefreshOutcome<T>>, onRejected: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  let busy = false;
  let done = false;
  const cleanup = () => {
    done = true;
    window.removeEventListener('online', retry);
    window.removeEventListener('focus', retry);
    document.removeEventListener('visibilitychange', onVisible);
  };
  const retry = () => {
    if (busy || done) return;
    busy = true;
    void refresh()
      .then((outcome) => {
        if (outcome.status === 'ok') cleanup();
        if (outcome.status === 'rejected') {
          cleanup();
          onRejected();
        }
      })
      .finally(() => {
        busy = false;
      });
  };
  const onVisible = () => {
    if (document.visibilityState === 'visible') retry();
  };
  window.addEventListener('online', retry);
  window.addEventListener('focus', retry);
  document.addEventListener('visibilitychange', onVisible);
  return cleanup;
}
