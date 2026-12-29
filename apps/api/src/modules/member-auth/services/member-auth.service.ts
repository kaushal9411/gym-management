import { randomUUID } from 'node:crypto';

import { env } from '../../../config/env';
import { AppError, UnauthenticatedError, ValidationError } from '../../../core/errors/app-error';
import { ErrorCode } from '../../../core/errors/error-codes';
import { eventBus } from '../../../core/events/event-bus';
import { authLogger, securityLogger } from '../../../core/logging/logger';
import { memberJwtService } from '../../../core/security/member-jwt.service';
import { assertPasswordPolicy, passwordService } from '../../../core/security/password.service';
import { generateNumericOtp, generateOpaqueToken, hashToken } from '../../../core/security/token.util';
import { getTenantScopedClient, type TenantScopedPrisma } from '../../../infrastructure/database/tenant-scoped-client';
import { AuditLogRepository } from '../../authentication/repositories/audit-log.repository';
import { isRefreshRetryWithinGrace } from '../../authentication/utils/refresh-grace.util';
import { decryptMemberContactNullable, hashPhone, phoneHashCandidates } from '../../members/utils/member-pii.util';
import { MemberCredentialRepository } from '../repositories/member-credential.repository';
import { MemberOtpRepository } from '../repositories/member-otp.repository';
import { MemberSessionRepository } from '../repositories/member-session.repository';
import { MemberVerificationRepository } from '../repositories/member-verification.repository';
import type { DeviceInfo, MemberAuthSuccess, MemberProfileDto } from '../types/member-auth.types';

const REFRESH_TOKEN_BYTES = 32;
const ACTIVATION_TTL_HOURS = 72;
const PASSWORD_RESET_TTL_MINUTES = 30;

export const MemberAuthEvents = {
  ActivationRequested: 'member_auth.activation_requested',
  PasswordResetRequested: 'member_auth.password_reset_requested',
  OtpIssued: 'member_auth.otp_issued',
} as const;

/**
 * Login identifier is the member's own `memberId` code (e.g. "MEM-0007"),
 * not email — `Member.email` is optional and NOT unique per tenant (no
 * `@@unique([tenantId, email])`, confirmed in schema), so it can't safely
 * resolve to exactly one row. `memberId` already carries `@@unique([tenantId,
 * memberId])` and is what members already see on their own QR/ID, making it
 * a natural login handle without touching the pre-existing `Member` schema.
 */
export class MemberAuthService {
  private readonly db: TenantScopedPrisma;
  private readonly credentials: MemberCredentialRepository;
  private readonly sessions: MemberSessionRepository;
  private readonly verifications: MemberVerificationRepository;
  private readonly otps: MemberOtpRepository;
  private readonly auditLog: AuditLogRepository;

  constructor(private readonly tenantId: string) {
    this.db = getTenantScopedClient(tenantId);
    this.credentials = new MemberCredentialRepository(this.db);
    this.sessions = new MemberSessionRepository(this.db);
    this.verifications = new MemberVerificationRepository(this.db);
    this.otps = new MemberOtpRepository(this.db);
    this.auditLog = new AuditLogRepository(this.db);
  }

