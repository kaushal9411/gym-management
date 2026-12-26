import { getTenantScopedClient, type TenantScopedPrisma } from '../../../infrastructure/database/tenant-scoped-client';
import { expenseTotal, revenueTotals } from '../../finance/utils/revenue-ledger';
import { STAFF_ROLE_NAMES } from '../../staff/dto/staff.dto';
import type { DashboardSummaryDto, KpiMetricsDto, RecentActivityDto } from '../dto/reports.dto';
import { resolveBranchScope } from '../utils/branch-scope.util';
import { addDaysStr, todayStr } from '../utils/date-range.util';

/**
 * Dashboard figures that come from ONE gated module each. `enabledModules` (the tenant's resolved `featureFlags`) decides
 * which are computed; a disabled one is skipped (no query) and reported as zero / dropped, and its key is listed in
 * `disabledModules`. Zero (not null) because web types and the Dart models hard-cast these fields.
 */
const KPI_MODULES = ['attendance', 'income', 'expenses', 'payments'] as const;

export function disabledKpiModules(enabledModules?: readonly string[]): string[] {
  return KPI_MODULES.filter((k) => enabledModules && !enabledModules.includes(k));
}

export class DashboardService {
  private readonly db: TenantScopedPrisma;

  constructor(private readonly tenantId: string) {
    this.db = getTenantScopedClient(tenantId);
  }

  async getKpis(userId: string, requestedBranchId?: string, enabledModules?: readonly string[]): Promise<KpiMetricsDto> {
    const branchId = await resolveBranchScope(this.tenantId, userId, requestedBranchId);
    const on = (key: string): boolean => !enabledModules || enabledModules.includes(key);
    const NO_SUM: { _sum: { amount: number | null } } = { _sum: { amount: null } };

    const todayIso = todayStr();
    const today = new Date(`${todayIso}T00:00:00.000Z`);
    const monthStartIso = `${todayIso.slice(0, 7)}-01`;
    const monthStart = new Date(`${monthStartIso}T00:00:00.000Z`);
    const expiringWindowEnd = new Date(`${addDaysStr(todayIso, 30)}T23:59:59.999Z`);

    const [
      totalMembers,
      activeMembers,
      inactiveMembers,
      newMembersThisMonth,
      expiringMemberships,
      todaysAttendance,
      monthlyRevenue,
      monthlyExpenses,
      outstandingInvoices,
      totalStaff,
      activeTrainers,
      activeBranches,
    ] = await Promise.all([
      this.db.member.count({ where: { tenantId: this.tenantId, deletedAt: null, branchId } }),
      this.db.member.count({ where: { tenantId: this.tenantId, deletedAt: null, branchId, status: 'ACTIVE' } }),
      this.db.member.count({ where: { tenantId: this.tenantId, deletedAt: null, branchId, status: 'INACTIVE' } }),
      this.db.member.count({ where: { tenantId: this.tenantId, deletedAt: null, branchId, createdAt: { gte: monthStart } } }),
      this.db.membership.count({
        where: { tenantId: this.tenantId, status: 'ACTIVE', endDate: { gte: today, lte: expiringWindowEnd }, member: { branchId } },
      }),
      on('attendance') ? this.db.attendance.count({ where: { tenantId: this.tenantId, deletedAt: null, branchId, attendanceDate: today } }) : Promise.resolve(0),
      // Net of refunds, gym-wide rows included — the shared revenue definition (finance/utils/revenue-ledger.ts).
      on('income') ? revenueTotals(this.db, this.tenantId, monthStartIso, todayIso, branchId).then((t) => ({ _sum: { amount: t.net } })) : Promise.resolve(NO_SUM),
      on('expenses') ? expenseTotal(this.db, this.tenantId, monthStartIso, todayIso, branchId).then((n) => ({ _sum: { amount: n } })) : Promise.resolve(NO_SUM),
      on('payments')
        ? this.db.memberInvoice.aggregate({
            where: { tenantId: this.tenantId, branchId, status: { in: ['UNPAID', 'PARTIALLY_PAID', 'OVERDUE'] } },
            _sum: { totalAmount: true },
          })
        : Promise.resolve({ _sum: { totalAmount: null } }),
      this.db.user.count({ where: { tenantId: this.tenantId, deletedAt: null, userRoles: { some: { role: { name: { in: [...STAFF_ROLE_NAMES] } } } } } }),
      this.db.user.count({
        where: { tenantId: this.tenantId, deletedAt: null, status: 'ACTIVE', userRoles: { some: { role: { name: 'TRAINER' } } } },
      }),
      this.db.branch.count({ where: { tenantId: this.tenantId, isActive: true } }),
    ]);

    return {
      totalMembers,
      activeMembers,
      inactiveMembers,
      newMembersThisMonth,
      expiringMemberships,
      todaysAttendance,
      monthlyRevenue: (Number(monthlyRevenue._sum.amount) || 0).toFixed(2),
      monthlyExpenses: (Number(monthlyExpenses._sum.amount) || 0).toFixed(2),
      outstandingPayments: (Number(outstandingInvoices._sum.totalAmount) || 0).toFixed(2),
      totalStaff,
      activeTrainers,
      activeBranches,
      disabledModules: disabledKpiModules(enabledModules),
    };
  }

