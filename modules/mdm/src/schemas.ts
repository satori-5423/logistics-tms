import { z } from "zod";
import {
  DateOnlySchema, MoneySchema, PageQuerySchema, TimestampSchema,
} from "@logistics/contracts";

function hasAtLeastOneField(value: object): boolean {
  return Object.keys(value).length > 0;
}

const atLeastOneField = { message: "at least one field is required" };

const CalendarDateSchema = DateOnlySchema.refine((value) => {
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}, { message: "invalid calendar date" });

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

export type CreateCustomerInput = z.infer<typeof CreateCustomerInput>;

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

export const MergeCustomerInput = z
  .object({
    targetCustomerId: z.string().uuid(),
  })
  .strict();

export type MergeCustomerInput = z.infer<typeof MergeCustomerInput>;

/* --------------------------------------------------------------- warehouses */

export const CreateWarehouseInput = z
  .object({
    code: z.string().max(32).optional(),
    name: z.string().min(1).max(200),
    city: z.string().min(1).max(120),
    address: z.string().max(400).optional(),
  })
  .strict();

export type CreateWarehouseInput = z.infer<typeof CreateWarehouseInput>;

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

const HazardClassSchema = z.string().trim().min(1).max(20).nullable().optional();
const UnNumberSchema = z.string().trim().regex(/^UN\d{4}$/).nullable().optional();

export const CreateItemInput = z
  .object({
    sku: z.string().min(1).max(64),
    name: z.string().min(1).max(200),
    unit: z.string().max(20).optional(),
    weightKg: z.number().nonnegative().optional(),
    volumeM3: z.number().nonnegative().optional(),
    batchTracked: z.boolean().optional(),
    expiryTracked: z.boolean().optional(),
    dangerousGoods: z.boolean().optional(),
    hazardClass: HazardClassSchema,
    unNumber: UnNumberSchema,
  })
  .strict()
  .superRefine((value, ctx) => {
    if (!value.dangerousGoods) return;
    if (!value.hazardClass) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["hazardClass"],
        message: "hazardClass is required when dangerousGoods is true",
      });
    }
    if (!value.unNumber) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["unNumber"],
        message: "unNumber is required when dangerousGoods is true",
      });
    }
  });

export type CreateItemInput = z.infer<typeof CreateItemInput>;

export const UpdateItemInput = z
  .object({
    sku: z.string().min(1).max(64).optional(),
    name: z.string().min(1).max(200).optional(),
    unit: z.string().min(1).max(20).optional(),
    weightKg: z.number().nonnegative().optional(),
    volumeM3: z.number().nonnegative().optional(),
    batchTracked: z.boolean().optional(),
    expiryTracked: z.boolean().optional(),
    dangerousGoods: z.boolean().optional(),
    hazardClass: HazardClassSchema,
    unNumber: UnNumberSchema,
  })
  .strict()
  .refine(hasAtLeastOneField, atLeastOneField);

export type UpdateItemInput = z.infer<typeof UpdateItemInput>;

/* -------------------------------------------------------------- carrier rates */

const RateAmountSchema = MoneySchema.extend({
  amount: z.number().int().nonnegative(),
});

export const CarrierRateSchema = z.object({
  id: z.string().uuid(),
  carrierId: z.string().uuid(),
  carrierName: z.string(),
  originCity: z.string(),
  destinationCity: z.string(),
  serviceLevel: z.string(),
  transitDays: z.number().int().positive(),
  amount: RateAmountSchema,
  validFrom: DateOnlySchema.nullable(),
  validTo: DateOnlySchema.nullable(),
  active: z.boolean(),
  createdAt: TimestampSchema,
});

export type CarrierRate = z.infer<typeof CarrierRateSchema>;

export const CarrierRateListQuery = PageQuerySchema.extend({
  carrierId: z.string().uuid().optional(),
  originCity: z.string().trim().min(1).max(120).optional(),
  destinationCity: z.string().trim().min(1).max(120).optional(),
  serviceLevel: z.string().trim().min(1).max(40).optional(),
  validFrom: DateOnlySchema.optional(),
  validTo: DateOnlySchema.optional(),
  active: z.enum(["true", "false"]).optional(),
});

export type CarrierRateListQuery = z.infer<typeof CarrierRateListQuery>;

