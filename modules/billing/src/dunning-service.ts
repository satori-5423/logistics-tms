import { randomUUID } from "node:crypto";
import type { Db } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";

export type DunningAction = "NOTE" | "EMAIL" | "CALL";

export interface DunningPolicy {
  id: string;
  name: string;
  daysOverdue: number;
  action: DunningAction;
  active: boolean;
  createdAt: string;
}

export interface CreateDunningPolicyInput {
  name: string;
  daysOverdue: number;
  action: DunningAction;
}

export interface UpdateDunningPolicyInput {
  name?: string;
  daysOverdue?: number;
  action?: DunningAction;
  active?: boolean;
}

export interface DunningDueRow {
  invoiceId: string;
  invoiceNo: string;
  customerId: string;
  currency: string;
  amount: number;
  issuedOn: string;
  overdueDays: number;
  policy: DunningPolicy | null;
  suggestedAction: DunningAction | null;
}

export interface DunningDueReport {
  asOf: string;
  rows: DunningDueRow[];
}

interface PolicyRow {
  id: string;
  name: string;
  days_overdue: number;
  action: DunningAction;
  active: boolean;
  created_at: Date | string;
}

interface DueInvoiceRow {
  id: string;
  invoice_no: string;
  customer_id: string;
  currency: string;
  total_amount: number;
  issued_on: string;
  overdue_days: number;
}

const POLICY_COLUMNS = `id, name, days_overdue, action, active, created_at`;

function iso(value: Date | string): string {
  return value instanceof Date ? value.toISOString() : new Date(value).toISOString();
}

function mapPolicy(row: PolicyRow): DunningPolicy {
  return {
    id: row.id,
    name: row.name,
    daysOverdue: row.days_overdue,
    action: row.action,
    active: row.active,
    createdAt: iso(row.created_at),
  };
}

function isUniqueViolation(error: unknown): boolean {
  return typeof error === "object" && error !== null && (error as { code?: string }).code === "23505";
}

export class DunningService {
  constructor(private readonly db: Db) {}

  async createPolicy(tenantId: string, input: CreateDunningPolicyInput): Promise<DunningPolicy> {
    try {
      const { rows } = await this.db.query<PolicyRow>(
        `insert into billing.dunning_policy (id, tenant_id, name, days_overdue, action)
         values ($1, $2, $3, $4, $5)
         returning ${POLICY_COLUMNS}`,
        [randomUUID(), tenantId, input.name, input.daysOverdue, input.action],
      );
      return mapPolicy(rows[0]!);
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError("CONFLICT", "a dunning policy with this name already exists");
      }
      throw error;
    }
  }

  async listPolicies(tenantId: string): Promise<DunningPolicy[]> {
    const { rows } = await this.db.query<PolicyRow>(
      `select ${POLICY_COLUMNS} from billing.dunning_policy
        where tenant_id = $1
        order by days_overdue, created_at, id`,
      [tenantId],
    );
    return rows.map(mapPolicy);
  }

  async updatePolicy(
    tenantId: string,
    id: string,
    input: UpdateDunningPolicyInput,
  ): Promise<DunningPolicy | null> {
    const params: unknown[] = [];
    const assignments: string[] = [];
    const assign = (column: string, value: unknown): void => {
      params.push(value);
      assignments.push(`${column} = $${params.length}`);
    };
    if (input.name !== undefined) assign("name", input.name);
    if (input.daysOverdue !== undefined) assign("days_overdue", input.daysOverdue);
    if (input.action !== undefined) assign("action", input.action);
    if (input.active !== undefined) assign("active", input.active);
    if (assignments.length === 0) {
      const existing = await this.db.query<PolicyRow>(
        `select ${POLICY_COLUMNS} from billing.dunning_policy where tenant_id = $1 and id = $2`,
        [tenantId, id],
      );
      return existing.rows[0] ? mapPolicy(existing.rows[0]) : null;
    }

    params.push(tenantId);
    const tenantParam = params.length;
    params.push(id);
    const idParam = params.length;
    try {
      const { rows } = await this.db.query<PolicyRow>(
        `update billing.dunning_policy
            set ${assignments.join(", ")}
          where tenant_id = $${tenantParam} and id = $${idParam}
          returning ${POLICY_COLUMNS}`,
        params,
      );
      return rows[0] ? mapPolicy(rows[0]) : null;
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError("CONFLICT", "a dunning policy with this name already exists");
      }
      throw error;
    }
  }

  async archivePolicy(tenantId: string, id: string): Promise<DunningPolicy | null> {
    const { rows } = await this.db.query<PolicyRow>(
      `update billing.dunning_policy set active = false
        where tenant_id = $1 and id = $2
        returning ${POLICY_COLUMNS}`,
      [tenantId, id],
    );
    return rows[0] ? mapPolicy(rows[0]) : null;
  }

  /**
   * Overdue invoices with the largest active policy whose threshold is reached.
   * Until a payment ledger exists every issued invoice is treated as unpaid, and
   * overdue days are counted from issuance.
   */
  async due(tenantId: string, asOf: string): Promise<DunningDueReport> {
    const [invoiceResult, policyResult] = await Promise.all([
      this.db.query<DueInvoiceRow>(
        `select id, invoice_no, customer_id, currency, total_amount,
                issued_at::date::text as issued_on,
                ($2::date - issued_at::date)::int as overdue_days
           from billing.invoice
          where tenant_id = $1
            and status = 'ISSUED'
            and issued_at::date < $2::date
          order by issued_at, invoice_no`,
        [tenantId, asOf],
      ),
      this.db.query<PolicyRow>(
        `select ${POLICY_COLUMNS} from billing.dunning_policy
          where tenant_id = $1 and active
          order by days_overdue desc, created_at desc, id`,
        [tenantId],
      ),
    ]);

    const policies = policyResult.rows.map(mapPolicy);
    return {
      asOf,
      rows: invoiceResult.rows.map((invoice) => {
        const policy =
          policies.find((candidate) => candidate.daysOverdue <= invoice.overdue_days) ?? null;
        return {
          invoiceId: invoice.id,
          invoiceNo: invoice.invoice_no,
          customerId: invoice.customer_id,
          currency: invoice.currency,
          amount: invoice.total_amount,
          issuedOn: invoice.issued_on,
          overdueDays: invoice.overdue_days,
          policy,
          suggestedAction: policy?.action ?? null,
        };
      }),
    };
  }
}
