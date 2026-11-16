import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Db } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { withTransaction } from "@logistics/module-platform";
import {
  allocatedQuantity,
  planAllocation,
  type AllocatableLot,
  type AllocationStrategy,
} from "./allocation-policy.ts";
import { dateOnly, toIso } from "./dates.ts";
import { receiveStockIn, resolveAllocationStrategyIn } from "./stock-service.ts";
import { recordBatchMovement } from "./batch-movements.ts";

/**
 * Kit definitions and assembly/disassembly. Assembling consumes component
 * stock and produces one unit of the kit item; disassembling reverses it.
 */

export const KitComponentInputSchema = z.object({
  itemId: z.string().uuid(),
  quantity: z.number().int().positive(),
});
export type KitComponentInput = z.infer<typeof KitComponentInputSchema>;

export const CreateKitInputSchema = z.object({
  kitItemId: z.string().uuid(),
  components: z.array(KitComponentInputSchema).min(1).max(100),
});
export type CreateKitInput = z.infer<typeof CreateKitInputSchema>;

export const UpdateKitInputSchema = z.object({
  components: z.array(KitComponentInputSchema).min(1).max(100),
});
export type UpdateKitInput = z.infer<typeof UpdateKitInputSchema>;

export const KitOperationInputSchema = z.object({
  warehouseId: z.string().uuid(),
  quantity: z.number().int().positive(),
});
export type KitOperationInput = z.infer<typeof KitOperationInputSchema>;

export interface KitComponent {
  itemId: string;
  itemName: string;
  quantity: number;
}

export interface Kit {
  id: string;
  kitItemId: string;
  kitItemName: string;
  components: KitComponent[];
  createdAt: string;
  updatedAt: string;
}

export interface KitOperationResult {
  kit: Kit;
  warehouseId: string;
  quantity: number;
}

interface KitRow {
  id: string;
  kit_item_id: string;
  created_at: Date | string;
  updated_at: Date | string;
}

interface KitComponentRow {
  kit_id: string;
  item_id: string;
  quantity: number;
}

interface ConsumeLotRow {
  id: string;
  batch: string;
  expiry_date: Date | string | null;
  created_at: Date | string;
  available: number | string;
}

interface ConsumeMovement {
  kind: "KIT_ASSEMBLE_CONSUME" | "KIT_DISASSEMBLE_CONSUME";
  referenceId: string;
}

function assertUniqueComponents(components: KitComponentInput[]): void {
  const seen = new Set<string>();
  for (const component of components) {
    if (seen.has(component.itemId)) {
      throw new AppError("VALIDATION_FAILED", "component items must be unique", {
        itemId: component.itemId,
      });
    }
    seen.add(component.itemId);
  }
}

function isUniqueViolation(error: unknown): boolean {
  return (error as { code?: string } | null)?.code === "23505";
}

function mapComponent(row: KitComponentRow, itemName: string): KitComponent {
  return { itemId: row.item_id, itemName, quantity: row.quantity };
}

function mapKit(row: KitRow, components: KitComponentRow[], names: Map<string, string>): Kit {
  return {
    id: row.id,
    kitItemId: row.kit_item_id,
    kitItemName: names.get(row.kit_item_id) ?? row.kit_item_id,
    components: components
      .sort((a, b) => (a.item_id < b.item_id ? -1 : a.item_id > b.item_id ? 1 : 0))
      .map((component) => mapComponent(component, names.get(component.item_id) ?? component.item_id)),
    createdAt: toIso(row.created_at),
    updatedAt: toIso(row.updated_at),
  };
}

