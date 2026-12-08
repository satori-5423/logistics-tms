import { z } from "zod";

function hasAtLeastOneField(value: object): boolean {
  return Object.keys(value).length > 0;
}

const atLeastOneField = { message: "at least one field is required" };

/* ---------------------------------------------------------------- customers */

export const CreateCustomerInput = z
  .object({
    code: z.string().max(32).optional(),
    name: z.string().min(1).max(200),
    contactName: z.string().max(120).optional(),
    contactPhone: z.string().max(60).optional(),
    email: z.string().email().max(200).optional(),
    city: z.string().max(120).optional(),
  })
  .strict();

export const UpdateCustomerInput = z
  .object({
    code: z.string().max(32).optional(),
    name: z.string().min(1).max(200).optional(),
    contactName: z.string().max(120).nullable().optional(),
    contactPhone: z.string().max(60).nullable().optional(),
    email: z.string().email().max(200).nullable().optional(),
    city: z.string().max(120).nullable().optional(),
  })
  .strict()
  .refine(hasAtLeastOneField, atLeastOneField);

export type UpdateCustomerInput = z.infer<typeof UpdateCustomerInput>;

/* --------------------------------------------------------------- warehouses */

export const CreateWarehouseInput = z
  .object({
    code: z.string().max(32).optional(),
    name: z.string().min(1).max(200),
    city: z.string().min(1).max(120),
    address: z.string().max(400).optional(),
  })
  .strict();

export const UpdateWarehouseInput = z
  .object({
    code: z.string().max(32).optional(),
    name: z.string().min(1).max(200).optional(),
    city: z.string().min(1).max(120).optional(),
    address: z.string().max(400).nullable().optional(),
  })
  .strict()
  .refine(hasAtLeastOneField, atLeastOneField);

export type UpdateWarehouseInput = z.infer<typeof UpdateWarehouseInput>;

/* ----------------------------------------------------------------- carriers */

export const CreateCarrierInput = z
  .object({
    code: z.string().max(32).optional(),
    name: z.string().min(1).max(200),
    serviceLevel: z.string().max(40).optional(),
  })
  .strict();

export const UpdateCarrierInput = z
  .object({
    code: z.string().max(32).optional(),
    name: z.string().min(1).max(200).optional(),
    serviceLevel: z.string().min(1).max(40).optional(),
  })
  .strict()
  .refine(hasAtLeastOneField, atLeastOneField);

export type UpdateCarrierInput = z.infer<typeof UpdateCarrierInput>;

/* -------------------------------------------------------------------- items */

export const CreateItemInput = z
  .object({
    sku: z.string().min(1).max(64),
    name: z.string().min(1).max(200),
    unit: z.string().max(20).optional(),
    weightKg: z.number().nonnegative().optional(),
    volumeM3: z.number().nonnegative().optional(),
    batchTracked: z.boolean().optional(),
    expiryTracked: z.boolean().optional(),
  })
  .strict();

export const UpdateItemInput = z
  .object({
    sku: z.string().min(1).max(64).optional(),
    name: z.string().min(1).max(200).optional(),
    unit: z.string().min(1).max(20).optional(),
    weightKg: z.number().nonnegative().optional(),
    volumeM3: z.number().nonnegative().optional(),
    batchTracked: z.boolean().optional(),
    expiryTracked: z.boolean().optional(),
  })
  .strict()
  .refine(hasAtLeastOneField, atLeastOneField);

export type UpdateItemInput = z.infer<typeof UpdateItemInput>;