  async login(memberCode: string, password: string, device: DeviceInfo): Promise<MemberAuthSuccess> {
    const member = decryptMemberContactNullable(
      await this.db.member.findFirst({
        where: { tenantId: this.tenantId, memberId: memberCode, deletedAt: null },
      }),
    );
    const credential = member ? await this.credentials.findByMemberId(this.tenantId, member.id) : null;

    const passwordToCompare = credential?.passwordHash ?? '$2a$12$invalidinvalidinvaliduinvalidinvalidinvalidinvalidin';
    const passwordMatches = await passwordService.verify(password, passwordToCompare);

    if (!member || !credential || !passwordMatches) {
      if (credential) await this.recordFailure(credential.id, credential.failedLoginAttempts);
      await this.auditLog.record({
        tenantId: this.tenantId,
        actorUserId: null,
        actorRole: 'MEMBER',
        action: 'member_auth.login_failed',
        ipAddress: device.ipAddress,
        userAgent: device.userAgent,
      });
      throw new AppError(ErrorCode.INVALID_CREDENTIALS, 'Incorrect member ID or password', 401);
    }

    if (credential.lockedUntil && credential.lockedUntil.getTime() > Date.now()) {
      throw new AppError(ErrorCode.ACCOUNT_LOCKED, 'Too many failed attempts. This account is temporarily locked.', 423);
    }
    if (credential.status !== 'ACTIVE') {
      throw new AppError(ErrorCode.ACCOUNT_SUSPENDED, 'Portal access is not active for this account.', 403);
    }

    await this.credentials.resetFailedLogins(credential.id);
    await this.credentials.touchLastLogin(credential.id);

    const tokens = await this.issueTokens(member.id, device);

    await this.auditLog.record({
      tenantId: this.tenantId,
      actorUserId: null,
      actorRole: 'MEMBER',
      action: 'member_auth.login_succeeded',
      entityType: 'member',
      entityId: member.id,
      ipAddress: device.ipAddress,
      userAgent: device.userAgent,
    });
    authLogger.info('Member portal login succeeded', { memberId: member.id });

    return { member: this.toProfileDto(member), ...tokens };
  }

  // ── Phone-number login (OTP, delivered by email + SMS when a phone is on file) ───────────────

  /** Never reveals whether the phone matches an account — same silent-success contract as `forgotPassword`. */
  async requestPhoneLoginOtp(phone: string): Promise<void> {
    const member = await this.findPhoneLoginMember(phone);
    if (!member) return;

    await this.issueOtp(member.id, member.email, `${member.firstName} ${member.lastName}`.trim(), member.phone);
  }

  async resendPhoneLoginOtp(phone: string): Promise<void> {
    const member = await this.findPhoneLoginMember(phone);
    if (!member) return;

    const lastIssuedAt = await this.otps.getLatestOtpIssuedAt(this.tenantId, member.id, 'MOBILE_LOGIN');
    if (lastIssuedAt && Date.now() - lastIssuedAt.getTime() < env.security.otpResendCooldownSeconds * 1000) {
      throw new AppError(ErrorCode.RATE_LIMITED, 'Please wait before requesting another code.', 429);
    }

    await this.issueOtp(member.id, member.email, `${member.firstName} ${member.lastName}`.trim(), member.phone);
  }

  /** Same shape as `login()`'s tail — the member plane has no 2FA cascade to honor, so a valid OTP goes straight to a session. */
  async verifyPhoneLoginOtp(phone: string, code: string, device: DeviceInfo): Promise<MemberAuthSuccess> {
    const member = await this.findMemberByPhone(phone);
    if (!member) throw new AppError(ErrorCode.OTP_INVALID, 'Incorrect code. Check and try again.', 401);

    const result = await this.otps.verifyOtp(this.tenantId, member.id, 'MOBILE_LOGIN', hashToken(code));
    if (result === 'expired') throw new AppError(ErrorCode.OTP_EXPIRED, 'This code has expired. Request a new one.', 401);
    if (result === 'max_attempts') {
      throw new AppError(ErrorCode.OTP_INVALID, 'Too many incorrect attempts. Request a new code.', 401);
    }
    if (result === 'invalid') throw new AppError(ErrorCode.OTP_INVALID, 'Incorrect code. Check and try again.', 401);

    const credential = await this.credentials.findByMemberId(this.tenantId, member.id);
    if (!credential) throw new AppError(ErrorCode.NOT_FOUND, 'Portal access is not set up for this member.', 404);
    if (credential.lockedUntil && credential.lockedUntil.getTime() > Date.now()) {
      throw new AppError(ErrorCode.ACCOUNT_LOCKED, 'Too many failed attempts. This account is temporarily locked.', 423);
    }
    if (credential.status !== 'ACTIVE') {
      throw new AppError(ErrorCode.ACCOUNT_SUSPENDED, 'Portal access is not active for this account.', 403);
    }

    await this.credentials.resetFailedLogins(credential.id);
    await this.credentials.touchLastLogin(credential.id);

    const tokens = await this.issueTokens(member.id, device);

    await this.auditLog.record({
      tenantId: this.tenantId,
      actorUserId: null,
      actorRole: 'MEMBER',
      action: 'member_auth.login_succeeded',
      entityType: 'member',
      entityId: member.id,
      ipAddress: device.ipAddress,
      userAgent: device.userAgent,
    });
    authLogger.info('Member portal phone login succeeded', { memberId: member.id });

    return { member: this.toProfileDto(member), ...tokens };
  }