/** Consume qty of an item across lots, respecting allocation strategy and holds. */
async function consumeStockIn(
  client: Db,
  tenantId: string,
  warehouseId: string,
  itemId: string,
  quantity: number,
  strategy: AllocationStrategy,
  movement: ConsumeMovement,
): Promise<void> {
  const { rows } = await client.query<ConsumeLotRow>(
    `select s.id, s.batch, s.expiry_date, s.created_at,
            (s.qty_on_hand - s.qty_allocated - coalesce(h.held, 0)) as available
       from inbound.stock s
       left join (
         select stock_id, sum(quantity)::int as held
           from inbound.stock_hold
          where tenant_id = $1 and status = 'ACTIVE'
          group by stock_id
       ) h on h.stock_id = s.id
      where s.tenant_id = $1 and s.warehouse_id = $2 and s.item_id = $3
        and s.qty_on_hand - s.qty_allocated - coalesce(h.held, 0) > 0
      order by s.id
      for update of s`,
    [tenantId, warehouseId, itemId],
  );
  const batchByLot = new Map(rows.map((row) => [row.id, row.batch]));
  const lots: AllocatableLot[] = rows.map((row) => ({
    id: row.id,
    receivedAt: row.created_at instanceof Date ? row.created_at.getTime() : Date.parse(row.created_at),
    expiryDate: dateOnly(row.expiry_date),
    available: Number(row.available),
  }));
  const picks = planAllocation(lots, quantity, strategy);
  if (allocatedQuantity(picks) < quantity) {
    throw new AppError("UNPROCESSABLE", "insufficient stock for kit operation", {
      itemId,
      requested: quantity,
      available: lots.reduce((total, lot) => total + lot.available, 0),
    });
  }
  for (const pick of picks) {
    const updated = await client.query(
      `update inbound.stock s set qty_on_hand = s.qty_on_hand - $2
        where s.id = $1
          and s.qty_on_hand - s.qty_allocated - coalesce((
            select sum(quantity)::int
              from inbound.stock_hold
             where tenant_id = $3 and stock_id = s.id and status = 'ACTIVE'
          ), 0) >= $2`,
      [pick.lotId, pick.quantity, tenantId],
    );
    if (updated.rowCount === 0) {
      throw new AppError("CONFLICT", "stock changed during kit operation", { stockId: pick.lotId });
    }
    await recordBatchMovement(client, {
      tenantId,
      batch: batchByLot.get(pick.lotId) ?? "",
      itemId,
      warehouseId,
      quantity: -pick.quantity,
      kind: movement.kind,
      referenceType: "kit",
      referenceId: movement.referenceId,
    });
  }
}

export class KitService {
  constructor(
    private readonly db: Db,
    private readonly itemNames: (tenantId: string, ids: string[]) => Promise<Map<string, string>>,
  ) {}

  async list(tenantId: string): Promise<Kit[]> {
    const { rows: kits } = await this.db.query<KitRow>(
      `select * from inbound.kit where tenant_id = $1 order by kit_item_id asc`,
      [tenantId],
    );
    if (kits.length === 0) return [];
    const { rows: components } = await this.db.query<KitComponentRow>(
      `select kit_id, item_id, quantity
         from inbound.kit_component
        where tenant_id = $1 and kit_id = any($2::uuid[])
        order by kit_id asc, item_id asc`,
      [tenantId, kits.map((kit) => kit.id)],
    );
    return this.mapKits(tenantId, kits, components);
  }

  async get(tenantId: string, id: string): Promise<Kit | null> {
    const { rows } = await this.db.query<KitRow>(
      `select * from inbound.kit where tenant_id = $1 and id = $2`,
      [tenantId, id],
    );
    const kit = rows[0];
    if (!kit) return null;
    const components = await this.loadComponents(this.db, tenantId, id);
    const [mapped] = await this.mapKits(tenantId, [kit], components);
    return mapped ?? null;
  }

  async create(tenantId: string, input: CreateKitInput): Promise<Kit> {
    assertUniqueComponents(input.components);
    let id: string;
    try {
      id = await withTransaction(this.db, async (client) => {
        const kitId = randomUUID();
        await client.query(
          `insert into inbound.kit (id, tenant_id, kit_item_id) values ($1, $2, $3)`,
          [kitId, tenantId, input.kitItemId],
        );
        for (const component of input.components) {
          await client.query(
            `insert into inbound.kit_component (id, tenant_id, kit_id, item_id, quantity)
             values ($1, $2, $3, $4, $5)`,
            [randomUUID(), tenantId, kitId, component.itemId, component.quantity],
          );
        }
        return kitId;
      });
    } catch (error) {
      if (isUniqueViolation(error)) {
        throw new AppError("CONFLICT", "a kit already exists for this kit item", {
          kitItemId: input.kitItemId,
        });
      }
      throw error;
    }
    const kit = await this.get(tenantId, id);
    if (!kit) throw new AppError("INTERNAL", "kit disappeared after create");
    return kit;
  }

