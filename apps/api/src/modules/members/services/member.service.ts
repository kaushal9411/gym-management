import type { DurationType, Prisma } from '@prisma/client';
import QRCode from 'qrcode';

import { AppError, ConflictError, NotFoundError } from '../../../core/errors/app-error';
import { ErrorCode } from '../../../core/errors/error-codes';
import { generateOpaqueToken } from '../../../core/security/token.util';
import { isDataUrl, presignGetUrl, uploadDataUrl } from '../../../core/storage/storage.service';
import { businessDate, businessDay } from '../../../core/utils/business-time';
import { getTenantScopedClient, type TenantScopedPrisma } from '../../../infrastructure/database/tenant-scoped-client';
import { assertBranchAccess, getBranchAccess } from '../../authentication/middlewares/branch-access.middleware';
import { AuditLogRepository } from '../../authentication/repositories/audit-log.repository';
import type { IamActor } from '../../authentication/utils/actor.util';
import { MemberBalanceService, membershipExpectedTotal, membershipFeesAtAssignment } from '../../finance/services/member-balance.service';
import { MemberAuthService } from '../../member-auth/services/member-auth.service';
import { notifyMembershipAssigned, notifyMembershipRenewed, notifyNewMemberRegistration } from '../../tenant-notifications/services/notification-trigger.service';
import {
  type AssignMembershipInput,
  type AssignTrainerInput,
  type BulkMemberActionResult,
  type CancelMembershipInput,
  type CreateMemberInput,
  type DowngradeMembershipInput,
  type ExtendMembershipInput,
  type FreezeMembershipInput,
  type GuestVisitDto,
  type ListMembersQuery,
  type LogGuestVisitInput,
  type LogPtSessionInput,
  type MemberBulkImportResult,
  type MemberBulkImportRow,
  type MemberDetailDto,
  type MemberDocumentDto,
  type MemberListItemDto,
  type MemberStatsDto,
  type MembershipTransferDto,
  type PlanUsageDto,
  type PtSessionLogDto,
  type RenewMembershipInput,
  type TransferBranchInput,
  type UpdateMemberInput,
  type UpgradeMembershipInput,
  type UploadDocumentInput,
} from '../dto/member.dto';
import { GuestVisitRepository } from '../repositories/guest-visit.repository';
import { MemberDocumentRepository } from '../repositories/member-document.repository';
import { MemberRepository, type MemberRow } from '../repositories/member.repository';
import { MembershipPlanRepository } from '../repositories/membership-plan.repository';
import { MembershipRepository } from '../repositories/membership.repository';
import { PtSessionLogRepository } from '../repositories/pt-session-log.repository';
import { addDayDuration } from '../utils/duration.util';
import { membershipDaysLeft, membershipValidOn } from '../utils/membership-validity.util';
import { computePlanChangeCredit } from '../utils/plan-change-credit.util';
import { computeFinalMembershipPrice } from '../utils/plan-pricing.util';

import { GDPR_ERASED_NOTE } from './member-gdpr.service';
import { MembershipTransferService } from './membership-transfer.service';


interface RenewablePlan {
  id: string;
  durationValue: number;
  durationType: DurationType;
  price: Prisma.Decimal;
}

/** Shared with `member-portal`'s self-service renewal checkout — a member-initiated renewal must pass the exact same "already expired" rule a staff-initiated one does. */
export function assertRenewalEligible(current: { endDate: Date }): void {
  // Still valid through its last day (India) — renewable from the next day, so the new one starts right after it.
  if (membershipValidOn(current.endDate)) {
    throw new AppError(
      ErrorCode.VALIDATION_ERROR,
      `This membership is still active until ${current.endDate.toISOString().slice(0, 10)} — it can only be renewed once it has expired.`,
      422,
    );
  }
}

/** Shared with `member-portal`'s self-service renewal checkout — the actual supersede-old/create-new mutation, identical for a staff-initiated or member-initiated renewal. */
export async function performRenewal(
  memberships: MembershipRepository,
  tenantId: string,
  memberId: string,
  currentMembershipId: string,
  plan: RenewablePlan,
  autoRenew: boolean,
) {
  await memberships.supersede(currentMembershipId);
  // India's calendar day, not the UTC one (still "yesterday" until 05:30 IST).
  const today = businessDay();
  const endDate = addDayDuration(today, plan.durationValue, plan.durationType);
  return memberships.create({
    tenantId,
    memberId,
    planId: plan.id,
    startDate: today,
    endDate,
    durationDays: daysBetween(today, endDate),
    priceAtAssignment: plan.price,
    status: 'ACTIVE',
    autoRenew,
  });
}

function toListItem(
  member: MemberRow,
  outstandingAmount = '0.00',
  activity: { lastCheckInAt: string | null; visitsThisMonth: number } = { lastCheckInAt: null, visitsThisMonth: 0 },
): MemberListItemDto {
  // Falls back to a PENDING (future-dated) membership when there's no ACTIVE
  // one, so staff still see what's coming up rather than a blank "no plan"
  // — the two are mutually exclusive per member (assignMembership blocks a
  // second assignment while either is outstanding).
  const activeMembership =
    member.memberships.find((m) => m.status === 'ACTIVE') ?? member.memberships.find((m) => m.status === 'PENDING');
  return {
    id: member.id,
    memberId: member.memberId,
    firstName: member.firstName,
    lastName: member.lastName,
    name: `${member.firstName} ${member.lastName}`.trim(),
    profilePhotoUrl: member.profilePhotoUrl,
    email: member.email,
    phone: member.phone,
    gender: member.gender,
    status: member.status,
    branch: { id: member.branch.id, name: member.branch.name },
    trainer: member.trainer ? { id: member.trainer.id, name: member.trainer.name } : null,
    currentMembership: activeMembership
      ? {
          id: activeMembership.id,
          planId: activeMembership.planId,
          planName: activeMembership.plan.name,
          startDate: activeMembership.startDate.toISOString(),
          endDate: activeMembership.endDate.toISOString(),
          status: activeMembership.status,
          autoRenew: activeMembership.autoRenew,
        }
      : null,
    joiningDate: member.joiningDate.toISOString(),
    createdAt: member.createdAt.toISOString(),
    deletedAt: member.deletedAt?.toISOString() ?? null,
    outstandingAmount,
    lastCheckInAt: activity.lastCheckInAt,
    visitsThisMonth: activity.visitsThisMonth,
  };
}

