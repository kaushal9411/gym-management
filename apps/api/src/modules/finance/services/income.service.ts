import ExcelJS from 'exceljs';

import { NotFoundError } from '../../../core/errors/app-error';
import { getTenantScopedClient } from '../../../infrastructure/database/tenant-scoped-client';
import { assertBranchAccess, getBranchAccess } from '../../authentication/middlewares/branch-access.middleware';
import { AuditLogRepository } from '../../authentication/repositories/audit-log.repository';
import type { IamActor } from '../../authentication/utils/actor.util';
import type { CreateIncomeInput, IncomeDto, ListIncomeQuery, UpdateIncomeInput, LedgerAnalyticsDto, LedgerSummaryDto } from '../dto/finance.dto';
import { ExpenseRepository } from '../repositories/expense.repository';
import { IncomeRepository, incomeRowRefunded, type IncomeRow } from '../repositories/income.repository';
import { assembleLedgerAnalytics } from '../utils/ledger-analytics.util';
import { resolveRanges } from '../utils/payments-analytics.util';

function toDto(row: IncomeRow): IncomeDto {
  return {
    id: row.id,
    category: row.category,
    amount: row.amount.toString(),
    incomeDate: row.incomeDate.toISOString().slice(0, 10),
    branch: row.branch ? { id: row.branch.id, name: row.branch.name } : null,
    description: row.description,
    sourcePaymentId: row.sourcePaymentId,
    refundedAmount: incomeRowRefunded(row).toFixed(2),
    recordedBy: row.recordedByUser ? { id: row.recordedByUser.id, name: row.recordedByUser.name } : null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    deletedAt: row.deletedAt?.toISOString() ?? null,
  };
}

