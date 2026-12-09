import { z } from "zod";
import type { DesktopFeatureFlagAssignment } from "./desktop-feature-flags.ts";
import { FeatureAssignmentDelivery } from "./feature-assignment-delivery.ts";

const assignmentShape = {
  userId: z.string(),
  resolved: z.boolean(),
  flags: z.record(z.string(), z.boolean()),
  organizationEvaluated: z.array(z.string()).optional().catch(undefined),
} satisfies Record<keyof DesktopFeatureFlagAssignment, z.ZodTypeAny>;

const featureAssignmentSchema = z.object(assignmentShape);

export type FeatureAssignmentRead = {
  readonly delivery: FeatureAssignmentDelivery;
  readonly flags: Readonly<Record<string, boolean>>;
  readonly organizationEvaluated?: readonly string[];
};

const NO_FLAGS: Readonly<Record<string, boolean>> = Object.freeze({});

/**
 * Classify a payload that arrived over a boundary for `subject`.
 *
 * Four of the six fail-closed inputs are decided here — malformed, identity
 * mismatch, evaluation failure, and the absent payload a failed transport
 * produces. Timeout, offline, and missing-bridge are transport facts the caller
 * knows and this function never sees.
 *
 * @param subject the account the assignment was REQUESTED for. `null` means
 *   anonymous/pre-auth, where any subject the service evaluated for is
 *   acceptable — there is no account to mismatch against yet.
 */
export function readFeatureAssignment(
  payload: unknown,
  subject: string | null
): FeatureAssignmentRead {
  if (payload === null || payload === undefined) {
    return {
      delivery: FeatureAssignmentDelivery.EvaluationFailed,
      flags: NO_FLAGS,
    };
  }

  const parsed = featureAssignmentSchema.safeParse(payload);
  if (!parsed.success) {
    return { delivery: FeatureAssignmentDelivery.Malformed, flags: NO_FLAGS };
  }
  if (subject !== null && parsed.data.userId !== subject) {
    return {
      delivery: FeatureAssignmentDelivery.IdentityMismatch,
      flags: NO_FLAGS,
    };
  }
  if (!parsed.data.resolved) {
    return {
      delivery: FeatureAssignmentDelivery.EvaluationFailed,
      flags: NO_FLAGS,
    };
  }
  return {
    delivery: FeatureAssignmentDelivery.Assigned,
    flags: parsed.data.flags,
    ...(parsed.data.organizationEvaluated
      ? { organizationEvaluated: parsed.data.organizationEvaluated }
      : {}),
  };
}
