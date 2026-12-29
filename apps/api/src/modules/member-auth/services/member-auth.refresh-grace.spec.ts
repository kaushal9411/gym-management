import { beforeEach, describe, expect, it, vi } from 'vitest';

import { hashToken } from '../../../core/security/token.util';

interface Row {
  tenantId: string;
  memberId: string;
  tokenHash: string;
  family: string;
  expiresAt: Date;
  revokedAt: Date | null;
  replacedByTokenHash: string | null;
  userAgent: string | null;
  id: string;
}

const state = vi.hoisted(() => ({ rows: new Map<string, Row>(), n: 0 }));

vi.mock('../../../infrastructure/database/tenant-scoped-client', () => ({ getTenantScopedClient: () => ({}) }));
vi.mock('../../../core/events/event-bus', () => ({ eventBus: { emitEvent: vi.fn() } }));
vi.mock('../../authentication/repositories/audit-log.repository', () => ({ AuditLogRepository: class { record = vi.fn(); } }));
vi.mock('../repositories/member-credential.repository', () => ({ MemberCredentialRepository: class { findByMemberId = vi.fn(async () => ({ id: 'cred-1', status: 'ACTIVE' })); } }));
vi.mock('../repositories/member-otp.repository', () => ({ MemberOtpRepository: class {} }));
vi.mock('../repositories/member-verification.repository', () => ({ MemberVerificationRepository: class {} }));
vi.mock('../repositories/member-session.repository', () => ({
  MemberSessionRepository: class {
    findByTokenHash = vi.fn(async (h: string) => {
      const r = state.rows.get(h);
      return r ? { ...r } : null;
    });
    rotate = vi.fn(async (old: string, next: Omit<Row, 'id' | 'revokedAt' | 'replacedByTokenHash' | 'userAgent'> & { userAgent?: string }) => {
      const o = state.rows.get(old)!;
      o.revokedAt = new Date();
      o.replacedByTokenHash = next.tokenHash;
      state.n += 1;
      const row: Row = { ...next, id: `s${state.n}`, revokedAt: null, replacedByTokenHash: null, userAgent: next.userAgent ?? null };
      state.rows.set(row.tokenHash, row);
      return row;
    });
    revokeFamily = vi.fn(async (family: string) => {
      for (const r of state.rows.values()) if (r.family === family && !r.revokedAt) r.revokedAt = new Date();
    });
  },
}));

import { MemberAuthService } from './member-auth.service';

const UA = 'FitCloud-Android/0.1.10';
const live = () => [...state.rows.values()].filter((r) => !r.revokedAt);

describe('member refresh retry grace window', () => {
  const service = new MemberAuthService('tenant-1');

  beforeEach(() => {
    state.rows.clear();
    state.n = 0;
    state.rows.set(hashToken('m-A'), { id: 's0', tenantId: 'tenant-1', memberId: 'mem-1', tokenHash: hashToken('m-A'), family: 'fam', expiresAt: new Date(Date.now() + 86_400_000), revokedAt: null, replacedByTokenHash: null, userAgent: UA });
  });

  it('a retry with the just-rotated token gets a new working pair and keeps the session', async () => {
    const first = await service.refreshTokens('m-A', { userAgent: UA });
    const retry = await service.refreshTokens('m-A', { userAgent: UA });
    expect(retry.refreshToken).not.toBe(first.refreshToken);
    expect(live().map((r) => r.tokenHash)).toEqual([hashToken(retry.refreshToken)]);
  });

  it('after the replacement was used, the old token is reuse (family revoked)', async () => {
    const first = await service.refreshTokens('m-A', { userAgent: UA });
    await service.refreshTokens(first.refreshToken, { userAgent: UA });
    await expect(service.refreshTokens('m-A', { userAgent: UA })).rejects.toMatchObject({ code: 'TOKEN_REUSE_DETECTED' });
    expect(live()).toHaveLength(0);
  });

  it('a retry from another device is reuse', async () => {
    await service.refreshTokens('m-A', { userAgent: UA });
    await expect(service.refreshTokens('m-A', { userAgent: 'curl/8' })).rejects.toMatchObject({ code: 'TOKEN_REUSE_DETECTED' });
    expect(live()).toHaveLength(0);
  });

  it('outside the window the old token is reuse', async () => {
    await service.refreshTokens('m-A', { userAgent: UA });
    state.rows.get(hashToken('m-A'))!.revokedAt = new Date(Date.now() - 31_000);
    await expect(service.refreshTokens('m-A', { userAgent: UA })).rejects.toMatchObject({ code: 'TOKEN_REUSE_DETECTED' });
  });
});
