import { describe, expect, it, vi } from 'vitest';

import type { TenantScopedPrisma } from '../../../infrastructure/database/tenant-scoped-client';

import {
  expenseBranchWhere,
  ledgerBranchWhere,
  ledgerByBranch,
  ledgerByDay,
  ledgerBySource,
  loadLedgerRows,
  refundedOf,
  revenueTotals,
  sumLedger,
} from './revenue-ledger';

const day = (d: string) => new Date(`${d}T00:00:00.000Z`);

/** Income rows as Prisma returns them with LEDGER_INCLUDE. */
const RAW = [
  // full payment, no refund
  { id: 'a', amount: 1000, incomeDate: day('2026-12-01'), branchId: 'b1', branch: { id: 'b1', name: 'Main' }, category: 'MEMBERSHIP_FEE', description: 'Payment A', sourcePayment: { method: 'CASH', refunds: [] } },
  // partly refunded: 400 of 1400 back (two refunds)
  { id: 'b', amount: 1400, incomeDate: day('2026-12-01'), branchId: 'b1', branch: { id: 'b1', name: 'Main' }, category: 'MEMBERSHIP_FEE', description: 'Payment B', sourcePayment: { method: 'UPI', refunds: [{ amount: 150 }, { amount: 250 }] } },
  // fully refunded
  { id: 'c', amount: 2064.99, incomeDate: day('2026-12-02'), branchId: 'b2', branch: { id: 'b2', name: 'East' }, category: 'MEMBERSHIP_FEE', description: 'Payment C', sourcePayment: { method: 'CARD', refunds: [{ amount: 2064.99 }] } },
  // manual gym-wide income (no branch, no payment)
  { id: 'd', amount: 500.5, incomeDate: day('2026-12-02'), branchId: null, branch: null, category: 'OTHER', description: 'Locker rent', sourcePayment: null },
];

function fakeDb(rows = RAW) {
  const findMany = vi.fn().mockResolvedValue(rows);
  return { db: { income: { findMany } } as unknown as TenantScopedPrisma, findMany };
}

describe('revenue ledger — one revenue definition for every screen', () => {
  it('takes refunds off the payment they refund, never below zero', () => {
    expect(refundedOf({ amount: 1400, sourcePayment: { refunds: [{ amount: 150 }, { amount: 250 }] } })).toBe(400);
    expect(refundedOf({ amount: 100, sourcePayment: { refunds: [{ amount: 250 }] } })).toBe(100);
    expect(refundedOf({ amount: 500, sourcePayment: null })).toBe(0);
  });

  it('totals: gross, refunds and net = gross − refunds', async () => {
    const { db } = fakeDb();
    const rows = await loadLedgerRows(db, {});
    expect(sumLedger(rows)).toEqual({ gross: 4965.49, refunds: 2464.99, net: 2500.5, count: 4 });
    expect(rows.find((r) => r.id === 'c')).toMatchObject({ gross: 2064.99, refunded: 2064.99, net: 0 });
    expect(rows.find((r) => r.id === 'b')).toMatchObject({ net: 1000, method: 'UPI' });
  });

  it('per day, per branch (gym-wide rows left out) and per source', async () => {
    const { db } = fakeDb();
    const rows = await loadLedgerRows(db, {});
    expect(Object.fromEntries(ledgerByDay(rows))).toEqual({ '2026-12-01': 2000, '2026-12-02': 500.5 });
    expect(Object.fromEntries(ledgerByBranch(rows))).toEqual({ b1: 2000, b2: 0 });
    expect(Object.fromEntries(ledgerBySource(rows))).toEqual({ CASH: 1000, UPI: 1000, CARD: 0, OTHER: 500.5 });
  });

  it('a branch view also includes gym-wide (no-branch) rows', () => {
    expect(ledgerBranchWhere(undefined)).toEqual({});
    expect(ledgerBranchWhere('b1')).toEqual({ OR: [{ branchId: null }, { branchId: 'b1' }] });
    expect(ledgerBranchWhere({ in: ['b1', 'b2'] })).toEqual({ OR: [{ branchId: null }, { branchId: { in: ['b1', 'b2'] } }] });
    expect(expenseBranchWhere('b1')).toEqual({ OR: [{ branchId: null }, { branchId: 'b1' }] });
  });

  it('revenueTotals queries live rows in the date range for the branch view', async () => {
    const { db, findMany } = fakeDb();
    const t = await revenueTotals(db, 'tenant-1', '2026-12-01', '2026-12-31', 'b1');
    expect(t.net).toBe(2500.5);
    const where = findMany.mock.calls[0]![0].where;
    expect(where.AND[0]).toEqual({ tenantId: 'tenant-1', deletedAt: null, incomeDate: { gte: day('2026-12-01'), lte: day('2026-12-31') } });
    expect(where.AND[1]).toEqual({ OR: [{ branchId: null }, { branchId: 'b1' }] });
  });
});