  /** PAYMENT items need `payments`, CHECK_IN items need `attendance`; a disabled module's items are dropped (and not queried). */
  async getRecentActivities(
    userId: string,
    requestedBranchId?: string,
    limit = 10,
    enabledModules?: readonly string[],
  ): Promise<RecentActivityDto[]> {
    const branchId = await resolveBranchScope(this.tenantId, userId, requestedBranchId);
    const on = (key: string): boolean => !enabledModules || enabledModules.includes(key);

    const [payments, checkIns, newMembers] = await Promise.all([
      on('payments')
        ? this.db.memberPayment.findMany({
            where: { tenantId: this.tenantId, branchId },
            include: { member: { select: { firstName: true, lastName: true } } },
            orderBy: { createdAt: 'desc' },
            take: limit,
          })
        : Promise.resolve([]),
      on('attendance')
        ? this.db.attendance.findMany({
            where: { tenantId: this.tenantId, deletedAt: null, branchId },
            include: { member: { select: { firstName: true, lastName: true } } },
            orderBy: { checkInTime: 'desc' },
            take: limit,
          })
        : Promise.resolve([]),
      this.db.member.findMany({
        where: { tenantId: this.tenantId, deletedAt: null, branchId },
        orderBy: { createdAt: 'desc' },
        take: limit,
      }),
    ]);

    const settings = await this.db.tenantSettings.findUnique({ where: { tenantId: this.tenantId }, select: { currencySymbol: true } });
    const currencySymbol = settings?.currencySymbol ?? '₹';

    const activities: RecentActivityDto[] = [
      ...payments.map((p) => ({
        type: 'PAYMENT' as const,
        id: p.id,
        label: `${p.member.firstName} ${p.member.lastName}`.trim(),
        detail: `${p.status === 'SUCCESS' ? 'Paid' : p.status} ${currencySymbol}${p.finalAmount.toString()} (${p.paymentNumber})`,
        occurredAt: p.createdAt.toISOString(),
      })),
      ...checkIns.map((a) => ({
        type: 'CHECK_IN' as const,
        id: a.id,
        label: `${a.member.firstName} ${a.member.lastName}`.trim(),
        detail: `Checked in via ${a.method}`,
        occurredAt: a.checkInTime.toISOString(),
      })),
      ...newMembers.map((m) => ({
        type: 'NEW_MEMBER' as const,
        id: m.id,
        label: `${m.firstName} ${m.lastName}`.trim(),
        detail: 'Joined as a new member',
        occurredAt: m.createdAt.toISOString(),
      })),
    ];

    return activities.sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)).slice(0, limit);
  }

  async getSummary(userId: string, branchId?: string, enabledModules?: readonly string[]): Promise<DashboardSummaryDto> {
    const [kpis, recentActivities] = await Promise.all([
      this.getKpis(userId, branchId, enabledModules),
      this.getRecentActivities(userId, branchId, 10, enabledModules),
    ]);
    return { kpis, recentActivities, disabledModules: kpis.disabledModules };
  }
}