export interface CarrierRateFilters {
  page: number;
  pageSize: number;
  carrierId?: string;
  originCity?: string;
  destinationCity?: string;
  serviceLevel?: string;
  validFrom?: string;
  validTo?: string;
  active?: boolean;
}

export const CreateCarrierRateInput = z
  .object({
    carrierId: z.string().uuid(),
    originCity: z.string().min(1).max(120),
    destinationCity: z.string().min(1).max(120),
    serviceLevel: z.string().min(1).max(40).optional(),
    transitDays: z.number().int().positive().optional(),
    amount: RateAmountSchema,
    validFrom: DateOnlySchema.optional(),
    validTo: DateOnlySchema.optional(),
  })
  .strict();

export type CreateCarrierRateInput = z.infer<typeof CreateCarrierRateInput>;

export const UpdateCarrierRateInput = z
  .object({
    carrierId: z.string().uuid().optional(),
    originCity: z.string().min(1).max(120).optional(),
    destinationCity: z.string().min(1).max(120).optional(),
    serviceLevel: z.string().min(1).max(40).optional(),
    transitDays: z.number().int().positive().optional(),
    amount: RateAmountSchema.optional(),
    validFrom: DateOnlySchema.nullable().optional(),
    validTo: DateOnlySchema.nullable().optional(),
  })
  .strict()
  .refine(hasAtLeastOneField, atLeastOneField);

export type UpdateCarrierRateInput = z.infer<typeof UpdateCarrierRateInput>;

/* ---------------------------------------------------------- carrier contracts */

export const CarrierContractSchema = z.object({
  id: z.string().uuid(),
  carrierId: z.string().uuid(),
  carrierName: z.string(),
  contractNo: z.string(),
  validFrom: DateOnlySchema,
  validTo: DateOnlySchema,
  notes: z.string().nullable(),
  archivedAt: TimestampSchema.nullable(),
  createdAt: TimestampSchema,
});

export type CarrierContract = z.infer<typeof CarrierContractSchema>;

export const CarrierContractListQuery = z.object({
  carrierId: z.string().uuid().optional(),
  active: z.enum(["true", "false"]).optional(),
});

export type CarrierContractListQuery = z.infer<typeof CarrierContractListQuery>;

export interface CarrierContractFilters {
  carrierId?: string;
  active?: boolean;
}

export const CreateCarrierContractInput = z
  .object({
    carrierId: z.string().uuid(),
    contractNo: z.string().trim().min(1).max(64),
    validFrom: CalendarDateSchema,
    validTo: CalendarDateSchema,
    notes: z.string().max(2000).optional(),
  })
  .strict();

export type CreateCarrierContractInput = z.infer<typeof CreateCarrierContractInput>;

/* --------------------------------------------------------------- address book */

export const AddressOwnerTypeSchema = z.enum(["customer", "warehouse"]);
export type AddressOwnerType = z.infer<typeof AddressOwnerTypeSchema>;

export const AddressSchema = z.object({
  id: z.string().uuid(),
  ownerType: AddressOwnerTypeSchema,
  ownerId: z.string().uuid(),
  label: z.string(),
  line1: z.string(),
  line2: z.string().nullable(),
  city: z.string(),
  postalCode: z.string().nullable(),
  country: z.string(),
  latitude: z.number().nullable(),
  longitude: z.number().nullable(),
  createdAt: TimestampSchema,
});

export type Address = z.infer<typeof AddressSchema>;

export const AddressListQuery = z.object({
  ownerType: AddressOwnerTypeSchema.optional(),
  ownerId: z.string().uuid().optional(),
});

export type AddressListQuery = z.infer<typeof AddressListQuery>;

export interface AddressFilters {
  ownerType?: AddressOwnerType;
  ownerId?: string;
}

export const CreateAddressInput = z
  .object({
    ownerType: AddressOwnerTypeSchema,
    ownerId: z.string().uuid(),
    label: z.string().trim().min(1).max(80),
    line1: z.string().trim().min(1).max(200),
    line2: z.string().trim().max(200).nullable().optional(),
    city: z.string().trim().min(1).max(120),
    postalCode: z.string().trim().max(20).nullable().optional(),
    country: z.string().trim().min(1).max(80),
    latitude: z.number().min(-90).max(90).nullable().optional(),
    longitude: z.number().min(-180).max(180).nullable().optional(),
  })
  .strict();