function toDetail(member: MemberRow, planUsage: PlanUsageDto | null, outstandingAmount = '0.00', membershipTransfers: MembershipTransferDto[] = []): MemberDetailDto {
  const listItem = toListItem(member, outstandingAmount);
  const activeMembership = member.memberships.find((m) => m.status === 'ACTIVE');
  const canCheckIn = member.status === 'ACTIVE' && !!activeMembership && membershipValidOn(activeMembership.endDate);
  return {
    ...listItem,
    planUsage,
    dateOfBirth: member.dateOfBirth?.toISOString() ?? null,
    bloodGroup: member.bloodGroup,
    height: member.height?.toString() ?? null,
    weight: member.weight?.toString() ?? null,
    occupation: member.occupation,
    addressLine: member.addressLine,
    city: member.city,
    state: member.state,
    country: member.country,
    postalCode: member.postalCode,
    emergencyContactName: member.emergencyContactName,
    emergencyContactPhone: member.emergencyContactPhone,
    emergencyContactRelation: member.emergencyContactRelation,
    medicalConditions: member.medicalConditions,
    allergies: member.allergies,
    fitnessGoals: member.fitnessGoals,
    notes: member.notes,
    qrCodeToken: member.qrCodeToken,
    qrCodeImageUrl: member.qrCodeImageUrl,
    biometricId: member.biometricId,
    fatherNameOrAadhaar: member.fatherNameOrAadhaar,
    maritalStatus: member.maritalStatus,
    anniversary: member.anniversary?.toISOString() ?? null,
    goal: member.goal,
    registrationFee: member.registrationFee?.toString() ?? null,
    bodyType: member.bodyType,
    foodPreference: member.foodPreference,
    healthHeartCondition: member.healthHeartCondition,
    healthPainDuringActivity: member.healthPainDuringActivity,
    healthDizzinessOrBalance: member.healthDizzinessOrBalance,
    healthDiabetesOrBp: member.healthDiabetesOrBp,
    healthAsthma: member.healthAsthma,
    healthBoneOrJointProblem: member.healthBoneOrJointProblem,
    healthOtherCondition: member.healthOtherCondition,
    awarenessSource: member.awarenessSource,
    healthScreeningOtherDetails: member.healthScreeningOtherDetails,
    referredByMember: member.referredByMember
      ? {
          id: member.referredByMember.id,
          memberId: member.referredByMember.memberId,
          name: `${member.referredByMember.firstName} ${member.referredByMember.lastName}`.trim(),
        }
      : null,
    portalStatus: member.credential?.status ?? null,
    canCheckIn,
    membershipTransfers,
    membershipHistory: member.memberships.map((m) => ({
      id: m.id,
      planId: m.planId,
      planName: m.plan.name,
      startDate: m.startDate.toISOString(),
      endDate: m.endDate.toISOString(),
      durationDays: m.durationDays,
      priceAtAssignment: m.priceAtAssignment.toString(),
      targetWeight: m.targetWeight?.toString() ?? null,
      status: m.status,
      autoRenew: m.autoRenew,
      createdAt: m.createdAt.toISOString(),
    })),
    freezeHistory: member.freezes.map((f) => ({
      id: f.id,
      membershipId: f.membershipId,
      reason: f.reason,
      frozenAt: f.frozenAt.toISOString(),
      unfrozenAt: f.unfrozenAt?.toISOString() ?? null,
    })),
    updatedAt: member.updatedAt.toISOString(),
  };
}

async function buildQrCode(tenantId: string, token: string): Promise<string> {
  const dataUrl = await QRCode.toDataURL(`fitcloud-member:${tenantId}:${token}`, { width: 320, margin: 1 });
  return uploadDataUrl(dataUrl, { keyPrefix: 'qr-codes', visibility: 'public' });
}

export class MemberService {
  private readonly db: TenantScopedPrisma;
  private readonly members: MemberRepository;
  private readonly membershipPlans: MembershipPlanRepository;
  private readonly memberships: MembershipRepository;
  private readonly documents: MemberDocumentRepository;
  private readonly guestVisits: GuestVisitRepository;
  private readonly ptSessionLogs: PtSessionLogRepository;
  private readonly auditLog: AuditLogRepository;

  constructor(private readonly tenantId: string) {
    this.db = getTenantScopedClient(tenantId);
    this.members = new MemberRepository(this.db);
    this.membershipPlans = new MembershipPlanRepository(this.db);
    this.memberships = new MembershipRepository(this.db);
    this.documents = new MemberDocumentRepository(this.db);
    this.guestVisits = new GuestVisitRepository(this.db);
    this.ptSessionLogs = new PtSessionLogRepository(this.db);
    this.auditLog = new AuditLogRepository(this.db);
  }

  async list(query: ListMembersQuery, actorUserId: string) {
    const restrictToBranchIds = await this.resolveBranchRestriction(actorUserId);
    const { items, total } = await this.members.list(this.tenantId, query, restrictToBranchIds);
    const outstandingByMember = await this.buildOutstandingAmounts(items.map((m) => m.id));
    const activityByMember = await this.buildActivity(items.map((m) => m.id));
    return {
      items: items.map((m) => toListItem(m, outstandingByMember.get(m.id) ?? '0.00', activityByMember.get(m.id))),
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.ceil(total / query.limit),
    };
  }

  /** Counts and short lists behind the Members page's report panels. Honors the caller's branch access plus an optional single-branch filter. */
  async getStats(actorUserId: string, branchId?: string): Promise<MemberStatsDto> {
    const restrict = await this.resolveBranchRestriction(actorUserId);
    const branchWhere = branchId ? { branchId } : restrict ? { branchId: { in: restrict } } : {};
    const memberWhere = { tenantId: this.tenantId, deletedAt: null, ...branchWhere };
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const sixMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 5, 1);
    const todayStart = new Date(`${businessDate(now)}T00:00:00.000Z`);
    // Memberships run through their last India day, so "expiring" windows start at today's business day, not now.
    const in7 = new Date(todayStart.getTime() + 7 * 86_400_000);
    const in30 = new Date(todayStart.getTime() + 30 * 86_400_000);
    const fourteenAgo = new Date(now.getTime() - 14 * 86_400_000);
    const OPEN = ['UNPAID', 'PARTIALLY_PAID', 'OVERDUE'] as const;

    const [statusRows, newThisMonth, expiring30, dueRows, checkedInToday, planRows, genderRows, sourceRows, joined, expiringWeek, activeMembers] = await Promise.all([
      this.db.member.groupBy({ by: ['status'], where: memberWhere, _count: { _all: true } }),
      this.db.member.count({ where: { ...memberWhere, createdAt: { gte: monthStart } } }),
      this.db.membership.count({ where: { tenantId: this.tenantId, status: 'ACTIVE', endDate: { gte: todayStart, lte: in30 }, member: memberWhere } }),
      this.db.memberInvoice.groupBy({
        by: ['memberId'],
        where: { tenantId: this.tenantId, status: { in: [...OPEN] }, member: memberWhere },
        _sum: { totalAmount: true },
      }),
      this.db.attendance.count({ where: { tenantId: this.tenantId, deletedAt: null, attendanceDate: todayStart, member: memberWhere } }),
      this.db.membership.groupBy({ by: ['planId'], where: { tenantId: this.tenantId, status: 'ACTIVE', member: memberWhere }, _count: { _all: true } }),
      this.db.member.groupBy({ by: ['gender'], where: memberWhere, _count: { _all: true } }),
      this.db.member.groupBy({ by: ['awarenessSource'], where: memberWhere, _count: { _all: true } }),
      this.db.member.findMany({ where: { ...memberWhere, createdAt: { gte: sixMonthsAgo } }, select: { createdAt: true } }),
      this.db.membership.findMany({
        where: { tenantId: this.tenantId, status: 'ACTIVE', endDate: { gte: todayStart, lte: in7 }, member: memberWhere },
        orderBy: { endDate: 'asc' },
        take: 5,
        select: { endDate: true, member: { select: { id: true, memberId: true, firstName: true, lastName: true } } },
      }),
      this.db.member.findMany({ where: { ...memberWhere, status: 'ACTIVE', createdAt: { lt: fourteenAgo } }, select: { id: true, memberId: true, firstName: true, lastName: true } }),
    ]);

    const byStatus = { ACTIVE: 0, INACTIVE: 0, FROZEN: 0 };
    for (const r of statusRows) byStatus[r.status] = r._count._all;

    const planNames = new Map((await this.db.membershipPlan.findMany({ where: { tenantId: this.tenantId, id: { in: planRows.map((r) => r.planId) } }, select: { id: true, name: true } })).map((p) => [p.id, p.name]));
    const plans = planRows.map((r) => ({ name: planNames.get(r.planId) ?? 'Plan', count: r._count._all })).sort((a, b) => b.count - a.count).slice(0, 5);
    const withPlan = planRows.reduce((sum, r) => sum + r._count._all, 0);
    if (byStatus.ACTIVE + byStatus.FROZEN + byStatus.INACTIVE - withPlan > 0) plans.push({ name: 'No plan', count: byStatus.ACTIVE + byStatus.FROZEN + byStatus.INACTIVE - withPlan });

