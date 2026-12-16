import { isUniqueViolation, parseId, recordAudit } from "@logistics/module-platform";
export { isUniqueViolation, parseId, recordAudit };
import { z } from "zod";
import type { Clock } from "@logistics/contracts";
import { AppError } from "@logistics/contracts";
import { MdmRepository } from "../repository.ts";

const IdParams = z.object({ id: z.string().uuid() });
const PackageIdParams = z.object({ packageId: z.string().uuid() });
const ContactIdParams = z.object({ contactId: z.string().uuid() });
const AreaIdParams = z.object({ areaId: z.string().uuid() });
const AttachmentIdParams = z.object({ attachmentId: z.string().uuid() });

export function lookupId(params: unknown): string | null {
  const result = IdParams.safeParse(params);
  return result.success ? result.data.id : null;
}

export function parsePackageId(params: unknown): string {
  const result = PackageIdParams.safeParse(params);
  if (!result.success) {
    throw new AppError("VALIDATION_FAILED", "invalid path parameters", result.error.issues);
  }
  return result.data.packageId;
}

export function parseContactId(params: unknown): string {
  const result = ContactIdParams.safeParse(params);
  if (!result.success) {
    throw new AppError("VALIDATION_FAILED", "invalid path parameters", result.error.issues);
  }
  return result.data.contactId;
}

export function parseAreaId(params: unknown): string {
  const result = AreaIdParams.safeParse(params);
  if (!result.success) {
    throw new AppError("VALIDATION_FAILED", "invalid path parameters", result.error.issues);
  }
  return result.data.areaId;
}

export function parseAttachmentId(params: unknown): string {
  const result = AttachmentIdParams.safeParse(params);
  if (!result.success) {
    throw new AppError("VALIDATION_FAILED", "invalid path parameters", result.error.issues);
  }
  return result.data.attachmentId;
}

export function uniqueViolationConstraint(error: unknown): string | undefined {
  if (typeof error !== "object" || error === null) return undefined;
  const candidate = error as { code?: string; constraint?: string };
  return candidate.code === "23505" ? candidate.constraint : undefined;
}

export function assertValidityWindow(
  validFrom: string | null | undefined,
  validTo: string | null | undefined,
): void {
  if (validFrom && validTo && validFrom > validTo) {
    throw new AppError("VALIDATION_FAILED", "validFrom must not be after validTo");
  }
}

export async function ensureActiveCarrier(
  repository: MdmRepository,
  tenantId: string,
  carrierId: string,
): Promise<void> {
  const carrier = await repository.getCarrier(tenantId, carrierId);
  if (!carrier) throw new AppError("NOT_FOUND", "carrier not found");
  if (!carrier.active) throw new AppError("UNPROCESSABLE", "carrier is archived");
}

export async function ensureCarrierExists(
  repository: MdmRepository,
  tenantId: string,
  carrierId: string,
): Promise<void> {
  const carrier = await repository.getCarrier(tenantId, carrierId);
  if (!carrier) throw new AppError("NOT_FOUND", "carrier not found");
}

export async function ensureAddressOwner(
  repository: MdmRepository,
  tenantId: string,
  ownerType: "customer" | "warehouse",
  ownerId: string,
): Promise<void> {
  if (ownerType === "customer") {
    if (!(await repository.getCustomer(tenantId, ownerId))) {
      throw new AppError("NOT_FOUND", "customer not found");
    }
    return;
  }
  if (!(await repository.getWarehouse(tenantId, ownerId))) {
    throw new AppError("NOT_FOUND", "warehouse not found");
  }
}

export async function ensureItemExists(
  repository: MdmRepository,
  tenantId: string,
  itemId: string,
): Promise<void> {
  if (!(await repository.getItem(tenantId, itemId))) {
    throw new AppError("NOT_FOUND", "item not found");
  }
}

export async function ensureCustomerExists(
  repository: MdmRepository,
  tenantId: string,
  customerId: string,
): Promise<void> {
  if (!(await repository.getCustomer(tenantId, customerId))) {
    throw new AppError("NOT_FOUND", "customer not found");
  }
}

export function packageConflict(error: unknown): AppError | undefined {
  const constraint = uniqueViolationConstraint(error);
  if (!constraint) return undefined;
  if (constraint.includes("one_default")) {
    return new AppError("CONFLICT", "another package is already the default");
  }
  return new AppError("CONFLICT", "package unit already exists for this item");
}

export function businessDateOf(clock: Clock): string {
  return clock.now().toISOString().slice(0, 10);
}