export type CreateAddressInput = z.infer<typeof CreateAddressInput>;

export const CreateCustomerAddressInput = CreateAddressInput.omit({
  ownerType: true,
  ownerId: true,
}).strict();

export type CreateCustomerAddressInput = z.infer<typeof CreateCustomerAddressInput>;

export const UpdateAddressInput = z
  .object({
    label: z.string().trim().min(1).max(80).optional(),
    line1: z.string().trim().min(1).max(200).optional(),
    line2: z.string().trim().max(200).nullable().optional(),
    city: z.string().trim().min(1).max(120).optional(),
    postalCode: z.string().trim().max(20).nullable().optional(),
    country: z.string().trim().min(1).max(80).optional(),
    latitude: z.number().min(-90).max(90).nullable().optional(),
    longitude: z.number().min(-180).max(180).nullable().optional(),
  })
  .strict()
  .refine(hasAtLeastOneField, atLeastOneField);

export type UpdateAddressInput = z.infer<typeof UpdateAddressInput>;

/* ------------------------------------------------------------- vehicle types */

export const VehicleTypeSchema = z.object({
  id: z.string().uuid(),
  code: z.string(),
  name: z.string(),
  maxWeightKg: z.number().positive(),
  maxVolumeM3: z.number().positive(),
  active: z.boolean(),
  createdAt: TimestampSchema,
});

export type VehicleType = z.infer<typeof VehicleTypeSchema>;

export const VehicleTypeListQuery = z.object({
  active: z.enum(["true", "false"]).optional(),
});

export type VehicleTypeListQuery = z.infer<typeof VehicleTypeListQuery>;

export interface VehicleTypeFilters {
  active?: boolean;
}

export const CreateVehicleTypeInput = z
  .object({
    code: z.string().trim().min(1).max(32),
    name: z.string().trim().min(1).max(120),
    maxWeightKg: z.number().positive(),
    maxVolumeM3: z.number().positive(),
  })
  .strict();

export type CreateVehicleTypeInput = z.infer<typeof CreateVehicleTypeInput>;

export const UpdateVehicleTypeInput = z
  .object({
    code: z.string().trim().min(1).max(32).optional(),
    name: z.string().trim().min(1).max(120).optional(),
    maxWeightKg: z.number().positive().optional(),
    maxVolumeM3: z.number().positive().optional(),
  })
  .strict()
  .refine(hasAtLeastOneField, atLeastOneField);

export type UpdateVehicleTypeInput = z.infer<typeof UpdateVehicleTypeInput>;

/* -------------------------------------------------------------------- drivers */

export const DriverSchema = z.object({
  id: z.string().uuid(),
  code: z.string(),
  name: z.string(),
  phone: z.string().nullable(),
  licenseNo: z.string(),
  licenseExpiresOn: DateOnlySchema,
  active: z.boolean(),
  createdAt: TimestampSchema,
});

export type Driver = z.infer<typeof DriverSchema>;

export const DriverListQuery = z.object({
  active: z.enum(["true", "false"]).optional(),
  expiringBefore: CalendarDateSchema.optional(),
});

export type DriverListQuery = z.infer<typeof DriverListQuery>;

export interface DriverFilters {
  active?: boolean;
  expiringBefore?: string;
}

export const CreateDriverInput = z
  .object({
    code: z.string().trim().min(1).max(32),
    name: z.string().trim().min(1).max(120),
    phone: z.string().trim().max(40).nullable().optional(),
    licenseNo: z.string().trim().min(1).max(64),
    licenseExpiresOn: CalendarDateSchema,
  })
  .strict();

export type CreateDriverInput = z.infer<typeof CreateDriverInput>;

export const UpdateDriverInput = z
  .object({
    code: z.string().trim().min(1).max(32).optional(),
    name: z.string().trim().min(1).max(120).optional(),
    phone: z.string().trim().max(40).nullable().optional(),
    licenseNo: z.string().trim().min(1).max(64).optional(),
    licenseExpiresOn: CalendarDateSchema.optional(),
  })
  .strict()
  .refine(hasAtLeastOneField, atLeastOneField);

export type UpdateDriverInput = z.infer<typeof UpdateDriverInput>;

/* ------------------------------------------------------------- item packages */

