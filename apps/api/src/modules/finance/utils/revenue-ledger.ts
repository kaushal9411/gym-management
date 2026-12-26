import type { Prisma } from '@prisma/client';

import type { TenantScopedPrisma } from '../../../infrastructure/database/tenant-scoped-client';

/**
 * THE one definition of gym revenue, shared by the finance dashboard, the
 * Income page, the main dashboard, the Reports overview, the Revenue report
 * and analytics, so every screen shows the same number:
 *
 *   revenue (net) = income ledger entries (auto rows for paid member
 *                   payments + manual income) − refunds on those payments
 *   net profit    = revenue (net) − expenses
 *
 * - A refund is taken off the income row of the payment it refunds — on that
 *   payment's date, branch and category — so a fully refunded payment counts
 *   as 0 and a partly refunded one as what the gym kept. Nothing is deleted:
 *   the ledger keeps the gross amount and the refund rows stay as history.
 * - Entries without a branch are gym-wide: they count in every branch view
 *   (same rule a branch-restricted user already had on the Income list), so a
 *   selected branch never hides them. Per-branch breakdowns (grouped by
 *   branch) still leave them out, since they belong to no single branch.
 */

/** Branch filter as the services pass it: none, one branch, or a restricted set. */
export type LedgerBranchScope = string | { in: string[] } | undefined;

/** Ledger rows for a branch view: that branch (or set) plus the gym-wide (no-branch) rows. */
export function ledgerBranchWhere(scope: LedgerBranchScope): Prisma.IncomeWhereInput {
  if (scope === undefined) return {};
  return { OR: [{ branchId: null }, { branchId: scope }] };
}

/** Same gym-wide rule for the expense ledger (net profit = revenue − expenses must use one scope). */
export function expenseBranchWhere(scope: LedgerBranchScope): Prisma.ExpenseWhereInput {
  if (scope === undefined) return {};
  return { OR: [{ branchId: null }, { branchId: scope }] };
}

export interface LedgerRow {
  id: string;
  date: string;
  branchId: string | null;
  branchName: string | null;
  category: string;
  description: string | null;
  /** Payment method for payment rows; null for manual income. */
  method: string | null;
  gross: number;
  refunded: number;
  net: number;
}

export interface LedgerTotals {
  gross: number;
  refunds: number;
  net: number;
  count: number;
}

const dayStr = (d: Date): string => d.toISOString().slice(0, 10);
const round2 = (n: number): number => Math.round(n * 100) / 100;

export const LEDGER_INCLUDE = {
  branch: { select: { id: true, name: true } },
  sourcePayment: { select: { method: true, refunds: { select: { amount: true } } } },
} satisfies Prisma.IncomeInclude;

type LedgerIncomeRow = Prisma.IncomeGetPayload<{ include: typeof LEDGER_INCLUDE }>;

/** Refunded total of one income row's payment, never more than the row itself. */
export function refundedOf(row: { amount: Prisma.Decimal | number; sourcePayment: { refunds: Array<{ amount: Prisma.Decimal | number }> } | null }): number {
  if (!row.sourcePayment) return 0;
  const refunded = row.sourcePayment.refunds.reduce((s, r) => s + Number(r.amount), 0);
  return round2(Math.min(refunded, Number(row.amount)));
}

function toLedgerRow(row: LedgerIncomeRow): LedgerRow {
  const gross = Number(row.amount);
  const refunded = refundedOf(row);
  return {
    id: row.id,
    date: dayStr(row.incomeDate),
    branchId: row.branchId,
    branchName: row.branch?.name ?? null,
    category: row.category,
    description: row.description,
    method: row.sourcePayment?.method ?? null,
    gross,
    refunded,
    net: round2(gross - refunded),
  };
}

/** Where clause for live ledger rows in [from, to] (YYYY-MM-DD, inclusive) for a branch view. */
export function ledgerWhere(tenantId: string, from: string, to: string, scope: LedgerBranchScope): Prisma.IncomeWhereInput {
  return {
    AND: [
      { tenantId, deletedAt: null, incomeDate: { gte: new Date(`${from}T00:00:00.000Z`), lte: new Date(`${to}T00:00:00.000Z`) } },
      ledgerBranchWhere(scope),
    ],
  };
}

/** Every live ledger row in the range with its refunds applied. */
export async function loadLedgerRows(db: TenantScopedPrisma, where: Prisma.IncomeWhereInput): Promise<LedgerRow[]> {
  const rows = await db.income.findMany({ where, include: LEDGER_INCLUDE, orderBy: [{ incomeDate: 'desc' }, { createdAt: 'desc' }] });
  return rows.map(toLedgerRow);
}

export function sumLedger(rows: readonly LedgerRow[]): LedgerTotals {
  const t = { gross: 0, refunds: 0, net: 0, count: rows.length };
  for (const r of rows) {
    t.gross += r.gross;
    t.refunds += r.refunded;
    t.net += r.net;
  }
  return { gross: round2(t.gross), refunds: round2(t.refunds), net: round2(t.net), count: t.count };
}

/** Net revenue per day (YYYY-MM-DD → amount). */
export function ledgerByDay(rows: readonly LedgerRow[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of rows) m.set(r.date, round2((m.get(r.date) ?? 0) + r.net));
  return m;
}

/** Net revenue per branch; gym-wide rows are left out (they belong to no single branch). */
export function ledgerByBranch(rows: readonly LedgerRow[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of rows) {
    if (!r.branchId) continue;
    m.set(r.branchId, round2((m.get(r.branchId) ?? 0) + r.net));
  }
  return m;
}

/** Net revenue per source: the payment method for payment rows, the category for manual income. */
export function ledgerBySource(rows: readonly LedgerRow[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const r of rows) {
    const key = r.method ?? r.category;
    m.set(key, round2((m.get(key) ?? 0) + r.net));
  }
  return m;
}

/** Totals for a range and branch view — the one number every "revenue"/"income" card shows. */
export async function revenueTotals(db: TenantScopedPrisma, tenantId: string, from: string, to: string, scope: LedgerBranchScope): Promise<LedgerTotals> {
  return sumLedger(await loadLedgerRows(db, ledgerWhere(tenantId, from, to, scope)));
}

/** Expense total for the same range and branch view (gym-wide expenses included). */
export async function expenseTotal(db: TenantScopedPrisma, tenantId: string, from: string, to: string, scope: LedgerBranchScope): Promise<number> {
  const r = await db.expense.aggregate({
    where: {
      AND: [
        { tenantId, deletedAt: null, expenseDate: { gte: new Date(`${from}T00:00:00.000Z`), lte: new Date(`${to}T00:00:00.000Z`) } },
        expenseBranchWhere(scope),
      ],
    },
    _sum: { amount: true },
  });
  return Number(r._sum.amount ?? 0);
}