  async refreshTokens(refreshTokenPlain: string, device: DeviceInfo): Promise<Omit<MemberAuthSuccess, 'member'>> {
    let tokenHash = hashToken(refreshTokenPlain);
    let existing = await this.sessions.findByTokenHash(tokenHash);
    if (!existing) throw new UnauthenticatedError(ErrorCode.TOKEN_INVALID, 'Refresh token is invalid');

    // Retry after a lost response: continue from the still-unused replacement (refresh-grace.util.ts).
    if (existing.revokedAt && existing.replacedByTokenHash) {
      const replacement = await this.sessions.findByTokenHash(existing.replacedByTokenHash);
      if (
        replacement &&
        replacement.memberId === existing.memberId &&
        replacement.tenantId === existing.tenantId &&
        isRefreshRetryWithinGrace(existing, replacement, device.userAgent)
      ) {
        securityLogger.info('Member refresh retry within grace window — continued from the replacement token', {
          memberId: existing.memberId,
          family: existing.family,
        });
        tokenHash = replacement.tokenHash;
        existing = replacement;
      }
    }

    if (existing.revokedAt) {
      await this.sessions.revokeFamily(existing.family);
      securityLogger.warn('Member refresh token reuse detected — session family revoked', {
        memberId: existing.memberId,
        family: existing.family,
      });
      throw new UnauthenticatedError(ErrorCode.TOKEN_REUSE_DETECTED, 'Session invalidated for security reasons');
    }
    if (existing.expiresAt.getTime() < Date.now()) {
      throw new UnauthenticatedError(ErrorCode.TOKEN_EXPIRED, 'Refresh token has expired');
    }

    const credential = await this.credentials.findByMemberId(this.tenantId, existing.memberId);
    if (!credential || credential.status !== 'ACTIVE')
      throw new UnauthenticatedError(ErrorCode.TOKEN_INVALID, 'Portal access is not active');

    const nextPlain = generateOpaqueToken(REFRESH_TOKEN_BYTES);
    const nextSession = await this.sessions.rotate(tokenHash, {
      tenantId: this.tenantId,
      memberId: existing.memberId,
      tokenHash: hashToken(nextPlain),
      family: existing.family,
      expiresAt: new Date(Date.now() + env.jwt.refreshTtlDays * 86_400_000),
      ipAddress: device.ipAddress,
      userAgent: device.userAgent,
    });

    const access = memberJwtService.signAccessToken({
      memberId: existing.memberId,
      tenantId: this.tenantId,
      sid: nextSession.id,
    });
    return {
      accessToken: access.token,
      accessTokenExpiresAt: access.expiresAt.toISOString(),
      refreshToken: nextPlain,
    };
  }

  async logout(refreshTokenPlain: string): Promise<void> {
    await this.sessions.revoke(hashToken(refreshTokenPlain));
  }

  /**
   * Called by `MemberService#sendPortalInvite` (members module) — creates
   * the auth-capable row (first invite) or just re-issues a fresh token
   * (resend, e.g. the original email never arrived) and emails an
   * activation link. Rejects if the member already activated — resending
   * is only meaningful while still PENDING_ACTIVATION.
   */
  async createOrResendInvite(memberId: string, memberName: string, email: string): Promise<void> {
    let credential = await this.credentials.findByMemberId(this.tenantId, memberId);
    if (credential && credential.status !== 'PENDING_ACTIVATION') {
      throw new AppError(ErrorCode.CONFLICT, 'This member has already activated portal access.', 409);
    }
    if (!credential) {
      credential = await this.credentials.create({
        tenantId: this.tenantId,
        memberId,
        passwordHash: await passwordService.hash(generateOpaqueToken(24)),
        status: 'PENDING_ACTIVATION',
      });
    }

    const token = generateOpaqueToken();
    const expiresAt = new Date(Date.now() + ACTIVATION_TTL_HOURS * 3600_000);
    await this.verifications.create({
      tenantId: this.tenantId,
      memberId,
      purpose: 'ACTIVATION',
      tokenHash: hashToken(token),
      expiresAt,
    });
    eventBus.emitEvent(MemberAuthEvents.ActivationRequested, {
      tenantId: this.tenantId,
      memberId,
      email,
      name: memberName,
      token,
    });
    authLogger.info('Member portal invite created/resent', {
      memberId,
      credentialId: credential.id,
    });
  }