export const ItemPackageSchema = z.object({
  id: z.string().uuid(),
  itemId: z.string().uuid(),
  unit: z.string(),
  factor: z.number().positive(),
  barcode: z.string().nullable(),
  isDefault: z.boolean(),
  createdAt: TimestampSchema,
});

export type ItemPackage = z.infer<typeof ItemPackageSchema>;

export const CreateItemPackageInput = z
  .object({
    unit: z.string().trim().min(1).max(20),
    factor: z.number().positive(),
    barcode: z.string().trim().max(64).nullable().optional(),
    isDefault: z.boolean().optional(),
  })
  .strict();

export type CreateItemPackageInput = z.infer<typeof CreateItemPackageInput>;

export const UpdateItemPackageInput = z
  .object({
    unit: z.string().trim().min(1).max(20).optional(),
    factor: z.number().positive().optional(),
    barcode: z.string().trim().max(64).nullable().optional(),
    isDefault: z.boolean().optional(),
  })
  .strict()
  .refine(hasAtLeastOneField, atLeastOneField);

export type UpdateItemPackageInput = z.infer<typeof UpdateItemPackageInput>;

/* -------------------------------------------------- carrier qualifications */

export const CarrierQualificationTypeSchema = z.enum([
  "LICENSE", "INSURANCE", "CERTIFICATE", "HAZMAT",
]);
export type CarrierQualificationType = z.infer<typeof CarrierQualificationTypeSchema>;

export const CarrierQualificationSchema = z.object({
  id: z.string().uuid(),
  carrierId: z.string().uuid(),
  carrierName: z.string(),
  type: CarrierQualificationTypeSchema,
  referenceNo: z.string(),
  validFrom: DateOnlySchema,
  validTo: DateOnlySchema,
  notes: z.string().nullable(),
  archivedAt: TimestampSchema.nullable(),
  createdAt: TimestampSchema,
});

export type CarrierQualification = z.infer<typeof CarrierQualificationSchema>;

export const CarrierQualificationListQuery = z.object({
  carrierId: z.string().uuid().optional(),
  active: z.enum(["true", "false"]).optional(),
});

export type CarrierQualificationListQuery = z.infer<typeof CarrierQualificationListQuery>;

export interface CarrierQualificationFilters {
  carrierId?: string;
  active?: boolean;
}

export const CreateCarrierQualificationInput = z
  .object({
    carrierId: z.string().uuid(),
    type: CarrierQualificationTypeSchema,
    referenceNo: z.string().trim().min(1).max(64),
    validFrom: CalendarDateSchema,
    validTo: CalendarDateSchema,
    notes: z.string().max(2000).nullable().optional(),
  })
  .strict();

export type CreateCarrierQualificationInput = z.infer<typeof CreateCarrierQualificationInput>;

/* ---------------------------------------------------------- customer contacts */

export const CustomerContactSchema = z.object({
  id: z.string().uuid(),
  customerId: z.string().uuid(),
  name: z.string(),
  email: z.string().nullable(),
  phone: z.string().nullable(),
  title: z.string().nullable(),
  isPrimary: z.boolean(),
  createdAt: TimestampSchema,
});

export type CustomerContact = z.infer<typeof CustomerContactSchema>;

export const CreateCustomerContactInput = z
  .object({
    name: z.string().trim().min(1).max(120),
    email: z.string().trim().email().max(200).nullable().optional(),
    phone: z.string().trim().max(40).nullable().optional(),
    title: z.string().trim().max(80).nullable().optional(),
    isPrimary: z.boolean().optional(),
  })
  .strict();

export type CreateCustomerContactInput = z.infer<typeof CreateCustomerContactInput>;

export const UpdateCustomerContactInput = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    email: z.string().trim().email().max(200).nullable().optional(),
    phone: z.string().trim().max(40).nullable().optional(),
    title: z.string().trim().max(80).nullable().optional(),
    isPrimary: z.boolean().optional(),
  })
  .strict()
  .refine(hasAtLeastOneField, atLeastOneField);

export type UpdateCustomerContactInput = z.infer<typeof UpdateCustomerContactInput>;

/* --------------------------------------------------------------- service areas */

export const ServiceAreaSchema = z.object({
  id: z.string().uuid(),
  carrierId: z.string().uuid(),
  city: z.string(),
  region: z.string(),
  radiusKm: z.number().positive(),
  active: z.boolean(),
  createdAt: TimestampSchema,
});

