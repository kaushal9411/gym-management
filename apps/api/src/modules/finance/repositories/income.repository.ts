import type { Prisma } from '@prisma/client';

import type { TenantScopedPrisma } from '../../../infrastructure/database/tenant-scoped-client';
import type { ListIncomeQuery } from '../dto/finance.dto';
import type { LedgerRaw } from '../utils/ledger-analytics.util';
import type { DateRange } from '../utils/payments-analytics.util';
import { ledgerBranchWhere, loadLedgerRows, refundedOf, sumLedger, type LedgerTotals } from '../utils/revenue-ledger';

const round2 = (n: number): number => Math.round(n * 100) / 100;

const INCLUDE = {
  branch: { select: { id: true, name: true } },
  recordedByUser: { select: { id: true, name: true } },
  sourcePayment: { select: { refunds: { select: { amount: true } } } },
} satisfies Prisma.IncomeInclude;

export type IncomeRow = Prisma.IncomeGetPayload<{ include: typeof INCLUDE }>;

/** What was refunded on this row's payment (0 for manual income) — the row's revenue is `amount − refunded`. */
export function incomeRowRefunded(row: IncomeRow): number {
  return refundedOf(row);
}

/**
 * `branchId` is nullable on Income: a row without one is gym-wide and shows in every branch view
 * (see utils/revenue-ledger.ts). A branch-restricted actor still never sees another branch's rows.
 */
function buildWhere(tenantId: string, query: Partial<ListIncomeQuery>, restrictToBranchIds?: string[]): Prisma.IncomeWhereInput {
  const and: Prisma.IncomeWhereInput[] = [{ tenantId }];
  if (!query.includeDeleted) and.push({ deletedAt: null });
  if (query.category) and.push({ category: query.category });
  if (restrictToBranchIds) {
    if (query.branchId) {
      and.push(restrictToBranchIds.includes(query.branchId) ? ledgerBranchWhere(query.branchId) : { branchId: { in: [] } });
    } else {
      and.push(ledgerBranchWhere({ in: restrictToBranchIds }));
    }
  } else if (query.branchId) {
    and.push(ledgerBranchWhere(query.branchId));
  }
  if (query.dateFrom || query.dateTo) {
    and.push({
      incomeDate: {
        ...(query.dateFrom ? { gte: new Date(query.dateFrom) } : {}),
        ...(query.dateTo ? { lte: new Date(query.dateTo) } : {}),
      },
    });
  }
  if (query.search) and.push({ description: { contains: query.search, mode: 'insensitive' } });
  return { AND: and };
}

export class IncomeRepository {
  constructor(private readonly db: TenantScopedPrisma) {}

  async list(tenantId: string, query: ListIncomeQuery, restrictToBranchIds?: string[]): Promise<{ items: IncomeRow[]; total: number }> {
    const where = buildWhere(tenantId, query, restrictToBranchIds);
    const [items, total] = await Promise.all([
      this.db.income.findMany({
        where,
        include: INCLUDE,
        orderBy: { [query.sortBy]: query.sortDir },
        skip: (query.page - 1) * query.limit,
        take: query.limit,
      }),
      this.db.income.count({ where }),
    ]);
    return { items, total };
  }

  /** Gross, refunds and net over the FULL filtered set (same where as `list`, ignoring pagination) — backs the list `summary`. */
  async summary(tenantId: string, query: Partial<ListIncomeQuery>, restrictToBranchIds?: string[]): Promise<LedgerTotals> {
    return sumLedger(await loadLedgerRows(this.db, buildWhere(tenantId, query, restrictToBranchIds)));
  }