  async lookupVerification(token: string, purpose: 'ACTIVATION' | 'PASSWORD_RESET'): Promise<{ memberName: string; expiresAt: string }> {
    const verification = await this.mustFindVerification(token, purpose);
    const member = await this.db.member.findFirst({
      where: { tenantId: this.tenantId, id: verification.memberId },
    });
    if (!member) throw new AppError(ErrorCode.NOT_FOUND, 'Member not found.', 404);
    return {
      memberName: `${member.firstName} ${member.lastName}`.trim(),
      expiresAt: verification.expiresAt.toISOString(),
    };
  }

  async acceptActivation(token: string, password: string): Promise<void> {
    assertPasswordPolicy(password);
    const verification = await this.mustFindVerification(token, 'ACTIVATION');
    const credential = await this.credentials.findByMemberId(this.tenantId, verification.memberId);
    if (!credential) throw new AppError(ErrorCode.NOT_FOUND, 'Portal access is not set up for this member.', 404);

    await this.credentials.setPassword(credential.id, await passwordService.hash(password));
    await this.verifications.consume(verification.id);
    await this.auditLog.record({
      tenantId: this.tenantId,
      actorUserId: null,
      actorRole: 'MEMBER',
      action: 'member_auth.activated',
      entityType: 'member',
      entityId: verification.memberId,
    });
  }

