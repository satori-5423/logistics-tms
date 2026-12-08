import { z } from "zod";
import { CreateTrackingEventInputSchema, TimestampSchema } from "@logistics/contracts";

/**
 * Request validation that is private to the tracking module. Shared payloads
 * live in contracts; these are POD and exception endpoints that no other
 * module needs to call through a port yet.
 */

export const PodKindSchema = z.enum(["PHOTO", "SIGNATURE", "DOCUMENT"]);
export type PodKind = z.infer<typeof PodKindSchema>;

export const CreatePodQuerySchema = z.object({
  kind: PodKindSchema.default("PHOTO"),
  note: z.string().trim().max(1000).optional(),
  receivedBy: z.string().trim().max(120).optional(),
  capturedAt: TimestampSchema.optional(),
});
export type CreatePodQuery = z.infer<typeof CreatePodQuerySchema>;

export const PodPolicyInputSchema = z
  .object({
    requirePodOnDelivery: z.boolean(),
  })
  .strict();
export type PodPolicyInput = z.infer<typeof PodPolicyInputSchema>;

export const ExceptionStatusSchema = z.enum(["OPEN", "IN_PROGRESS", "RESOLVED"]);
export type ExceptionStatus = z.infer<typeof ExceptionStatusSchema>;

export const ExceptionResolutionSchema = z.enum(["RETURN", "CLAIM", "DELIVERED"]);
export type ExceptionResolution = z.infer<typeof ExceptionResolutionSchema>;

export const ExceptionActionSchema = z.enum(["REDELIVER", "RETURN", "CLAIM", "NOTE"]);
export type ExceptionAction = z.infer<typeof ExceptionActionSchema>;

export const ExceptionListQuerySchema = z.object({
  status: ExceptionStatusSchema.optional(),
  waybillNo: z.string().trim().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});
export type ExceptionListQuery = z.infer<typeof ExceptionListQuerySchema>;

export const RecordExceptionActionInputSchema = z
  .object({
    action: ExceptionActionSchema,
    note: z.string().trim().max(1000).optional(),
  })
  .strict();
export type RecordExceptionActionInput = z.infer<typeof RecordExceptionActionInputSchema>;

export const ClaimStatusSchema = z.enum(["NONE", "OPEN", "APPROVED", "REJECTED"]);
export type ClaimStatus = z.infer<typeof ClaimStatusSchema>;

/** NONE is the absence of a claim, so it can only be reached by not opening one. */
export const UpdateClaimInputSchema = z
  .object({
    status: z.enum(["OPEN", "APPROVED", "REJECTED"]),
    note: z.string().trim().max(1000).optional(),
  })
  .strict();
export type UpdateClaimInput = z.infer<typeof UpdateClaimInputSchema>;

/* ---------------------------------------------------------------- geofence */

export const CreateGeofenceInputSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    radiusM: z.number().positive().max(1_000_000),
  })
  .strict();
export type CreateGeofenceInput = z.infer<typeof CreateGeofenceInputSchema>;

export const CheckGeofencesInputSchema = z
  .object({
    waybillNo: z.string().trim().min(1).max(64),
    latitude: z.number().min(-90).max(90),
    longitude: z.number().min(-180).max(180),
    occurredAt: TimestampSchema.optional(),
  })
  .strict();
export type CheckGeofencesInput = z.infer<typeof CheckGeofencesInputSchema>;

export const GeofenceDirectionSchema = z.enum(["IN", "OUT"]);
export type GeofenceDirection = z.infer<typeof GeofenceDirectionSchema>;

/* -------------------------------------------------------- delivery attempts */

export const DeliveryAttemptOutcomeSchema = z.enum(["DELIVERED", "FAILED"]);
export type DeliveryAttemptOutcome = z.infer<typeof DeliveryAttemptOutcomeSchema>;

export const CreateDeliveryAttemptInputSchema = z
  .object({
    attemptedAt: TimestampSchema.optional(),
    outcome: DeliveryAttemptOutcomeSchema,
    reason: z.string().trim().max(500).optional(),
    note: z.string().trim().max(1000).optional(),
  })
  .strict();
export type CreateDeliveryAttemptInput = z.infer<typeof CreateDeliveryAttemptInputSchema>;

/* ------------------------------------------------------------------ alerts */