    const GENDER_LABELS: Record<string, string> = { MALE: 'Male', FEMALE: 'Female', OTHER: 'Other', PREFER_NOT_TO_SAY: 'Prefer not to say' };
    const gender = genderRows.map((r) => ({ label: r.gender ? (GENDER_LABELS[r.gender] ?? r.gender) : 'Not set', count: r._count._all })).sort((a, b) => b.count - a.count);
    const SOURCE_LABELS: Record<string, string> = { SOCIAL_MEDIA: 'Social media', FRIEND_REFERRAL: 'Friend', WALK_IN: 'Walk-in', ADVERTISEMENT: 'Advertisement', ONLINE_SEARCH: 'Online search', OTHER: 'Other' };
    const source = sourceRows.filter((r) => r.awarenessSource).map((r) => ({ label: SOURCE_LABELS[r.awarenessSource!] ?? r.awarenessSource!, count: r._count._all })).sort((a, b) => b.count - a.count);

    const joinedByMonth: Array<{ month: string; count: number }> = [];
    for (let i = 5; i >= 0; i -= 1) {
      const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
      joinedByMonth.push({ month: d.toLocaleString('en', { month: 'short' }), count: joined.filter((j) => j.createdAt.getFullYear() === d.getFullYear() && j.createdAt.getMonth() === d.getMonth()).length });
    }

    const name = (m: { firstName: string; lastName: string }) => `${m.firstName} ${m.lastName}`.trim();
    const highest = [...dueRows].sort((a, b) => Number(b._sum.totalAmount ?? 0) - Number(a._sum.totalAmount ?? 0)).slice(0, 5);
    const dueMembers = new Map((await this.db.member.findMany({ where: { tenantId: this.tenantId, id: { in: highest.map((r) => r.memberId) } }, select: { id: true, memberId: true, firstName: true, lastName: true } })).map((m) => [m.id, m]));

    const lastVisits = activeMembers.length
      ? await this.db.attendance.groupBy({ by: ['memberId'], where: { tenantId: this.tenantId, deletedAt: null, memberId: { in: activeMembers.map((m) => m.id) } }, _max: { checkInTime: true } })
      : [];
    const lastByMember = new Map(lastVisits.map((r) => [r.memberId, r._max.checkInTime]));
    const notVisited = activeMembers
      .map((m) => ({ m, last: lastByMember.get(m.id) ?? null }))
      .filter((x) => !x.last || x.last < fourteenAgo)
      .sort((a, b) => (a.last?.getTime() ?? 0) - (b.last?.getTime() ?? 0))
      .slice(0, 5)
      .map(({ m, last }) => ({ id: m.id, name: name(m), memberId: m.memberId, detail: last ? `Last visit ${Math.floor((now.getTime() - last.getTime()) / 86_400_000)} days ago` : 'Never visited' }));

