import { AGENT_SESSION_SYNC_SCHEMA_VERSION } from "../../agent-sync/agent-session-sync-contract.js";
import type {
  DerivedProjectionValidation,
  DerivedProjectionValidator,
} from "../../database/derived-projection-promotion.js";
import {
  type DerivedProjectionRevisionComponent,
  formatDerivedProjectionRevision,
  ProjectionTarget,
} from "../../database/derived-projection-revision.js";
import { effectiveParsePolicy } from "../../parse-policy/effective-parse-policy.js";
import type { ParsePolicy } from "../../parse-policy/parse-policy.js";
import { ACTIVITY_CLASSIFIER_VERSION } from "../parsing/activity-segment-classifier.js";
import { EXTRACTOR_VERSION } from "../parsing/artifact-ref-extractor-version.js";
import type { NormalizedSession } from "../types.js";
import { dataRevisionFor } from "./data-revision.js";
import { normalizedSessionSchema } from "./historical-parse-worker-session-schema.js";

const MAX_QUOTED_VALIDATION_ISSUES = 3;

export function sessionProjectionRevisionComponents(
  parsePolicy: ParsePolicy = effectiveParsePolicy()
): DerivedProjectionRevisionComponent[] {
  return [
    { name: "data", version: dataRevisionFor(parsePolicy) },
    { name: "classifier", version: ACTIVITY_CLASSIFIER_VERSION },
    { name: "extractor", version: EXTRACTOR_VERSION },
    { name: "schema", version: AGENT_SESSION_SYNC_SCHEMA_VERSION },
  ];
}

export function currentSessionProjectionRevision(
  parsePolicy: ParsePolicy = effectiveParsePolicy()
): string | null {
  return formatDerivedProjectionRevision(
    sessionProjectionRevisionComponents(parsePolicy)
  );
}

export const SESSION_PROJECTION_VALIDATORS: readonly DerivedProjectionValidator<NormalizedSession>[] =
  [
    {
      target: ProjectionTarget.Sessions,
      validate: validateNormalizedSessionCandidate,
    },
  ];

function validateNormalizedSessionCandidate(
  candidate: NormalizedSession
): DerivedProjectionValidation {
  const parsed = normalizedSessionSchema.safeParse(candidate);
  if (parsed.success) {
    return { valid: true };
  }
  const issues = parsed.error.issues
    .slice(0, MAX_QUOTED_VALIDATION_ISSUES)
    .map((issue) => `${issue.path.join(".") || "<root>"}: ${issue.message}`)
    .join("; ");
  const overflow = parsed.error.issues.length - MAX_QUOTED_VALIDATION_ISSUES;
  return {
    valid: false,
    reason: overflow > 0 ? `${issues} (+${overflow} more)` : issues,
  };
}