export const AlertQuerySchema = z.object({
  staleHours: z.coerce.number().min(1).max(720).default(24),
  dwellHours: z.coerce.number().min(1).max(720).default(12),
  asOf: TimestampSchema.optional(),
});
export type AlertQuery = z.infer<typeof AlertQuerySchema>;

export const AlertKindSchema = z.enum(["STALE", "DWELL"]);
export type AlertKind = z.infer<typeof AlertKindSchema>;

/* ------------------------------------------------------------- temperature */

export const TemperaturePolicyInputSchema = z
  .object({
    minC: z.number().min(-100).max(100),
    maxC: z.number().min(-100).max(100),
  })
  .strict()
  .refine((value) => value.minC < value.maxC, { message: "minC must be lower than maxC" });
export type TemperaturePolicyInput = z.infer<typeof TemperaturePolicyInputSchema>;

export const CreateTemperatureReadingInputSchema = z
  .object({
    celsius: z.number().min(-100).max(100),
    recordedAt: TimestampSchema.optional(),
    location: z.string().trim().max(200).optional(),
  })
  .strict();
export type CreateTemperatureReadingInput = z.infer<typeof CreateTemperatureReadingInputSchema>;

export const TemperatureAlertsQuerySchema = z.object({
  from: TimestampSchema.optional(),
  to: TimestampSchema.optional(),
});
export type TemperatureAlertsQuery = z.infer<typeof TemperatureAlertsQuerySchema>;

export const TemperatureDirectionSchema = z.enum(["HIGH", "LOW"]);
export type TemperatureDirection = z.infer<typeof TemperatureDirectionSchema>;

/* ------------------------------------------------------------------ driver */

/** Driver event bodies omit waybillNo; the path parameter is authoritative. */
export const DriverTrackingEventInputSchema = CreateTrackingEventInputSchema.omit({ waybillNo: true });
export type DriverTrackingEventInput = z.infer<typeof DriverTrackingEventInputSchema>;

/* ------------------------------------------------------------------ claims */

export const ClaimTypeSchema = z.enum(["DAMAGE", "LOSS", "DELAY", "OTHER"]);
export type ClaimType = z.infer<typeof ClaimTypeSchema>;

export const ClaimStateSchema = z.enum(["OPEN", "ACCEPTED", "REJECTED"]);
export type ClaimState = z.infer<typeof ClaimStateSchema>;

export const CreateClaimInputSchema = z
  .object({
    waybillNo: z.string().trim().min(1).max(64),
    type: ClaimTypeSchema,
    description: z.string().trim().min(1).max(2000),
    amount: z.number().int().nonnegative().optional(),
    currency: z.string().trim().toUpperCase().length(3).optional(),
  })
  .strict()
  .refine((value) => (value.amount === undefined) === (value.currency === undefined), {
    message: "amount and currency must be provided together",
  });
export type CreateClaimInput = z.infer<typeof CreateClaimInputSchema>;

export const ClaimListQuerySchema = z.object({
  status: ClaimStateSchema.optional(),
  waybillNo: z.string().trim().max(64).optional(),
});
export type ClaimListQuery = z.infer<typeof ClaimListQuerySchema>;

export const ResolveClaimInputSchema = z
  .object({
    status: z.enum(["ACCEPTED", "REJECTED"]),
    note: z.string().trim().max(1000).optional(),
  })
  .strict();
export type ResolveClaimInput = z.infer<typeof ResolveClaimInputSchema>;

/* ------------------------------------------------------- exception report */

function isValidBusinessDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

const BusinessDateSchema = z
  .string()
  .refine(isValidBusinessDate, { message: "invalid date, expected YYYY-MM-DD" });

export const ExceptionReportGroupBySchema = z.enum(["reason", "customer", "carrier"]);
export type ExceptionReportGroupBy = z.infer<typeof ExceptionReportGroupBySchema>;

export const ExceptionReportQuerySchema = z
  .object({
    groupBy: ExceptionReportGroupBySchema.default("reason"),
    from: BusinessDateSchema.optional(),
    to: BusinessDateSchema.optional(),
  })
  .refine((value) => !value.from || !value.to || value.from <= value.to, {
    message: "from must not be after to",
  });
export type ExceptionReportQuery = z.infer<typeof ExceptionReportQuerySchema>;
