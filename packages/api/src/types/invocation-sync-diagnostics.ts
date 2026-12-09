import { SECRET_VALUE_REPLACE_PATTERN } from "@closedloop-ai/loops-api/secret-value-pattern";
import { z } from "zod";

export const invocationSyncDiagnosticIdSchema = z
  .string()
  .transform((value) => {
    if (
      value.length > 200 ||
      !diagnosticIdPattern.test(value) ||
      value.replace(SECRET_VALUE_REPLACE_PATTERN, "[redacted]") !== value
    ) {
      return "[redacted]";
    }
    return value;
  });

export const InvocationSyncParentStatus = {
  Pending: "pending",
  DeadLettered: "dead_lettered",
  Withheld: "withheld",
  Absent: "absent",
  Unknown: "unknown",
} as const;

const parentStatusSchema = z.string().transform((value) => {
  for (const status of Object.values(InvocationSyncParentStatus)) {
    if (value === status) {
      return status;
    }
  }
  return InvocationSyncParentStatus.Unknown;
});

export const invocationSyncParentSchema = z
  .object({
    externalSessionId: invocationSyncDiagnosticIdSchema,
    sessionPresent: z.boolean(),
    outboxStatus: parentStatusSchema,
    attemptCount: z
      .number()
      .int()
      .nonnegative()
      .max(Number.MAX_SAFE_INTEGER)
      .optional(),
    lastError: invocationSyncDiagnosticIdSchema.optional(),
    nextAttemptAt: z.iso.datetime().optional(),
    nextAttemptAtInvalid: z.boolean().optional(),
  })
  .strip();

export const invocationSyncMissingParentsSchema = z
  .object({
    computeTargetId: invocationSyncDiagnosticIdSchema,
    sessionSourceKey: invocationSyncDiagnosticIdSchema,
    observedAt: z.iso.datetime(),
    parentReadFailed: z.boolean().optional(),
    parts: z
      .array(
        z
          .object({
            externalSessionId: invocationSyncDiagnosticIdSchema,
            externalGenerationId: invocationSyncDiagnosticIdSchema,
            partIndex: z
              .number()
              .int()
              .nonnegative()
              .max(Number.MAX_SAFE_INTEGER),
            partHash: invocationSyncDiagnosticIdSchema,
            attemptCount: z
              .number()
              .int()
              .nonnegative()
              .max(Number.MAX_SAFE_INTEGER),
            permanentAttemptCount: z
              .number()
              .int()
              .nonnegative()
              .max(Number.MAX_SAFE_INTEGER),
            createdAt: z.iso.datetime().optional(),
            createdAtInvalid: z.boolean().optional(),
            parent: invocationSyncParentSchema.optional(),
          })
          .strip()
      )
      .min(1)
      .max(10),
  })
  .strip();

export type InvocationSyncParent = z.infer<typeof invocationSyncParentSchema>;
export type InvocationSyncMissingParents = z.infer<
  typeof invocationSyncMissingParentsSchema
>;

export const INVOCATION_SYNC_MISSING_PARENTS_CATEGORY =
  "sync.invocation.missing_parents";
const diagnosticIdPattern = /^[A-Za-z0-9_.:-]+$/;