function escapeCsv(value: string): string {
  return /[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value;
}

export class IncomeService {
  private readonly income: IncomeRepository;
  private readonly other: ExpenseRepository;
  private readonly auditLog: AuditLogRepository;

  constructor(private readonly tenantId: string) {
    const db = getTenantScopedClient(tenantId);
    this.income = new IncomeRepository(db);
    this.other = new ExpenseRepository(db);
    this.auditLog = new AuditLogRepository(db);
  }

  async list(query: ListIncomeQuery, actorUserId: string) {
    const restrictToBranchIds = await this.resolveBranchRestriction(actorUserId);
    const [{ items, total }, agg] = await Promise.all([
      this.income.list(this.tenantId, query, restrictToBranchIds),
      this.income.summary(this.tenantId, query, restrictToBranchIds),
    ]);
    const summary: LedgerSummaryDto = {
      total: agg.net.toFixed(2),
      count: agg.count,
      average: (agg.count > 0 ? agg.net / agg.count : 0).toFixed(2),
      gross: agg.gross.toFixed(2),
      refunds: agg.refunds.toFixed(2),
    };
    return {
      items: items.map(toDto),
      total,
      page: query.page,
      limit: query.limit,
      totalPages: Math.max(1, Math.ceil(total / query.limit)),
      summary,
    };
  }

  async analytics(query: { dateFrom?: string; dateTo?: string; branchId?: string }, actorUserId: string): Promise<LedgerAnalyticsDto> {
    const restrictToBranchIds = await this.resolveBranchRestriction(actorUserId);
    const { range, previousRange } = resolveRanges(query.dateFrom, query.dateTo);
    const [current, previous] = await Promise.all([
      this.other.scopedTotal(this.tenantId, range, query.branchId, restrictToBranchIds),
      this.other.scopedTotal(this.tenantId, previousRange, query.branchId, restrictToBranchIds),
    ]);
    return assembleLedgerAnalytics(await this.income.analyticsRaw(this.tenantId, range, previousRange, query.branchId, restrictToBranchIds, { current, previous }));
  }

  async getById(id: string, actorUserId: string): Promise<IncomeDto> {
    return toDto(await this.mustFind(id, actorUserId));
  }

  async create(input: CreateIncomeInput, actor: IamActor): Promise<IncomeDto> {
    if (input.branchId) await assertBranchAccess(this.tenantId, actor.userId, input.branchId);
    const income = await this.income.create({
      tenantId: this.tenantId,
      category: input.category,
      amount: input.amount,
      incomeDate: new Date(input.incomeDate),
      branchId: input.branchId,
      description: input.description,
      recordedBy: actor.userId,
    });
    await this.audit(actor, 'income.created', income.id);
    return toDto(income);
  }

  async update(id: string, input: UpdateIncomeInput, actor: IamActor): Promise<IncomeDto> {
    const existing = await this.mustFind(id, actor.userId);
    if (existing.sourcePaymentId) {
      throw new NotFoundError('This income entry was auto-generated from a payment and cannot be edited directly.');
    }
    if (input.branchId) await assertBranchAccess(this.tenantId, actor.userId, input.branchId);
    await this.income.update(id, {
      category: input.category,
      amount: input.amount,
      incomeDate: input.incomeDate ? new Date(input.incomeDate) : undefined,
      branchId: input.branchId,
      description: input.description,
    });
    await this.audit(actor, 'income.updated', id);
    return this.getById(id, actor.userId);
  }

  async softDelete(id: string, actor: IamActor): Promise<void> {
    const existing = await this.mustFind(id, actor.userId);
    if (existing.sourcePaymentId) {
      throw new NotFoundError('This income entry was auto-generated from a payment and cannot be deleted directly.');
    }
    await this.income.softDelete(id);
    await this.audit(actor, 'income.deleted', id);
  }

  async exportCsv(query: Partial<ListIncomeQuery>, actorUserId: string): Promise<string> {
    const restrictToBranchIds = await this.resolveBranchRestriction(actorUserId);
    const { items } = await this.income.list(
      this.tenantId,
      {
        page: 1,
        limit: 10_000,
        includeDeleted: false,
        sortBy: 'incomeDate',
        sortDir: 'desc',
        ...query,
      },
      restrictToBranchIds,
    );
    const header = 'Date,Category,Amount,Refunded,Net,Branch,Description';
    const rows = items.map((row) =>
      [row.incomeDate.toISOString().slice(0, 10), row.category, row.amount.toString(), incomeRowRefunded(row).toFixed(2), (Number(row.amount) - incomeRowRefunded(row)).toFixed(2), row.branch?.name ?? '', row.description ?? ''].map((v) => escapeCsv(String(v))).join(','),
    );
    return [header, ...rows].join('\n');
  }

  async exportExcel(query: Partial<ListIncomeQuery>, actorUserId: string): Promise<ExcelJS.Buffer> {
    const restrictToBranchIds = await this.resolveBranchRestriction(actorUserId);
    const { items } = await this.income.list(
      this.tenantId,
      {
        page: 1,
        limit: 10_000,
        includeDeleted: false,
        sortBy: 'incomeDate',
        sortDir: 'desc',
        ...query,
      },
      restrictToBranchIds,
    );
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Income');
    sheet.columns = [
      { header: 'Date', key: 'date', width: 14 },
      { header: 'Category', key: 'category', width: 20 },
      { header: 'Amount', key: 'amount', width: 14 },
      { header: 'Refunded', key: 'refunded', width: 14 },
      { header: 'Net', key: 'net', width: 14 },
      { header: 'Branch', key: 'branch', width: 20 },
      { header: 'Description', key: 'description', width: 40 },
    ];
    sheet.getRow(1).font = { bold: true };
    for (const row of items) {
      sheet.addRow({
        date: row.incomeDate.toISOString().slice(0, 10),
        category: row.category,
        amount: Number(row.amount),
        refunded: incomeRowRefunded(row),
        net: Math.round((Number(row.amount) - incomeRowRefunded(row)) * 100) / 100,
        branch: row.branch?.name ?? '',
        description: row.description ?? '',
      });
    }
    return workbook.xlsx.writeBuffer();
  }

  // ── internals ───────────────────────────────────────────────────────────

  private async mustFind(id: string, actorUserId: string, opts?: { includeDeleted?: boolean }): Promise<IncomeRow> {
    const income = await this.income.findById(this.tenantId, id, opts);
    if (!income) throw new NotFoundError('Income entry not found.');
    if (income.branchId) await assertBranchAccess(this.tenantId, actorUserId, income.branchId);
    return income;
  }

  private async resolveBranchRestriction(actorUserId: string): Promise<string[] | undefined> {
    const access = await getBranchAccess(this.tenantId, actorUserId);
    return access.allBranches ? undefined : access.branchIds;
  }

  private async audit(actor: IamActor, action: string, entityId: string): Promise<void> {
    await this.auditLog.record({
      tenantId: this.tenantId,
      actorUserId: actor.userId,
      actorRole: actor.role,
      action,
      entityType: 'income',
      entityId,
      ipAddress: actor.ipAddress,
      userAgent: actor.userAgent,
    });
  }
}