export type ServiceArea = z.infer<typeof ServiceAreaSchema>;

export const ServiceAreaListQuery = z.object({
  active: z.enum(["true", "false"]).optional(),
});

export type ServiceAreaListQuery = z.infer<typeof ServiceAreaListQuery>;

export interface ServiceAreaFilters {
  active?: boolean;
}

export const CreateServiceAreaInput = z
  .object({
    city: z.string().trim().min(1).max(120),
    region: z.string().trim().min(1).max(120),
    radiusKm: z.number().positive(),
    active: z.boolean().optional(),
  })
  .strict();

export type CreateServiceAreaInput = z.infer<typeof CreateServiceAreaInput>;

export const UpdateServiceAreaInput = z
  .object({
    city: z.string().trim().min(1).max(120).optional(),
    region: z.string().trim().min(1).max(120).optional(),
    radiusKm: z.number().positive().optional(),
    active: z.boolean().optional(),
  })
  .strict()
  .refine(hasAtLeastOneField, atLeastOneField);

export type UpdateServiceAreaInput = z.infer<typeof UpdateServiceAreaInput>;

/* -------------------------------------------------------------------- holidays */

export const HolidaySchema = z.object({
  id: z.string().uuid(),
  region: z.string(),
  date: DateOnlySchema,
  name: z.string(),
  createdAt: TimestampSchema,
});

export type Holiday = z.infer<typeof HolidaySchema>;

export const HolidayListQuery = z.object({
  region: z.string().trim().min(1).max(80).optional(),
  from: CalendarDateSchema.optional(),
  to: CalendarDateSchema.optional(),
});

export type HolidayListQuery = z.infer<typeof HolidayListQuery>;

export interface HolidayFilters {
  region?: string;
  from?: string;
  to?: string;
}

export const CreateHolidayInput = z
  .object({
    region: z.string().trim().min(1).max(80),
    date: CalendarDateSchema,
    name: z.string().trim().min(1).max(120),
  })
  .strict();

export type CreateHolidayInput = z.infer<typeof CreateHolidayInput>;

export const UpdateHolidayInput = z
  .object({
    region: z.string().trim().min(1).max(80).optional(),
    date: CalendarDateSchema.optional(),
    name: z.string().trim().min(1).max(120).optional(),
  })
  .strict()
  .refine(hasAtLeastOneField, atLeastOneField);

export type UpdateHolidayInput = z.infer<typeof UpdateHolidayInput>;

/* ------------------------------------------------------------ item attachments */

export const ItemAttachmentKindSchema = z.enum(["IMAGE", "SPEC", "OTHER"]);
export type ItemAttachmentKind = z.infer<typeof ItemAttachmentKindSchema>;

export const ItemAttachmentSchema = z.object({
  id: z.string().uuid(),
  itemId: z.string().uuid(),
  fileId: z.string().uuid(),
  kind: ItemAttachmentKindSchema,
  createdAt: TimestampSchema,
});

export type ItemAttachment = z.infer<typeof ItemAttachmentSchema>;

export const CreateItemAttachmentInput = z
  .object({
    fileId: z.string().uuid(),
    kind: ItemAttachmentKindSchema.optional(),
  })
  .strict();

export type CreateItemAttachmentInput = z.infer<typeof CreateItemAttachmentInput>;

/* ------------------------------------------------------- customer credit limit */

export const CustomerCreditLimitSchema = z.object({
  creditLimit: z
    .number()
    .int()
    .nonnegative()
    .max(Number.MAX_SAFE_INTEGER)
    .nullable(),
  currency: z.string().regex(/^[A-Z]{3}$/),
});

export type CustomerCreditLimit = z.infer<typeof CustomerCreditLimitSchema>;

export const UpdateCustomerCreditLimitInput = z
  .object({
    creditLimit: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER)
      .nullable(),
    currency: z.string().regex(/^[A-Z]{3}$/).optional(),
  })
  .strict();

export type UpdateCustomerCreditLimitInput = z.infer<typeof UpdateCustomerCreditLimitInput>;

/* ----------------------------------------------------------- change requests */

export const ChangeRequestEntityTypeSchema = z.enum(["customer", "item", "carrier"]);
export type ChangeRequestEntityType = z.infer<typeof ChangeRequestEntityTypeSchema>;