    return {
      total: byStatus.ACTIVE + byStatus.INACTIVE + byStatus.FROZEN,
      byStatus,
      newThisMonth,
      expiringIn30Days: expiring30,
      withDues: { count: dueRows.length, amount: dueRows.reduce((sum, r) => sum + Number(r._sum.totalAmount ?? 0), 0).toFixed(2) },
      checkedInToday,
      plans,
      gender,
      source,
      joinedByMonth,
      notVisited14Days: notVisited,
      expiringThisWeek: expiringWeek.map((e) => ({
        id: e.member.id,
        name: name(e.member),
        memberId: e.member.memberId,
        detail: (() => {
          const days = membershipDaysLeft(e.endDate, now);
          return days <= 0 ? 'Ends today' : days === 1 ? 'Ends tomorrow' : `Ends in ${days} days`;
        })(),
      })),
      highestDues: highest.map((r) => {
        const m = dueMembers.get(r.memberId);
        return { id: r.memberId, name: m ? name(m) : 'Member', memberId: m?.memberId ?? '', detail: Number(r._sum.totalAmount ?? 0).toFixed(2) };
      }),
    };
  }

  async getById(id: string, actorUserId: string): Promise<MemberDetailDto> {
    const member = await this.mustFind(id, actorUserId);
    const outstandingByMember = await this.buildOutstandingAmounts([member.id]);
    const transfers = await new MembershipTransferService(this.tenantId).listForMember(member.id);
    return toDetail(member, await this.buildPlanUsage(member), outstandingByMember.get(member.id) ?? '0.00', transfers);
  }

  /** Transfers this member sent or received — branch-checked like every other member read. */
  async listMembershipTransfers(id: string, actorUserId: string): Promise<MembershipTransferDto[]> {
    const member = await this.mustFind(id, actorUserId);
    return new MembershipTransferService(this.tenantId).listForMember(member.id);
  }

  /**
   * Member-portal self-view ONLY (`MemberPortalService#getProfile`) — no
   * branch check. A member has an unconditional right to see their own
   * record; `assertBranchAccess` is a staff-vs-member-record check via
   * `getBranchAccess`'s `User`/`UserBranches` lookup, which doesn't apply
   * here at all (the caller's id is a `Member`, not a `User`). Never call
   * this for a staff-initiated lookup — use `getById` for that.
   */
  async getOwnProfile(id: string): Promise<MemberDetailDto> {
    const member = await this.members.findDetail(this.tenantId, id);
    if (!member) throw new NotFoundError('Member not found.');
    const outstandingByMember = await this.buildOutstandingAmounts([member.id]);
    const transfers = await new MembershipTransferService(this.tenantId).listForMember(member.id);
    return toDetail(member, await this.buildPlanUsage(member), outstandingByMember.get(member.id) ?? '0.00', transfers);
  }

  async create(input: CreateMemberInput, actor: IamActor): Promise<MemberDetailDto> {
    await this.assertMemberCapacity();
    if (input.email) await this.assertEmailAvailable(input.email);
    if (input.phone) await this.assertPhoneAvailable(input.phone);
    await this.assertBranchExists(input.branchId);
    await assertBranchAccess(this.tenantId, actor.userId, input.branchId);
    if (input.trainerId) await this.assertTrainerValid(input.trainerId);
    if (input.referredByMemberId) await this.assertReferredMemberValid(input.referredByMemberId);

    const memberCode = input.memberId
      ? await this.assertMemberCodeAvailable(input.memberId)
      : await this.members.nextMemberCode(this.tenantId);

    const qrCodeToken = generateOpaqueToken(16);
    const qrCodeImageUrl = await buildQrCode(this.tenantId, qrCodeToken);

    const member = await this.members.create({
      tenantId: this.tenantId,
      memberId: memberCode,
      firstName: input.firstName,
      lastName: input.lastName,
      email: input.email,
      phone: input.phone,
      gender: input.gender,
      dateOfBirth: input.dateOfBirth ? new Date(input.dateOfBirth) : undefined,
      bloodGroup: input.bloodGroup,
      height: input.height,
      weight: input.weight,
      occupation: input.occupation,
      addressLine: input.addressLine,
      city: input.city,
      state: input.state,
      country: input.country,
      postalCode: input.postalCode,
      emergencyContactName: input.emergencyContactName,
      emergencyContactPhone: input.emergencyContactPhone,
      emergencyContactRelation: input.emergencyContactRelation,
      medicalConditions: input.medicalConditions,
      allergies: input.allergies,
      fitnessGoals: input.fitnessGoals,
      joiningDate: input.joiningDate ? new Date(input.joiningDate) : undefined,
      branchId: input.branchId,
      trainerId: input.trainerId,
      notes: input.notes,
      qrCodeToken,
      qrCodeImageUrl,
      fatherNameOrAadhaar: input.fatherNameOrAadhaar,
      maritalStatus: input.maritalStatus,
      anniversary: input.anniversary ? new Date(input.anniversary) : undefined,
      goal: input.goal,
      registrationFee: input.registrationFee,
      bodyType: input.bodyType,
      foodPreference: input.foodPreference,
      healthHeartCondition: input.healthHeartCondition,
      healthPainDuringActivity: input.healthPainDuringActivity,
      healthDizzinessOrBalance: input.healthDizzinessOrBalance,
      healthDiabetesOrBp: input.healthDiabetesOrBp,
      healthAsthma: input.healthAsthma,
      healthBoneOrJointProblem: input.healthBoneOrJointProblem,
      healthOtherCondition: input.healthOtherCondition,
      awarenessSource: input.awarenessSource,
      healthScreeningOtherDetails: input.healthScreeningOtherDetails,
      referredByMemberId: input.referredByMemberId,
    });
    await this.audit(actor, 'member.created', member.id);
    await notifyNewMemberRegistration(this.tenantId, {
      memberId: member.id,
      memberName: `${member.firstName} ${member.lastName}`.trim(),
      memberCode: member.memberId,
      memberEmail: member.email,
    });
    return toDetail(member, null); // fresh member — no membership assigned yet, nothing to measure usage against
  }

  async update(id: string, input: UpdateMemberInput, actor: IamActor): Promise<MemberDetailDto> {
    const existing = await this.mustFind(id, actor.userId);
    if (input.email && input.email !== existing.email) await this.assertEmailAvailable(input.email);
    if (input.phone && input.phone !== existing.phone) await this.assertPhoneAvailable(input.phone);
    if (input.referredByMemberId) await this.assertReferredMemberValid(input.referredByMemberId, id);
    if (input.biometricId && input.biometricId !== existing.biometricId) await this.assertBiometricIdAvailable(input.biometricId);
    const memberCode =
      input.memberId && input.memberId !== existing.memberId
        ? await this.assertMemberCodeAvailable(input.memberId)
        : undefined;
    const profilePhotoUrl = isDataUrl(input.profilePhotoUrl)
      ? await uploadDataUrl(input.profilePhotoUrl, { keyPrefix: 'member-photos', visibility: 'public' })
      : input.profilePhotoUrl;

    await this.members.update(id, {
      ...(memberCode ? { memberId: memberCode } : {}),
      firstName: input.firstName,
      lastName: input.lastName,
      email: input.email,
      phone: input.phone,
      profilePhotoUrl,
      gender: input.gender,
      dateOfBirth: input.dateOfBirth === null ? null : input.dateOfBirth ? new Date(input.dateOfBirth) : undefined,
      bloodGroup: input.bloodGroup,
      height: input.height,
      weight: input.weight,
      occupation: input.occupation,
      addressLine: input.addressLine,
      city: input.city,
      state: input.state,
      country: input.country,
      postalCode: input.postalCode,
      emergencyContactName: input.emergencyContactName,
      emergencyContactPhone: input.emergencyContactPhone,
      emergencyContactRelation: input.emergencyContactRelation,
      medicalConditions: input.medicalConditions,
      allergies: input.allergies,
      fitnessGoals: input.fitnessGoals,
      notes: input.notes,
      biometricId: input.biometricId,
      fatherNameOrAadhaar: input.fatherNameOrAadhaar,
      maritalStatus: input.maritalStatus,
      anniversary: input.anniversary === null ? null : input.anniversary ? new Date(input.anniversary) : undefined,
      goal: input.goal,
      registrationFee: input.registrationFee,
      bodyType: input.bodyType,
      foodPreference: input.foodPreference,
      healthHeartCondition: input.healthHeartCondition,
      healthPainDuringActivity: input.healthPainDuringActivity,
      healthDizzinessOrBalance: input.healthDizzinessOrBalance,
      healthDiabetesOrBp: input.healthDiabetesOrBp,
      healthAsthma: input.healthAsthma,
      healthBoneOrJointProblem: input.healthBoneOrJointProblem,
      healthOtherCondition: input.healthOtherCondition,
      awarenessSource: input.awarenessSource,
      healthScreeningOtherDetails: input.healthScreeningOtherDetails,
      referredByMemberId: input.referredByMemberId,
    });
    await this.audit(actor, 'member.updated', id);
    return this.getById(id, actor.userId);
  }

  async activate(id: string, actor: IamActor): Promise<void> {
    await this.mustFind(id, actor.userId);
    await this.members.setStatus(id, 'ACTIVE');
    await this.audit(actor, 'member.activated', id);
  }

  async deactivate(id: string, actor: IamActor): Promise<void> {
    await this.mustFind(id, actor.userId);
    await this.members.setStatus(id, 'INACTIVE');
    await this.audit(actor, 'member.deactivated', id);
  }

  async freeze(id: string, input: FreezeMembershipInput, actor: IamActor): Promise<void> {
    const member = await this.mustFind(id, actor.userId);
    if (member.status === 'FROZEN') throw new ConflictError(ErrorCode.CONFLICT, 'This member is already frozen.');
    const activeMembership = member.memberships.find((m) => m.status === 'ACTIVE');
    if (activeMembership) {
      const plan = activeMembership.plan;
      if (!plan.freezeAllowed) {
        throw new AppError(ErrorCode.VALIDATION_ERROR, `Plan "${plan.name}" does not allow freezing.`, 422);
      }
      if (plan.freezeDaysLimit !== null) {
        const usedDays = await this.memberships.sumFreezeDays(this.tenantId, activeMembership.id);
        if (usedDays >= plan.freezeDaysLimit) {
          throw new AppError(
            ErrorCode.VALIDATION_ERROR,
            `This membership has already used its full freeze allowance (${plan.freezeDaysLimit} day(s)) for this period.`,
            422,
          );
        }
      }
    }
    await this.memberships.createFreeze({
      tenantId: this.tenantId,
      memberId: id,
      membershipId: activeMembership?.id,
      reason: input.reason,
    });
    await this.members.setStatus(id, 'FROZEN');
    await this.audit(actor, 'member.frozen', id);
  }

  async unfreeze(id: string, actor: IamActor): Promise<void> {
    const member = await this.mustFind(id, actor.userId);
    if (member.status !== 'FROZEN') throw new ConflictError(ErrorCode.CONFLICT, 'This member is not frozen.');
    const freeze = await this.memberships.findActiveFreeze(this.tenantId, id);
    if (freeze) await this.memberships.unfreeze(freeze.id);
    await this.members.setStatus(id, 'ACTIVE');
    await this.audit(actor, 'member.unfrozen', id);
  }

  async softDelete(id: string, actor: IamActor): Promise<void> {
    await this.mustFind(id, actor.userId);
    const cancelledInvoices = await this.members.softDelete(this.tenantId, id);
    await this.audit(actor, 'member.deleted', id, cancelledInvoices > 0 ? { cancelledInvoices } : undefined);
  }

  async restore(id: string, actor: IamActor): Promise<void> {
    const member = await this.mustFind(id, actor.userId, { includeDeleted: true });
    // An erased member's personal data is gone for good — bringing the row back would also reopen their plan dues.
    if (member.deletedAt && member.notes === GDPR_ERASED_NOTE) {
      throw new ConflictError(ErrorCode.CONFLICT, "This member's personal data was erased, so they can't be restored. Add them as a new member instead.");
    }
    if (member.deletedAt) {
      await this.members.restore(id);
      // Deleting cancelled the open invoices. Plan dues come back on their own (a fresh balance invoice); manual bills stay
      // cancelled — they may have been settled outside the app while the member was gone, so staff re-issue them if needed.
      await new MemberBalanceService(this.tenantId).reconcileForMember(id);
    } else {
      await this.members.setStatus(id, 'ACTIVE');
    }
    await this.audit(actor, 'member.restored', id);
  }

  async assignMembership(id: string, input: AssignMembershipInput, actor: IamActor): Promise<MemberDetailDto> {
    const member = await this.mustFind(id, actor.userId);
    const existingActive = member.memberships.find((m) => m.status === 'ACTIVE' || m.status === 'PENDING');
    if (existingActive) {
      throw new ConflictError(
        ErrorCode.CONFLICT,
        existingActive.status === 'PENDING'
          ? 'This member already has a membership starting soon — cancel it first if you want to assign a different plan.'
          : 'This member already has an active membership — use Renew or Upgrade instead.',
      );
    }
    const plan = await this.mustFindPlan(input.planId);

    // India-common flow: a member signs up and pays today but tells the
    // owner to start on a specific future date (e.g. after their old gym's
    // plan runs out). A future startDate is stored as PENDING rather than
    // ACTIVE — canCheckIn (below) and every other "current membership"
    // lookup already gate on ACTIVE, so a PENDING membership grants no
    // check-in access until `pendingMembershipActivation` (scheduler) flips
    // it once startDate arrives.
    // Date-only maths on India's calendar day: "today" is the IST date (the UTC
    // one lags until 05:30 IST), and a chosen start date (`YYYY-MM-DD`, parsed
    // as UTC midnight) is PENDING only if it is after that day.
    const today = businessDay();
    const startDate = input.startDate ? new Date(input.startDate) : today;
    const endDate = addDayDuration(startDate, plan.durationValue, plan.durationType);
    const status = startDate > today ? 'PENDING' : 'ACTIVE';
    // One-off charges billed with this membership: the plan's joining fee, plus the member's own
    // registration fee on their very first membership (renewals/upgrades never re-charge them).
    const feesAtAssignment = membershipFeesAtAssignment(plan, { registrationFee: member.registrationFee, previousMemberships: member.memberships.length });
    const discountAtAssignment = input.discount ?? 0;
    if (discountAtAssignment > 0 && discountAtAssignment > membershipExpectedTotal({ priceAtAssignment: plan.price, feesAtAssignment, plan }) + 0.005) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, 'The discount cannot be more than the total for this plan.', 422);
    }
    await this.memberships.create({
      tenantId: this.tenantId,
      memberId: id,
      planId: plan.id,
      startDate,
      endDate,
      durationDays: daysBetween(startDate, endDate),
      priceAtAssignment: plan.price,
      feesAtAssignment,
      discountAtAssignment,
      targetWeight: input.targetWeight,
      status,
      autoRenew: input.autoRenew ?? false,
    });
    await this.audit(actor, 'member.membership_assigned', id);
    await new MemberBalanceService(this.tenantId).reconcileForMember(id);
    await notifyMembershipAssigned(this.tenantId, {
      memberId: member.id,
      memberName: `${member.firstName} ${member.lastName}`.trim(),
      planName: plan.name,
      endDate: endDate.toISOString().slice(0, 10),
      startDate: status === 'PENDING' ? startDate.toISOString().slice(0, 10) : undefined,
    });
    return this.getById(id, actor.userId);
  }

  async renewMembership(id: string, input: RenewMembershipInput, actor: IamActor): Promise<MemberDetailDto> {
    const member = await this.mustFind(id, actor.userId);
    const current = member.memberships.find((m) => m.status === 'ACTIVE');
    if (!current) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, 'This member has no active membership to renew — assign one first.', 422);
    }
    assertRenewalEligible(current);
    const plan = input.planId ? await this.mustFindPlan(input.planId) : await this.mustFindPlan(current.planId);

    const renewed = await performRenewal(this.memberships, this.tenantId, id, current.id, plan, input.autoRenew ?? current.autoRenew);
    await this.audit(actor, 'member.membership_renewed', id);
    await new MemberBalanceService(this.tenantId).reconcileForMember(id);
    await notifyMembershipRenewed(this.tenantId, {
      memberId: member.id,
      memberName: `${member.firstName} ${member.lastName}`.trim(),
      planName: plan.name,
      endDate: renewed.endDate.toISOString().slice(0, 10),
      memberEmail: member.email,
    });
    return this.getById(id, actor.userId);
  }

  async upgradeMembership(id: string, input: UpgradeMembershipInput, actor: IamActor): Promise<MemberDetailDto> {
    return this.changePlan(id, input.planId, actor, 'member.membership_upgraded');
  }

  async downgradeMembership(id: string, input: DowngradeMembershipInput, actor: IamActor): Promise<MemberDetailDto> {
    return this.changePlan(id, input.planId, actor, 'member.membership_downgraded');
  }

  private async changePlan(id: string, planId: string, actor: IamActor, auditAction: string): Promise<MemberDetailDto> {
    const member = await this.mustFind(id, actor.userId);
    const current = member.memberships.find((m) => m.status === 'ACTIVE');
    if (!current) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, 'This member has no active membership to change — assign one first.', 422);
    }
    const plan = await this.mustFindPlan(planId);
    const today = businessDay();
    const carried = await this.planChangeCredit(current, plan, today);

    await this.memberships.supersede(current.id);
    const endDate = addDayDuration(today, plan.durationValue, plan.durationType);
    await this.memberships.create({
      tenantId: this.tenantId,
      memberId: id,
      planId: plan.id,
      startDate: today,
      endDate,
      durationDays: daysBetween(today, endDate),
      priceAtAssignment: plan.price,
      // What was paid on the old plan beyond the days used carries over as a
      // one-off amount off this membership (rule: plan-change-credit.util.ts),
      // so the balance invoice and the "still due" check both see it.
      discountAtAssignment: carried.credit,
      status: 'ACTIVE',
      autoRenew: current.autoRenew,
    });
    await this.audit(actor, auditAction, id, { fromPlanId: current.planId, toPlanId: plan.id, ...carried });
    await new MemberBalanceService(this.tenantId).reconcileForMember(id);
    return this.getById(id, actor.userId);
  }

  async extendMembership(id: string, input: ExtendMembershipInput, actor: IamActor): Promise<MemberDetailDto> {
    const member = await this.mustFind(id, actor.userId);
    const current = member.memberships.find((m) => m.status === 'ACTIVE');
    if (!current) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, 'This member has no active membership to extend — assign one first.', 422);
    }
    const newEndDate = addDayDuration(current.endDate, input.days, 'DAYS');
    await this.memberships.update(current.id, {
      endDate: newEndDate,
      durationDays: current.durationDays + input.days,
    });
    await this.audit(actor, 'member.membership_extended', id);
    return this.getById(id, actor.userId);
  }

  async cancelMembership(id: string, input: CancelMembershipInput, actor: IamActor): Promise<MemberDetailDto> {
    const member = await this.mustFind(id, actor.userId);
    const current = member.memberships.find((m) => m.status === 'ACTIVE');
    if (!current) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, 'This member has no active membership to cancel.', 422);
    }
    await this.memberships.cancel(current.id);
    await this.audit(actor, 'member.membership_cancelled', id);
    await new MemberBalanceService(this.tenantId).reconcileForMember(id);
    return this.getById(id, actor.userId);
  }

  /** "Resume" is the Membership Plans module's name for what Prompt 14 called "unfreeze" — same underlying action. */
  async resumeMembership(id: string, actor: IamActor): Promise<void> {
    return this.unfreeze(id, actor);
  }

  async transferBranch(id: string, input: TransferBranchInput, actor: IamActor): Promise<MemberDetailDto> {
    await this.mustFind(id, actor.userId);
    await this.assertBranchExists(input.branchId);
    // The actor must also have access to the DESTINATION branch, not just
    // the member's current one — otherwise a branch transfer becomes a way
    // to move a member somewhere the actor themselves can't reach.
    await assertBranchAccess(this.tenantId, actor.userId, input.branchId);
    await this.members.update(id, { branchId: input.branchId });
    await this.audit(actor, 'member.branch_transferred', id);
    return this.getById(id, actor.userId);
  }

  async assignTrainer(id: string, input: AssignTrainerInput, actor: IamActor): Promise<MemberDetailDto> {
    await this.mustFind(id, actor.userId);
    if (input.trainerId) await this.assertTrainerValid(input.trainerId);
    await this.members.update(id, { trainerId: input.trainerId });
    await this.audit(actor, 'member.trainer_assigned', id);
    return this.getById(id, actor.userId);
  }

  /** Staff-initiated — "Enable portal access" on the member detail page. The member sets their own password via the emailed activation link (member-auth module). */
  async sendPortalInvite(id: string, actor: IamActor): Promise<void> {
    const member = await this.mustFind(id, actor.userId);
    if (!member.email) throw new AppError(ErrorCode.VALIDATION_ERROR, 'This member has no email on file — add one before enabling portal access.', 422);
    await new MemberAuthService(this.tenantId).createOrResendInvite(id, `${member.firstName} ${member.lastName}`.trim(), member.email);
    await this.audit(actor, 'member.portal_invite_sent', id);
  }

  /**
   * Staff-initiated — "Send reset password link" on the member detail page,
   * for a member who has ALREADY activated portal access (distinct from
   * `sendPortalInvite`, which is for enabling access the first time / while
   * still PENDING_ACTIVATION). Unlike the member-auth module's own
   * self-service `forgotPassword` (deliberately silent/enumeration-safe,
   * keyed by the public `memberId` code), this is an authenticated staff
   * action against an internal id already fetched via `mustFind`, so it can
   * fail loudly with a specific reason instead of no-op'ing.
   */
  async sendPortalPasswordReset(id: string, actor: IamActor): Promise<void> {
    const member = await this.mustFind(id, actor.userId);
    if (!member.email) throw new AppError(ErrorCode.VALIDATION_ERROR, 'This member has no email on file — add one before sending a reset link.', 422);
    await new MemberAuthService(this.tenantId).adminResetPassword(id, `${member.firstName} ${member.lastName}`.trim(), member.email);
    await this.audit(actor, 'member.portal_password_reset_requested', id);
  }

  async regenerateQrCode(id: string, actor: IamActor): Promise<{ qrCodeToken: string; qrCodeImageUrl: string }> {
    await this.mustFind(id, actor.userId);
    const qrCodeToken = generateOpaqueToken(16);
    const qrCodeImageUrl = await buildQrCode(this.tenantId, qrCodeToken);
    await this.members.update(id, { qrCodeToken, qrCodeImageUrl });
    await this.audit(actor, 'member.qr_code_regenerated', id);
    return { qrCodeToken, qrCodeImageUrl };
  }

  /** Backs `MembershipPlan.guestPasses` — rejects once the member's current membership period has used its full allowance. */
  async logGuestVisit(id: string, input: LogGuestVisitInput, actor: IamActor): Promise<GuestVisitDto> {
    const member = await this.mustFind(id, actor.userId);
    const activeMembership = member.memberships.find((m) => m.status === 'ACTIVE');
    if (!activeMembership) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, 'This member has no active membership to log a guest visit against.', 422);
    }
    const quota = activeMembership.plan.guestPasses;
    if (quota > 0) {
      const used = await this.guestVisits.countForMembership(this.tenantId, activeMembership.id);
      if (used >= quota) {
        throw new AppError(
          ErrorCode.VALIDATION_ERROR,
          `This member has used all ${quota} guest pass(es) included in their plan for this period.`,
          422,
        );
      }
    }
    const visit = await this.guestVisits.create({
      tenantId: this.tenantId,
      memberId: id,
      membershipId: activeMembership.id,
      guestName: input.guestName,
    });
    await this.audit(actor, 'member.guest_visit_logged', id);
    return { id: visit.id, guestName: visit.guestName, visitedAt: visit.visitedAt.toISOString() };
  }

  async listGuestVisits(id: string, actorUserId: string): Promise<GuestVisitDto[]> {
    await this.mustFind(id, actorUserId);
    const rows = await this.guestVisits.listByMember(this.tenantId, id);
    return rows.map((v) => ({ id: v.id, guestName: v.guestName, visitedAt: v.visitedAt.toISOString() }));
  }

  /** Backs `MembershipPlan.ptSessionsIncluded` — same quota pattern as `logGuestVisit` above. */
  async logPtSession(id: string, input: LogPtSessionInput, actor: IamActor): Promise<PtSessionLogDto> {
    const member = await this.mustFind(id, actor.userId);
    const activeMembership = member.memberships.find((m) => m.status === 'ACTIVE');
    if (!activeMembership) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, 'This member has no active membership to log a PT session against.', 422);
    }
    const quota = activeMembership.plan.ptSessionsIncluded;
    if (quota > 0) {
      const used = await this.ptSessionLogs.countForMembership(this.tenantId, activeMembership.id);
      if (used >= quota) {
        throw new AppError(
          ErrorCode.VALIDATION_ERROR,
          `This member has used all ${quota} PT session(s) included in their plan for this period.`,
          422,
        );
      }
    }
    if (input.trainerId) await this.assertTrainerValid(input.trainerId);
    const log = await this.ptSessionLogs.create({
      tenantId: this.tenantId,
      memberId: id,
      membershipId: activeMembership.id,
      trainerId: input.trainerId,
      notes: input.notes,
    });
    await this.audit(actor, 'member.pt_session_logged', id);
    return {
      id: log.id,
      trainer: log.trainer ? { id: log.trainer.id, name: log.trainer.name } : null,
      sessionDate: log.sessionDate.toISOString(),
      notes: log.notes,
    };
  }

  async listPtSessions(id: string, actorUserId: string): Promise<PtSessionLogDto[]> {
    await this.mustFind(id, actorUserId);
    const rows = await this.ptSessionLogs.listByMember(this.tenantId, id);
    return rows.map((log) => ({
      id: log.id,
      trainer: log.trainer ? { id: log.trainer.id, name: log.trainer.name } : null,
      sessionDate: log.sessionDate.toISOString(),
      notes: log.notes,
    }));
  }

  async listDocuments(id: string, actorUserId: string): Promise<MemberDocumentDto[]> {
    await this.mustFind(id, actorUserId);
    const rows = await this.documents.list(this.tenantId, id);
    return Promise.all(
      rows.map(async (d) => ({
        id: d.id,
        type: d.type,
        fileName: d.fileName,
        fileDataUrl: await presignGetUrl(d.fileDataUrl),
        uploadedAt: d.uploadedAt.toISOString(),
      })),
    );
  }

  async uploadDocument(id: string, input: UploadDocumentInput, actor: IamActor): Promise<MemberDocumentDto> {
    await this.mustFind(id, actor.userId);
    // Documents (medical records, ID proof) are genuinely sensitive — stored
    // under the bucket's private/ prefix; `fileDataUrl` in the DB is a bare
    // object key from here on, never a directly-usable URL (see storage.service.ts).
    const fileDataUrl = await uploadDataUrl(input.fileDataUrl, { keyPrefix: 'member-documents', visibility: 'private', accept: ['image', 'pdf'] });
    const doc = await this.documents.create({
      tenantId: this.tenantId,
      memberId: id,
      type: input.type,
      fileName: input.fileName,
      fileDataUrl,
    });
    await this.audit(actor, 'member.document_uploaded', id);
    return {
      id: doc.id,
      type: doc.type,
      fileName: doc.fileName,
      fileDataUrl: await presignGetUrl(doc.fileDataUrl),
      uploadedAt: doc.uploadedAt.toISOString(),
    };
  }

  async deleteDocument(id: string, documentId: string, actor: IamActor): Promise<void> {
    await this.mustFind(id, actor.userId);
    const doc = await this.documents.findById(this.tenantId, documentId);
    if (!doc || doc.memberId !== id) throw new NotFoundError('Document not found.');
    await this.documents.delete(documentId);
    await this.audit(actor, 'member.document_deleted', id);
  }

  /** CSV export — Excel opens CSV natively. */
  async exportCsv(actorUserId: string): Promise<string> {
    const restrictToBranchIds = await this.resolveBranchRestriction(actorUserId);
    const rows = await this.members.listForExport(this.tenantId, restrictToBranchIds);
    const header =
      'Member ID,First Name,Last Name,Email,Phone,Status,Branch,Trainer,Current Plan,Membership Status,Membership End Date,Joining Date';
    const escape = (value: string) => (/[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
    const lines = rows.map((m) => {
      const dto = toListItem(m);
      return [
        dto.memberId,
        escape(dto.firstName),
        escape(dto.lastName),
        dto.email ?? '',
        dto.phone ?? '',
        dto.status,
        escape(dto.branch.name),
        dto.trainer ? escape(dto.trainer.name) : '',
        dto.currentMembership ? escape(dto.currentMembership.planName) : '',
        dto.currentMembership?.status ?? '',
        dto.currentMembership?.endDate.slice(0, 10) ?? '',
        dto.joiningDate.slice(0, 10),
      ].join(',');
    });
    return [header, ...lines].join('\n');
  }

  /**
   * Bulk import — one bad row never rolls back the others, so each row's
   * `create()`/`assignMembership()` stays sequential (memberId auto-generation
   * and the subscription member-cap check both read-then-write and would
   * race under real concurrency). The N+1 this used to have was the
   * branch-name/trainer-email/plan-name LOOKUPS, not the writes — a CSV
   * with 500 rows referencing the same 3 branches previously ran 500
   * near-identical `findFirst` queries. Pre-fetch each reference set once
   * (Prompt 37 perf pass) instead.
   */
  async bulkImport(rows: MemberBulkImportRow[], actor: IamActor): Promise<MemberBulkImportResult> {
    const defaultBranch =
      (await this.db.branch.findFirst({ where: { tenantId: this.tenantId, isDefault: true } })) ??
      (await this.db.branch.findFirst({ where: { tenantId: this.tenantId, isActive: true } }));

    const [branches, trainers, plans] = await Promise.all([
      this.db.branch.findMany({ where: { tenantId: this.tenantId }, select: { id: true, name: true } }),
      this.db.user.findMany({ where: { tenantId: this.tenantId, deletedAt: null }, select: { id: true, email: true } }),
      this.db.membershipPlan.findMany({ where: { tenantId: this.tenantId, deletedAt: null }, select: { id: true, name: true } }),
    ]);
    const branchByName = new Map(branches.map((b) => [b.name.toLowerCase(), b.id]));
    const trainerByEmail = new Map(trainers.filter((u) => u.email).map((u) => [u.email!.toLowerCase(), u.id]));
    const planByName = new Map(plans.map((p) => [p.name.toLowerCase(), p.id]));

    const result: MemberBulkImportResult = { created: 0, failed: [] };
    for (const [index, row] of rows.entries()) {
      const name = `${row.firstName} ${row.lastName}`.trim();
      try {
        let branchId = defaultBranch?.id;
        if (row.branchName) {
          const matched = branchByName.get(row.branchName.toLowerCase());
          if (matched) branchId = matched;
        }
        if (!branchId) throw new Error('No branch available to assign — create a branch first.');

        const trainerId = row.trainerEmail ? trainerByEmail.get(row.trainerEmail.toLowerCase()) : undefined;

        const member = await this.create(
          {
            firstName: row.firstName,
            lastName: row.lastName,
            email: row.email || undefined,
            phone: row.phone || undefined,
            memberId: row.memberId || undefined,
            branchId,
            trainerId,
          },
          actor,
        );

        const planId = row.planName ? planByName.get(row.planName.toLowerCase()) : undefined;
        if (planId) await this.assignMembership(member.id, { planId }, actor);
        result.created += 1;
      } catch (error) {
        result.failed.push({ row: index + 1, name, reason: error instanceof Error ? error.message : 'Unknown error' });
      }
    }
    return result;
  }

  async bulkActivate(memberIds: string[], actor: IamActor): Promise<BulkMemberActionResult> {
    return this.bulkAction(memberIds, actor, (id, a) => this.activate(id, a));
  }

  async bulkDeactivate(memberIds: string[], actor: IamActor): Promise<BulkMemberActionResult> {
    return this.bulkAction(memberIds, actor, (id, a) => this.deactivate(id, a));
  }

  async bulkDelete(memberIds: string[], actor: IamActor): Promise<BulkMemberActionResult> {
    return this.bulkAction(memberIds, actor, (id, a) => this.softDelete(id, a));
  }

  // ── internals ───────────────────────────────────────────────────────────

  /**
   * Each row targets a different member and shares no mutable aggregate
   * (unlike `bulkImport`'s capacity check/memberId generation), so — unlike
   * that one — these are safe to run concurrently. Chunked rather than one
   * big `Promise.all` to cap how many connections a large selection can
   * pull from the pool at once (Prompt 37 perf pass; was a fully
   * sequential `for` loop).
   */
  private async bulkAction(
    memberIds: string[],
    actor: IamActor,
    action: (id: string, actor: IamActor) => Promise<void>,
  ): Promise<BulkMemberActionResult> {
    const result: BulkMemberActionResult = { succeeded: [], failed: [] };
    const CONCURRENCY = 10;
    for (let i = 0; i < memberIds.length; i += CONCURRENCY) {
      const batch = memberIds.slice(i, i + CONCURRENCY);
      await Promise.all(
        batch.map(async (memberId) => {
          try {
            await action(memberId, actor);
            result.succeeded.push(memberId);
          } catch (error) {
            result.failed.push({ memberId, reason: error instanceof Error ? error.message : 'Unknown error' });
          }
        }),
      );
    }
    return result;
  }

  private async mustFind(id: string, actorUserId: string, opts?: { includeDeleted?: boolean }): Promise<MemberRow> {
    const member = await this.members.findDetail(this.tenantId, id, opts);
    if (!member) throw new NotFoundError('Member not found.');
    await assertBranchAccess(this.tenantId, actorUserId, member.branchId);
    return member;
  }

  /** `undefined` = unrestricted (allBranches staff) — matches `MemberRepository#list`/`listForExport`'s "omit to skip the filter" convention. */
  private async resolveBranchRestriction(actorUserId: string): Promise<string[] | undefined> {
    const access = await getBranchAccess(this.tenantId, actorUserId);
    return access.allBranches ? undefined : access.branchIds;
  }

  /**
   * One grouped query for a whole page of members (not N+1 per member) —
   * sums each member's still-owed `MemberInvoice` rows (`UNPAID`/
   * `PARTIALLY_PAID`/`OVERDUE`). `MemberInvoice` lives in the finance
   * module's schema, but per this codebase's established precedent
   * (`ReportsService#getKpis` queries `memberInvoice`/`income` directly the
   * same way), a service reaches across modules via the shared
   * tenant-scoped `this.db` rather than importing finance's own repository.
   */
  private async buildOutstandingAmounts(memberIds: string[]): Promise<Map<string, string>> {
    if (memberIds.length === 0) return new Map();
    const rows = await this.db.memberInvoice.groupBy({
      by: ['memberId'],
      where: { tenantId: this.tenantId, memberId: { in: memberIds }, status: { in: ['UNPAID', 'PARTIALLY_PAID', 'OVERDUE'] } },
      _sum: { totalAmount: true },
    });
    return new Map(rows.map((r) => [r.memberId, (r._sum.totalAmount ?? 0).toString()]));
  }

  /** Last check-in + this-month visit count per member for one page of the list — two grouped queries, not N+1. */
  private async buildActivity(memberIds: string[]): Promise<Map<string, { lastCheckInAt: string | null; visitsThisMonth: number }>> {
    if (memberIds.length === 0) return new Map();
    const now = new Date();
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const base = { tenantId: this.tenantId, deletedAt: null, memberId: { in: memberIds } };
    const [last, month] = await Promise.all([
      this.db.attendance.groupBy({ by: ['memberId'], where: base, _max: { checkInTime: true } }),
      this.db.attendance.groupBy({ by: ['memberId'], where: { ...base, checkInTime: { gte: monthStart } }, _count: { _all: true } }),
    ]);
    const visits = new Map(month.map((r) => [r.memberId, r._count._all]));
    return new Map(last.map((r) => [r.memberId, { lastCheckInAt: r._max.checkInTime?.toISOString() ?? null, visitsThisMonth: visits.get(r.memberId) ?? 0 }]));
  }

  /**
   * `null` when there's no active membership — nothing to measure usage
   * against. `0`/`null` quotas are read as "not configured on this plan,"
   * same convention as every enforcement check above (see `PlanUsageDto`'s
   * doc comment) — the frontend decides whether to show/hide each row.
   */
  private async buildPlanUsage(member: MemberRow): Promise<PlanUsageDto | null> {
    const activeMembership = member.memberships.find((m) => m.status === 'ACTIVE');
    if (!activeMembership) return null;
    const plan = activeMembership.plan;
    const [guestPassesUsed, ptSessionsUsed, freezeDaysUsed] = await Promise.all([
      this.guestVisits.countForMembership(this.tenantId, activeMembership.id),
      this.ptSessionLogs.countForMembership(this.tenantId, activeMembership.id),
      plan.freezeDaysLimit !== null ? this.memberships.sumFreezeDays(this.tenantId, activeMembership.id) : Promise.resolve(0),
    ]);
    // Inlined rather than importing classes' ClassBookingRepository —
    // module boundaries stay one-way (classes may reach into members, not
    // the other way round); this mirrors ClassBookingService#book's own
    // identical query (see BACKEND-GUIDE.md).
    const groupClassesUsed =
      plan.groupClassesIncluded > 0
        ? await this.db.classBooking.count({
            where: {
              tenantId: this.tenantId,
              memberId: member.id,
              status: { not: 'CANCELLED' },
              classSession: { sessionDate: { gte: activeMembership.startDate, lte: activeMembership.endDate } },
            },
          })
        : 0;
    return {
      guestPassesUsed,
      guestPassesIncluded: plan.guestPasses,
      ptSessionsUsed,
      ptSessionsIncluded: plan.ptSessionsIncluded,
      groupClassesUsed,
      groupClassesIncluded: plan.groupClassesIncluded,
      freezeDaysUsed,
      freezeDaysLimit: plan.freezeDaysLimit,
    };
  }

  private async mustFindPlan(planId: string) {
    const plan = await this.membershipPlans.findById(this.tenantId, planId);
    if (!plan) throw new NotFoundError('Membership plan not found.');
    if (!plan.isActive) throw new AppError(ErrorCode.VALIDATION_ERROR, `Plan "${plan.name}" is inactive.`, 422);
    if (plan.deletedAt) throw new NotFoundError('Membership plan not found.');
    return plan;
  }

  private async assertEmailAvailable(email: string): Promise<void> {
    const existing = await this.members.findByEmail(this.tenantId, email.toLowerCase());
    if (existing) throw new ConflictError(ErrorCode.CONFLICT, 'A member with this email already exists.');
  }

  private async assertPhoneAvailable(phone: string): Promise<void> {
    const existing = await this.members.findByPhone(this.tenantId, phone);
    if (existing) throw new ConflictError(ErrorCode.CONFLICT, 'A member with this phone number already exists.');
  }

  private async assertMemberCodeAvailable(memberId: string): Promise<string> {
    const existing = await this.members.findByMemberId(this.tenantId, memberId);
    if (existing) throw new ConflictError(ErrorCode.CONFLICT, 'This Member ID is already in use.');
    return memberId;
  }

  private async assertBiometricIdAvailable(biometricId: string): Promise<void> {
    const existing = await this.members.findByBiometricId(this.tenantId, biometricId);
    if (existing) throw new ConflictError(ErrorCode.CONFLICT, 'This Biometric ID is already enrolled to another member.');
  }

  private async assertBranchExists(branchId: string): Promise<void> {
    const found = await this.db.branch.count({ where: { id: branchId, tenantId: this.tenantId, isActive: true } });
    if (found === 0) throw new NotFoundError('Selected branch does not exist or is inactive.');
  }

  private async assertTrainerValid(trainerId: string): Promise<void> {
    const trainer = await this.db.user.findFirst({
      where: { id: trainerId, tenantId: this.tenantId, deletedAt: null, userRoles: { some: { role: { name: 'TRAINER' } } } },
    });
    if (!trainer) throw new NotFoundError('Selected trainer does not exist or is not a Trainer.');
  }

  /** `selfId` excludes the member being created/updated — a member can't refer themselves. */
  private async assertReferredMemberValid(referredByMemberId: string, selfId?: string): Promise<void> {
    if (referredByMemberId === selfId) {
      throw new AppError(ErrorCode.VALIDATION_ERROR, 'A member cannot be their own referrer.', 422);
    }
    const found = await this.db.member.count({ where: { id: referredByMemberId, tenantId: this.tenantId, deletedAt: null } });
    if (found === 0) throw new NotFoundError('Selected referring member does not exist.');
  }

  /** No live enforcement existed anywhere before Staff Management (Prompt 13) added the pattern — mirrored here for members. */
  private async assertMemberCapacity(): Promise<void> {
    const limit = await this.db.tenantLimit.findUnique({ where: { tenantId: this.tenantId } });
    if (!limit) return;
    const total = await this.members.countTotal(this.tenantId);
    if (total >= limit.maxMembers) {
      throw new ConflictError(
        ErrorCode.CONFLICT,
        `Your plan allows up to ${limit.maxMembers} member(s). Upgrade your plan to add more.`,
      );
    }
  }

  /** Old membership's paid-vs-used figures for `changePlan` — rule in plan-change-credit.util.ts. */
  private async planChangeCredit(
    current: MemberRow['memberships'][number],
    newPlan: { price: Prisma.Decimal; discountPercentage: Prisma.Decimal; taxPercentage: Prisma.Decimal },
    today: Date,
  ): Promise<{ paidNet: number; held: number; usedValue: number; credit: number }> {
    const [oldPlan, payments] = await Promise.all([
      this.db.membershipPlan.findFirst({ where: { tenantId: this.tenantId, id: current.planId }, select: { discountPercentage: true, taxPercentage: true } }),
      this.db.memberPayment.findMany({
        where: { tenantId: this.tenantId, membershipId: current.id, status: { in: ['SUCCESS', 'PARTIALLY_REFUNDED', 'REFUNDED'] } },
        select: { finalAmount: true, refunds: { select: { amount: true } } },
      }),
    ]);
    const paidNet = Math.round(payments.reduce((sum, p) => sum + Number(p.finalAmount) - p.refunds.reduce((r, x) => r + Number(x.amount), 0), 0) * 100) / 100;
    const dayMs = 86_400_000;
    const result = computePlanChangeCredit({
      oldPlanFinalPrice: computeFinalMembershipPrice({ price: current.priceAtAssignment, discountPercentage: oldPlan?.discountPercentage ?? 0, taxPercentage: oldPlan?.taxPercentage ?? 0 }).finalPrice,
      oldFees: Number(current.feesAtAssignment),
      oldDiscount: Number(current.discountAtAssignment),
      paidNet,
      usedDays: Math.round((today.getTime() - current.startDate.getTime()) / dayMs),
      totalDays: Math.round((current.endDate.getTime() - current.startDate.getTime()) / dayMs),
      newFinalPrice: computeFinalMembershipPrice(newPlan).finalPrice,
    });
    return { paidNet, ...result };
  }

  private async audit(actor: IamActor, action: string, entityId: string, after?: Record<string, unknown>): Promise<void> {
    await this.auditLog.record({
      tenantId: this.tenantId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      action,
      entityType: 'member',
      entityId,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
      ...(after ? { after } : {}),
    });
  }
}

function daysBetween(start: Date, end: Date): number {
  return Math.max(1, Math.round((end.getTime() - start.getTime()) / 86_400_000));
}