  /** Aggregates for the analytics endpoint — same branch scoping + soft-delete rules as `list`, every amount net of refunds. */
  async analyticsRaw(
    tenantId: string,
    range: DateRange,
    previousRange: DateRange,
    branchId: string | undefined,
    restrictToBranchIds: string[] | undefined,
    otherTotal: { current: number; previous: number },
  ): Promise<LedgerRaw> {
    const spanWhere = buildWhere(tenantId, { branchId, dateFrom: previousRange.from, dateTo: range.to }, restrictToBranchIds);
    const rows = await loadLedgerRows(this.db, spanWhere);
    const inRange = (d: string, r: DateRange) => d >= r.from && d <= r.to;
    const cur = rows.filter((r) => inRange(r.date, range));
    const prev = rows.filter((r) => inRange(r.date, previousRange));

    const days = new Map<string, { amount: number; count: number }>();
    for (const r of rows) {
      const e = days.get(r.date) ?? { amount: 0, count: 0 };
      e.amount = round2(e.amount + r.net);
      e.count += 1;
      days.set(r.date, e);
    }
    const byCategory = (list: typeof rows) => {
      const m = new Map<string, { amount: number; count: number }>();
      for (const r of list) {
        const e = m.get(r.category) ?? { amount: 0, count: 0 };
        e.amount = round2(e.amount + r.net);
        e.count += 1;
        m.set(r.category, e);
      }
      return [...m.entries()].map(([category, e]) => ({ category, amount: e.amount, count: e.count }));
    };
    const byBranch = (list: typeof rows) => {
      const m = new Map<string, number>();
      for (const r of list) if (r.branchId) m.set(r.branchId, round2((m.get(r.branchId) ?? 0) + r.net));
      return m;
    };
    const curMap = byBranch(cur);
    const prevMap = byBranch(prev);
    const names = new Map(rows.filter((r) => r.branchId).map((r) => [r.branchId as string, r.branchName ?? 'Unknown']));
    const branchIds = [...new Set([...curMap.keys(), ...prevMap.keys()])];
    const top = [...cur].sort((a, b) => b.net - a.net || b.date.localeCompare(a.date) || a.id.localeCompare(b.id)).slice(0, 5);

    return {
      kind: 'income',
      range,
      previousRange,
      dayRows: [...days.entries()].map(([date, e]) => ({ date, amount: e.amount, count: e.count })),
      categoriesCurrent: byCategory(cur),
      categoriesPrevious: byCategory(prev),
      branches: branchIds.map((id) => ({
        branchId: id,
        name: names.get(id) ?? 'Unknown',
        total: curMap.get(id) ?? 0,
        previousTotal: prevMap.get(id) ?? 0,
      })),
      topEntries: top.map((e) => ({ id: e.id, description: e.description, category: e.category, amount: e.net, date: e.date })),
      otherTotal,
    };
  }

  /** Net revenue for a range with the same branch scoping — used for the Expenses page's netProfit. */
  async scopedTotal(tenantId: string, range: DateRange, branchId: string | undefined, restrictToBranchIds?: string[]): Promise<number> {
    const where = buildWhere(tenantId, { branchId, dateFrom: range.from, dateTo: range.to }, restrictToBranchIds);
    return sumLedger(await loadLedgerRows(this.db, where)).net;
  }

  async findById(tenantId: string, id: string, opts?: { includeDeleted?: boolean }): Promise<IncomeRow | null> {
    return this.db.income.findFirst({
      where: { tenantId, id, ...(opts?.includeDeleted ? {} : { deletedAt: null }) },
      include: INCLUDE,
    });
  }

  async create(data: Prisma.IncomeUncheckedCreateInput): Promise<IncomeRow> {
    const income = await this.db.income.create({ data });
    return (await this.findById(data.tenantId, income.id, { includeDeleted: true }))!;
  }

  async update(id: string, data: Omit<Prisma.IncomeUncheckedUpdateInput, 'tenantId'>): Promise<void> {
    await this.db.income.update({ where: { id }, data });
  }

  async softDelete(id: string): Promise<void> {
    await this.db.income.update({ where: { id }, data: { deletedAt: new Date() } });
  }

  /** Net revenue in [from, to] for a branch view (gym-wide rows included). */
  async sumForDateRange(tenantId: string, from: Date, to: Date, branchId?: string): Promise<number> {
    const rows = await loadLedgerRows(this.db, { AND: [{ tenantId, deletedAt: null, incomeDate: { gte: from, lte: to } }, ledgerBranchWhere(branchId)] });
    return sumLedger(rows).net;
  }

  /** Net revenue per day in [from, to] for a branch view (gym-wide rows included). */
  async dailyTotalsForRange(tenantId: string, from: Date, to: Date, branchId?: string): Promise<Array<{ date: Date; total: number }>> {
    const rows = await loadLedgerRows(this.db, { AND: [{ tenantId, deletedAt: null, incomeDate: { gte: from, lte: to } }, ledgerBranchWhere(branchId)] });
    const byDate = new Map<string, number>();
    for (const row of rows) byDate.set(row.date, round2((byDate.get(row.date) ?? 0) + row.net));
    return [...byDate.entries()].map(([date, total]) => ({ date: new Date(date), total }));
  }
}
