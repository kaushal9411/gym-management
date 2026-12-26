import { describe, expect, it, vi } from 'vitest';

import type { TenantScopedPrisma } from '../../../infrastructure/database/tenant-scoped-client';

import { MemberRepository } from './member.repository';

/** Deleting a member cancels their open invoices in the same transaction — a deleted member must not stay "owing" money. */
describe('MemberRepository.softDelete', () => {
  const setup = (cancelled: number) => {
    const sql: string[] = [];
    const executeRaw = vi.fn((strings: TemplateStringsArray, ...values: unknown[]) => {
      sql.push(strings.join('?'));
      return { values, result: sql.length === 3 ? cancelled : 1 };
    });
    const transaction = vi.fn(async (ops: Array<{ result: number }>) => ops.map((op) => op.result));
    const repo = new MemberRepository({ $executeRaw: executeRaw, $transaction: transaction } as unknown as TenantScopedPrisma);
    return { repo, sql, transaction };
  };

  it('deletes the member and cancels only open invoices, in one transaction', async () => {
    const { repo, sql, transaction } = setup(2);
    await expect(repo.softDelete('t1', 'm1')).resolves.toBe(2);
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(transaction.mock.calls[0]![0]).toHaveLength(3);
    expect(sql[0]).toContain("set_config('app.tenant_id'");
    expect(sql[1]).toContain('UPDATE members SET deleted_at = now()');
    expect(sql[2]).toContain("UPDATE member_invoices SET status = 'CANCELLED'");
    expect(sql[2]).toContain("status IN ('UNPAID', 'PARTIALLY_PAID', 'OVERDUE')");
    expect(sql[2]).not.toContain("'PAID',");
  });

  it('reports zero when the member had nothing open', async () => {
    const { repo } = setup(0);
    await expect(repo.softDelete('t1', 'm1')).resolves.toBe(0);
  });
});
