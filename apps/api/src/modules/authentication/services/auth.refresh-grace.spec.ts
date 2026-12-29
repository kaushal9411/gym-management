import { afterEach, describe, expect, it, vi } from 'vitest';

import { hashToken } from '../../../core/security/token.util';
import type { IRoleRepository, ISessionRepository, SessionWithToken } from '../interfaces/repositories.interface';
import { REFRESH_RETRY_GRACE_MS, isRefreshRetryWithinGrace } from '../utils/refresh-grace.util';

import { AuthService } from './auth.service';

/**
 * A refresh whose response was lost rotates the token on the server; the
 * client's retry with the old token must continue the session inside the
 * grace window (only while the replacement is unused) and still trip reuse
 * detection everywhere else.
 */
const tenantId = 'tnt_grace';
const UA = 'Mozilla/5.0 Chrome';

function buildService() {
  const sessions = new Map<string, SessionWithToken>();
  let n = 0;
  const sessionRepository: ISessionRepository = {
    async create(input) {
      n += 1;
      const s: SessionWithToken = { sessionId: `ses_${n}`, refreshTokenId: `rt_${n}`, tokenHash: input.tokenHash, family: input.family, expiresAt: input.expiresAt, revokedAt: null, userId: input.userId, tenantId: input.tenantId, replacedByTokenHash: null, userAgent: input.userAgent ?? null };
      sessions.set(s.tokenHash, s);
      return s;
    },
    async findByTokenHash(tokenHash) {
      const s = sessions.get(tokenHash);
      return s ? { ...s } : null;
    },
    async rotate(oldTokenHash, next) {
      const old = sessions.get(oldTokenHash);
      if (old) {
        old.revokedAt = new Date();
        old.replacedByTokenHash = next.tokenHash;
      }
      n += 1;
      const s: SessionWithToken = { sessionId: old?.sessionId ?? `ses_${n}`, refreshTokenId: `rt_${n}`, tokenHash: next.tokenHash, family: next.family, expiresAt: next.expiresAt, revokedAt: null, userId: next.userId, tenantId: next.tenantId, replacedByTokenHash: null, userAgent: next.userAgent ?? null };
      sessions.set(s.tokenHash, s);
      return s;
    },
    async revokeBySessionId() {},
    async revokeFamily(family) {
      for (const s of sessions.values()) if (s.family === family && !s.revokedAt) s.revokedAt = new Date();
    },
    async revokeAllForUser() {},
    async listActiveForUser() {
      return [];
    },
  };
  const roleRepository = {
    getRoleNamesForUser: async () => ['OWNER'],
    getPermissionVersion: async () => 1,
  } as unknown as IRoleRepository;
  const service = new AuthService({
    tenantId,
    userRepository: {} as never,
    roleRepository,
    sessionRepository,
    verificationRepository: {} as never,
    mfaRepository: {} as never,
    loginHistoryRepository: {} as never,
    auditLogRepository: {} as never,
    sendEmail: vi.fn(async () => {}),
  });
  return { service, sessions, sessionRepository };
}

async function seed(ctx: ReturnType<typeof buildService>, plain: string) {
  await ctx.sessionRepository.create({ tenantId, userId: 'usr_1', tokenHash: hashToken(plain), family: 'fam-1', expiresAt: new Date(Date.now() + 86_400_000), userAgent: UA });
}

const live = (ctx: ReturnType<typeof buildService>) => [...ctx.sessions.values()].filter((s) => !s.revokedAt);