  async forgotPassword(memberCode: string): Promise<void> {
    const member = decryptMemberContactNullable(
      await this.db.member.findFirst({
        where: { tenantId: this.tenantId, memberId: memberCode, deletedAt: null },
      }),
    );
    if (!member || !member.email) return; // don't reveal whether a member/portal account exists
    const credential = await this.credentials.findByMemberId(this.tenantId, member.id);
    if (!credential || credential.status !== 'ACTIVE') return;

    const token = generateOpaqueToken();
    const expiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MINUTES * 60_000);
    await this.verifications.create({
      tenantId: this.tenantId,
      memberId: member.id,
      purpose: 'PASSWORD_RESET',
      tokenHash: hashToken(token),
      expiresAt,
    });
    eventBus.emitEvent(MemberAuthEvents.PasswordResetRequested, {
      tenantId: this.tenantId,
      email: member.email,
      name: `${member.firstName} ${member.lastName}`.trim(),
      token,
    });
  }

  /**
   * Staff-triggered (from `MemberService#sendPortalPasswordReset`) — unlike
   * `forgotPassword` above (self-service, enumeration-safe, silently no-ops
   * on a bad/inactive lookup), the caller here already fetched the member by
   * internal id and confirmed they have an email on file, so this fails
   * loudly: 404 if portal access was never enabled, a clear validation error
   * if it's still PENDING_ACTIVATION/SUSPENDED rather than ACTIVE (use
   * "Enable portal access" / resend-invite for a not-yet-activated member —
   * this endpoint is specifically for "I already have an account but forgot
   * my password").
   */
  async adminResetPassword(memberId: string, memberName: string, email: string): Promise<void> {
    const credential = await this.credentials.findByMemberId(this.tenantId, memberId);
    if (!credential) throw new AppError(ErrorCode.NOT_FOUND, 'Portal access is not set up for this member.', 404);
    if (credential.status !== 'ACTIVE') {
      throw new AppError(
        ErrorCode.VALIDATION_ERROR,
        'This member has not activated portal access yet — use "Enable portal access" instead.',
        422,
      );
    }

    const token = generateOpaqueToken();
    const expiresAt = new Date(Date.now() + PASSWORD_RESET_TTL_MINUTES * 60_000);
    await this.verifications.create({
      tenantId: this.tenantId,
      memberId,
      purpose: 'PASSWORD_RESET',
      tokenHash: hashToken(token),
      expiresAt,
    });
    eventBus.emitEvent(MemberAuthEvents.PasswordResetRequested, {
      tenantId: this.tenantId,
      email,
      name: memberName,
      token,
    });
    authLogger.info('Member portal password reset requested by staff', { memberId });
  }

  async resetPassword(token: string, password: string): Promise<void> {
    assertPasswordPolicy(password);
    const verification = await this.mustFindVerification(token, 'PASSWORD_RESET');
    const credential = await this.credentials.findByMemberId(this.tenantId, verification.memberId);
    if (!credential) throw new AppError(ErrorCode.NOT_FOUND, 'Portal access is not set up for this member.', 404);

    await this.credentials.setPassword(credential.id, await passwordService.hash(password));
    await this.verifications.consume(verification.id);
    // A password reset should invalidate every existing session — resetting
    // the password is exactly the moment a compromised session needs to die.
    await this.sessions.revokeAllForMember(this.tenantId, verification.memberId);
  }

  /**
   * In-app password change (authenticated) — distinct from the
   * `forgotPassword`/`resetPassword` email-token flow above, and the only
   * way a member could change their password until now (the portal had no
   * such route at all; a forgotten-vs-just-want-to-change password both
   * had to go through logging out and requesting a reset email). Same
   * "revoke every other session" guarantee as `resetPassword` — a changed
   * password is exactly the moment a stale/compromised session should die.
   */
  async changePassword(memberId: string, currentPassword: string, newPassword: string): Promise<void> {
    assertPasswordPolicy(newPassword);
    const credential = await this.credentials.findByMemberId(this.tenantId, memberId);
    if (!credential) throw new AppError(ErrorCode.NOT_FOUND, 'Portal access is not set up for this member.', 404);

    const matches = await passwordService.verify(currentPassword, credential.passwordHash);
    if (!matches) {
      throw new ValidationError('Current password is incorrect', {
        fields: [{ field: 'currentPassword', message: 'Current password is incorrect' }],
      });
    }

    await this.credentials.setPassword(credential.id, await passwordService.hash(newPassword));
    await this.sessions.revokeAllForMember(this.tenantId, memberId);
    await this.auditLog.record({
      tenantId: this.tenantId,
      actorUserId: null,
      actorRole: 'MEMBER',
      action: 'member_auth.password_changed',
      entityType: 'member',
      entityId: memberId,
    });
  }

  /**
   * Re-authentication gate for sensitive profile edits (email change). A
   * wrong password counts toward the same failed-login throttle/lockout as
   * `login` and answers 422 (not 401 — a 401 would make clients treat the
   * still-valid session as expired and bounce the member to sign-in).
   */
  async verifyCurrentPassword(memberId: string, password: string): Promise<void> {
    const credential = await this.credentials.findByMemberId(this.tenantId, memberId);
    if (!credential) throw new AppError(ErrorCode.NOT_FOUND, 'Portal access is not set up for this member.', 404);
    if (credential.lockedUntil && credential.lockedUntil.getTime() > Date.now()) {
      throw new AppError(ErrorCode.ACCOUNT_LOCKED, 'Too many failed attempts. This account is temporarily locked.', 423);
    }
    const matches = await passwordService.verify(password, credential.passwordHash);
    if (!matches) {
      await this.recordFailure(credential.id, credential.failedLoginAttempts);
      await this.auditLog.record({
        tenantId: this.tenantId,
        actorUserId: null,
        actorRole: 'MEMBER',
        action: 'member_auth.reauth_failed',
        entityType: 'member',
        entityId: memberId,
      });
      throw new ValidationError('Current password is incorrect', {
        fields: [{ field: 'currentPassword', message: 'Current password is incorrect' }],
      });
    }
    if (credential.failedLoginAttempts > 0) await this.credentials.resetFailedLogins(credential.id);
  }

  // ── internals ───────────────────────────────────────────────────────────

  /** The member a phone code may be sent to, else null. Send and resend share it, so neither can issue a code that verify would then refuse. */
  private async findPhoneLoginMember(phone: string) {
    const member = await this.findMemberByPhone(phone);
    if (!member?.email) return null; // nothing to deliver the code to yet
    const credential = await this.credentials.findByMemberId(this.tenantId, member.id);
    if (!credential || credential.status !== 'ACTIVE') return null;
    if (credential.lockedUntil && credential.lockedUntil.getTime() > Date.now()) return null;
    return { ...member, email: member.email };
  }

  /**
   * Format-insensitive: "+91 98765 00000", "09876500000" and "9876500000" find the
   * same member (stored hashes are of the phone as originally typed, so every
   * common stored variant is tried — see `phoneHashCandidates`). An exact stored
   * match wins if several variants exist in one gym.
   */
  private async findMemberByPhone(phone: string) {
    const rows = await this.db.member.findMany({
      where: { tenantId: this.tenantId, phoneHash: { in: phoneHashCandidates(phone) }, deletedAt: null },
      orderBy: { createdAt: 'asc' },
      take: 5,
    });
    const exact = hashPhone(phone);
    return decryptMemberContactNullable(rows.find((r) => r.phoneHash === exact) ?? rows[0] ?? null);
  }

  private async issueOtp(memberId: string, email: string, name: string, phone: string | null): Promise<void> {
    const code = generateNumericOtp(env.security.otpLength);
    const expiresAt = new Date(Date.now() + env.security.otpTtlSeconds * 1000);
    await this.otps.createOtp(this.tenantId, memberId, hashToken(code), 'MOBILE_LOGIN', expiresAt);
    eventBus.emitEvent(MemberAuthEvents.OtpIssued, {
      tenantId: this.tenantId,
      memberId,
      name,
      email,
      phone,
      code,
      expiresInMinutes: Math.round(env.security.otpTtlSeconds / 60),
    });
  }

  private async issueTokens(memberId: string, device: DeviceInfo) {
    const refreshPlain = generateOpaqueToken(REFRESH_TOKEN_BYTES);
    const session = await this.sessions.create({
      tenantId: this.tenantId,
      memberId,
      tokenHash: hashToken(refreshPlain),
      family: randomUUID(),
      expiresAt: new Date(Date.now() + env.jwt.refreshTtlDays * 86_400_000),
      ipAddress: device.ipAddress,
      userAgent: device.userAgent,
    });
    const access = memberJwtService.signAccessToken({
      memberId,
      tenantId: this.tenantId,
      sid: session.id,
    });
    return {
      accessToken: access.token,
      accessTokenExpiresAt: access.expiresAt.toISOString(),
      refreshToken: refreshPlain,
    };
  }

  private async recordFailure(credentialId: string, currentAttempts: number): Promise<void> {
    const attempts = currentAttempts + 1;
    const lockedUntil = attempts >= env.security.loginMaxAttempts ? new Date(Date.now() + env.security.loginLockoutMinutes * 60_000) : null;
    await this.credentials.recordFailedLogin(credentialId, attempts, lockedUntil);
  }

  private async mustFindVerification(token: string, purpose: 'ACTIVATION' | 'PASSWORD_RESET') {
    const verification = await this.verifications.findByTokenHash(hashToken(token));
    if (!verification || verification.purpose !== purpose || verification.consumedAt) {
      throw new AppError(ErrorCode.TOKEN_INVALID, 'This link is invalid or has already been used.', 400);
    }
    if (verification.expiresAt.getTime() < Date.now()) {
      throw new AppError(ErrorCode.TOKEN_EXPIRED, 'This link has expired.', 400);
    }
    return verification;
  }

  private toProfileDto(member: {
    id: string;
    memberId: string;
    firstName: string;
    lastName: string;
    email: string | null;
    status: string;
  }): MemberProfileDto {
    return {
      id: member.id,
      memberId: member.memberId,
      name: `${member.firstName} ${member.lastName}`.trim(),
      email: member.email,
      status: member.status,
    };
  }
}

export const buildMemberAuthService = (tenantId: string): MemberAuthService => new MemberAuthService(tenantId);