export const ChangeRequestStatusSchema = z.enum(["PENDING", "APPROVED", "REJECTED"]);
export type ChangeRequestStatus = z.infer<typeof ChangeRequestStatusSchema>;

export const ChangeRequestSchema = z.object({
  id: z.string().uuid(),
  entityType: ChangeRequestEntityTypeSchema,
  entityId: z.string().uuid(),
  changes: z.record(z.string(), z.unknown()),
  status: ChangeRequestStatusSchema,
  proposedBy: z.string().uuid(),
  reviewedBy: z.string().uuid().nullable(),
  reviewNote: z.string().nullable(),
  createdAt: TimestampSchema,
  reviewedAt: TimestampSchema.nullable(),
});

export type ChangeRequest = z.infer<typeof ChangeRequestSchema>;

const CustomerChangeRequestChanges = UpdateCustomerInput.refine(
  (value) => !("code" in value),
  "field code is not allowed in change requests",
);
const ItemChangeRequestChanges = UpdateItemInput.refine(
  (value) => !("sku" in value),
  "field sku is not allowed in change requests",
);
const CarrierChangeRequestChanges = UpdateCarrierInput.refine(
  (value) => !("code" in value),
  "field code is not allowed in change requests",
);

export const CreateChangeRequestInput = z.discriminatedUnion("entityType", [
  z
    .object({
      entityType: z.literal("customer"),
      entityId: z.string().uuid(),
      changes: CustomerChangeRequestChanges,
    })
    .strict(),
  z
    .object({
      entityType: z.literal("item"),
      entityId: z.string().uuid(),
      changes: ItemChangeRequestChanges,
    })
    .strict(),
  z
    .object({
      entityType: z.literal("carrier"),
      entityId: z.string().uuid(),
      changes: CarrierChangeRequestChanges,
    })
    .strict(),
]);

export type CreateChangeRequestInput = z.infer<typeof CreateChangeRequestInput>;

export const ChangeRequestListQuery = z.object({
  status: ChangeRequestStatusSchema.optional(),
});

export type ChangeRequestListQuery = z.infer<typeof ChangeRequestListQuery>;

export const RejectChangeRequestInput = z
  .object({
    note: z.string().trim().max(2000).nullable().optional(),
  })
  .strict();

export type RejectChangeRequestInput = z.infer<typeof RejectChangeRequestInput>;

/* ----------------------------------------------------------- driver schedules */

export const DriverScheduleSchema = z.object({
  id: z.string().uuid(),
  driverId: z.string().uuid(),
  startsAt: TimestampSchema,
  endsAt: TimestampSchema,
  note: z.string().nullable(),
  createdBy: z.string().uuid(),
  createdAt: TimestampSchema,
  updatedAt: TimestampSchema,
});

export type DriverSchedule = z.infer<typeof DriverScheduleSchema>;

export const DriverScheduleListQuery = z.object({
  driverId: z.string().uuid().optional(),
  from: TimestampSchema.optional(),
  to: TimestampSchema.optional(),
});

export type DriverScheduleListQuery = z.infer<typeof DriverScheduleListQuery>;

export interface DriverScheduleFilters {
  driverId?: string;
  from?: string;
  to?: string;
}

export const CreateDriverScheduleInput = z
  .object({
    driverId: z.string().uuid(),
    startsAt: TimestampSchema,
    endsAt: TimestampSchema,
    note: z.string().max(200).nullable().optional(),
  })
  .strict()
  .superRefine((value, ctx) => {
    if (new Date(value.endsAt).getTime() <= new Date(value.startsAt).getTime()) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["endsAt"],
        message: "endsAt must be after startsAt",
      });
    }
  });

export type CreateDriverScheduleInput = z.infer<typeof CreateDriverScheduleInput>;

export const UpdateDriverScheduleInput = z
  .object({
    startsAt: TimestampSchema.optional(),
    endsAt: TimestampSchema.optional(),
    note: z.string().max(200).nullable().optional(),
  })
  .strict()
  .refine(hasAtLeastOneField, atLeastOneField);

export type UpdateDriverScheduleInput = z.infer<typeof UpdateDriverScheduleInput>;

/* ------------------------------------------------ customer as-of query (SCD2) */

export const CustomerAsOfQuery = z.object({
  asOf: CalendarDateSchema.optional(),
});

export type CustomerAsOfQuery = z.infer<typeof CustomerAsOfQuery>;
