import { z } from "zod";

export const E2E_FEATURE_FLAG_ASSIGNMENT_ARG = "--e2e-feature-flag-assignment";

export const E2E_FEATURE_FLAG_ASSIGNMENT_FILE =
  "e2e-feature-flag-assignment.json";

export const e2eFeatureFlagAssignmentSeedSchema = z.object({
  flags: z.record(z.string(), z.boolean()),
});