describe('refresh retry grace window (staff)', () => {
  afterEach(() => vi.useRealTimers());

  it('a retry with the just-rotated token continues the session from the unused replacement', async () => {
    const ctx = buildService();
    await seed(ctx, 'tok-A');
    const first = await ctx.service.refreshTokens('tok-A', { userAgent: UA });
    const retry = await ctx.service.refreshTokens('tok-A', { userAgent: UA });
    expect(retry.refreshToken).not.toBe(first.refreshToken);
    expect(retry.sessionId).toBe(first.sessionId);
    // exactly one live token: the one handed to the retry
    expect(live(ctx).map((s) => s.tokenHash)).toEqual([hashToken(retry.refreshToken)]);
    // and it keeps working
    await expect(ctx.service.refreshTokens(retry.refreshToken, { userAgent: UA })).resolves.toBeTruthy();
  });

  it('after the window the old token is reuse: family revoked, 401', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const ctx = buildService();
    await seed(ctx, 'tok-A');
    await ctx.service.refreshTokens('tok-A', { userAgent: UA });
    vi.setSystemTime(Date.now() + REFRESH_RETRY_GRACE_MS + 1_000);
    await expect(ctx.service.refreshTokens('tok-A', { userAgent: UA })).rejects.toMatchObject({ code: 'TOKEN_REUSE_DETECTED' });
    expect(live(ctx)).toHaveLength(0);
  });

  it('once the replacement was used, the old token is reuse even inside the window', async () => {
    const ctx = buildService();
    await seed(ctx, 'tok-A');
    const first = await ctx.service.refreshTokens('tok-A', { userAgent: UA });
    await ctx.service.refreshTokens(first.refreshToken, { userAgent: UA });
    await expect(ctx.service.refreshTokens('tok-A', { userAgent: UA })).rejects.toMatchObject({ code: 'TOKEN_REUSE_DETECTED' });
    expect(live(ctx)).toHaveLength(0);
  });

  it('a retry from a different user agent is reuse', async () => {
    const ctx = buildService();
    await seed(ctx, 'tok-A');
    await ctx.service.refreshTokens('tok-A', { userAgent: UA });
    await expect(ctx.service.refreshTokens('tok-A', { userAgent: 'curl/8' })).rejects.toMatchObject({ code: 'TOKEN_REUSE_DETECTED' });
    expect(live(ctx)).toHaveLength(0);
  });

  it('a token revoked by logout (no replacement) is still rejected', async () => {
    const ctx = buildService();
    await seed(ctx, 'tok-A');
    const s = ctx.sessions.get(hashToken('tok-A'))!;
    s.revokedAt = new Date();
    await expect(ctx.service.refreshTokens('tok-A', { userAgent: UA })).rejects.toMatchObject({ code: 'TOKEN_REUSE_DETECTED' });
  });
});

describe('isRefreshRetryWithinGrace', () => {
  const now = Date.parse('2026-12-27T00:00:00Z');
  const presented = { family: 'f', revokedAt: new Date(now - 5_000), replacedByTokenHash: 'h2', userAgent: UA };
  const replacement = { family: 'f', revokedAt: null, expiresAt: new Date(now + 86_400_000), userAgent: UA };

  it('allows a fresh, unused, same-family, same-agent replacement', () => {
    expect(isRefreshRetryWithinGrace(presented, replacement, UA, now)).toBe(true);
  });
  it('allows when the user agent is unknown on either side', () => {
    expect(isRefreshRetryWithinGrace({ ...presented, userAgent: null }, { ...replacement, userAgent: null }, UA, now)).toBe(true);
    expect(isRefreshRetryWithinGrace(presented, replacement, undefined, now)).toBe(true);
  });
  it('refuses outside the window, used/expired replacement, other family, other agent, no replacement', () => {
    expect(isRefreshRetryWithinGrace({ ...presented, revokedAt: new Date(now - REFRESH_RETRY_GRACE_MS - 1) }, replacement, UA, now)).toBe(false);
    expect(isRefreshRetryWithinGrace(presented, { ...replacement, revokedAt: new Date(now) }, UA, now)).toBe(false);
    expect(isRefreshRetryWithinGrace(presented, { ...replacement, expiresAt: new Date(now - 1) }, UA, now)).toBe(false);
    expect(isRefreshRetryWithinGrace(presented, { ...replacement, family: 'other' }, UA, now)).toBe(false);
    expect(isRefreshRetryWithinGrace(presented, replacement, 'curl/8', now)).toBe(false);
    expect(isRefreshRetryWithinGrace({ ...presented, replacedByTokenHash: null }, replacement, UA, now)).toBe(false);
    expect(isRefreshRetryWithinGrace(presented, null, UA, now)).toBe(false);
  });
});