  /** Replace the component list; the kit item itself cannot change. */
  async update(tenantId: string, id: string, input: UpdateKitInput): Promise<Kit> {
    assertUniqueComponents(input.components);
    await withTransaction(this.db, async (client) => {
      const { rows } = await client.query<KitRow>(
        `select * from inbound.kit where tenant_id = $1 and id = $2 for update`,
        [tenantId, id],
      );
      if (!rows[0]) throw new AppError("NOT_FOUND", "kit not found");
      await client.query(
        `update inbound.kit set updated_at = now() where tenant_id = $1 and id = $2`,
        [tenantId, id],
      );
      await client.query(`delete from inbound.kit_component where tenant_id = $1 and kit_id = $2`, [
        tenantId,
        id,
      ]);
      for (const component of input.components) {
        await client.query(
          `insert into inbound.kit_component (id, tenant_id, kit_id, item_id, quantity)
           values ($1, $2, $3, $4, $5)`,
          [randomUUID(), tenantId, id, component.itemId, component.quantity],
        );
      }
    });
    const kit = await this.get(tenantId, id);
    if (!kit) throw new AppError("NOT_FOUND", "kit not found");
    return kit;
  }

  async assemble(tenantId: string, id: string, input: KitOperationInput): Promise<KitOperationResult> {
    await withTransaction(this.db, async (client) => {
      const kit = await this.lockKit(client, tenantId, id);
      const components = await this.loadComponents(client, tenantId, id);
      const strategy = await resolveAllocationStrategyIn(client, tenantId, input.warehouseId);

      for (const component of components) {
        await consumeStockIn(
          client,
          tenantId,
          input.warehouseId,
          component.item_id,
          component.quantity * input.quantity,
          strategy,
          { kind: "KIT_ASSEMBLE_CONSUME", referenceId: id },
        );
      }
      await receiveStockIn(
        client,
        this.itemNames,
        {
          tenantId,
          warehouseId: input.warehouseId,
          itemId: kit.kit_item_id,
          quantity: input.quantity,
        },
        { kind: "KIT_ASSEMBLE_PRODUCE", referenceType: "kit", referenceId: id },
      );
    });

    const kit = await this.get(tenantId, id);
    if (!kit) throw new AppError("NOT_FOUND", "kit not found");
    return { kit, warehouseId: input.warehouseId, quantity: input.quantity };
  }

  async disassemble(tenantId: string, id: string, input: KitOperationInput): Promise<KitOperationResult> {
    await withTransaction(this.db, async (client) => {
      const kit = await this.lockKit(client, tenantId, id);
      const components = await this.loadComponents(client, tenantId, id);
      const strategy = await resolveAllocationStrategyIn(client, tenantId, input.warehouseId);

      await consumeStockIn(
        client,
        tenantId,
        input.warehouseId,
        kit.kit_item_id,
        input.quantity,
        strategy,
        { kind: "KIT_DISASSEMBLE_CONSUME", referenceId: id },
      );
      for (const component of components) {
        await receiveStockIn(
          client,
          this.itemNames,
          {
            tenantId,
            warehouseId: input.warehouseId,
            itemId: component.item_id,
            quantity: component.quantity * input.quantity,
          },
          { kind: "KIT_DISASSEMBLE_PRODUCE", referenceType: "kit", referenceId: id },
        );
      }
    });

    const kit = await this.get(tenantId, id);
    if (!kit) throw new AppError("NOT_FOUND", "kit not found");
    return { kit, warehouseId: input.warehouseId, quantity: input.quantity };
  }

  private async lockKit(client: Db, tenantId: string, id: string): Promise<KitRow> {
    const { rows } = await client.query<KitRow>(
      `select * from inbound.kit where tenant_id = $1 and id = $2 for update`,
      [tenantId, id],
    );
    const kit = rows[0];
    if (!kit) throw new AppError("NOT_FOUND", "kit not found");
    return kit;
  }

  private async loadComponents(db: Db, tenantId: string, kitId: string): Promise<KitComponentRow[]> {
    const { rows } = await db.query<KitComponentRow>(
      `select kit_id, item_id, quantity
         from inbound.kit_component
        where tenant_id = $1 and kit_id = $2
        order by item_id asc`,
      [tenantId, kitId],
    );
    return rows;
  }

  private async mapKits(
    tenantId: string,
    kits: KitRow[],
    components: KitComponentRow[],
  ): Promise<Kit[]> {
    const itemIds = new Set<string>();
    for (const kit of kits) itemIds.add(kit.kit_item_id);
    for (const component of components) itemIds.add(component.item_id);
    const names =
      itemIds.size > 0 ? await this.itemNames(tenantId, [...itemIds]) : new Map<string, string>();
    return kits.map((kit) =>
      mapKit(
        kit,
        components.filter((component) => component.kit_id === kit.id),
        names,
      ),
    );
  }
}
