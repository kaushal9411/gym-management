/**
 * Every tab keeps its own in-memory copy of the session, but the refresh
 * token is single-use: the API closes the whole session when an old one is
 * presented again. Without this, the tab that did NOT do the last refresh
 * signs every tab out as soon as its own access token expires. So only one
 * tab refreshes at a time, always with the newest token any tab has saved.
 */
interface PersistedSession {
  refreshToken: string | null;
  ownerId: string | null;
}

function readPersistedSession(persistKey: string, ownerField: string): PersistedSession | null {
  try {
    const raw = window.localStorage.getItem(`persist:${persistKey}`);
    if (!raw) return null;
    // redux-persist stores each slice field as its own JSON string.
    const fields = JSON.parse(raw) as Record<string, string | undefined>;
    const owner = JSON.parse(fields[ownerField] ?? 'null') as { id?: string } | null;
    return { refreshToken: JSON.parse(fields.refreshToken ?? 'null') as string | null, ownerId: owner?.id ?? null };
  } catch {
    return null;
  }
}

/** The newest saved refresh token, ignored when another tab has since signed in as someone else. */
export function newestRefreshToken(persistKey: string, ownerField: string, ownerId: string | undefined, ownToken: string): string {
  const saved = readPersistedSession(persistKey, ownerField);
  return saved?.refreshToken && ownerId && saved.ownerId === ownerId ? saved.refreshToken : ownToken;
}

/** redux-persist writes a moment after the dispatch; the next tab must not read before that. */
export async function waitUntilPersisted(persistKey: string, ownerField: string, refreshToken: string): Promise<void> {
  for (let attempt = 0; attempt < 20; attempt += 1) {
    if (readPersistedSession(persistKey, ownerField)?.refreshToken === refreshToken) return;
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}

/** One tab at a time. Browsers without the Web Locks API simply run the task. */
export async function withCrossTabLock<T>(name: string, task: () => Promise<T>): Promise<T> {
  if (typeof navigator === 'undefined' || !navigator.locks) return task();
  return (await navigator.locks.request(name, task)) as T;
}
