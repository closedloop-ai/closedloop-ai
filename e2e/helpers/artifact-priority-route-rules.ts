import {
  AGENT_SESSION_RETIRED_PATCH_KEYS,
  AGENT_SESSION_ROW_FIELD_EDIT,
  AgentSessionPatchField,
} from "@repo/api/src/types/artifact-row-field-edit.ts";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract.ts";
import {
  type BatchMutationResponse,
  batchItemApplied,
} from "@repo/api/src/types/batch-mutation-result.ts";
import { BatchMutationRoute } from "@repo/api/src/types/batch-mutation-routes.ts";
import { Priority } from "@repo/api/src/types/common.ts";
import { z } from "zod";

export function sessionPriorityWriteRefused(body: unknown): boolean {
  const parsed = SESSION_PRIORITY_BODY.safeParse(body);
  if (!parsed.success) {
    return true;
  }
  const keys = Object.keys(parsed.data);
  if (
    keys.some(
      (key) =>
        SESSION_UNWRITABLE_ROW_FIELDS.has(key) ||
        SESSION_MIXED_WITH_PRIORITY.has(key)
    )
  ) {
    return true;
  }
  const surface = knownSurface(parsed.data.surface);
  return surface !== undefined && !SESSION_PRIORITY_SURFACES.has(surface);
}

export function branchPriorityWriteRefused(body: unknown): boolean {
  const parsed = BRANCH_PRIORITY_BODY.safeParse(body);
  if (!parsed.success) {
    return true;
  }
  const surface = knownSurface(parsed.data.surface);
  return surface !== undefined && !BRANCH_PRIORITY_SURFACES.has(surface);
}

export const BATCH_PRIORITY_PATH = `${BatchMutationRoute.DocumentsUpdatePriority}/v2`;

export function batchPriorityAppliedAnswer(
  body: unknown
): BatchMutationResponse {
  const parsed = BATCH_PRIORITY_IDS.safeParse(body);
  return {
    results: (parsed.success ? parsed.data.documentIds : []).map((id) =>
      batchItemApplied(id)
    ),
    transactionId: "iss-14342-batch-priority",
  };
}

function knownSurface(value: unknown): string | undefined {
  const parsed = z.enum(ArtifactStatusEditSurface).safeParse(value);
  return parsed.success ? parsed.data : undefined;
}

const priorityValue = z.enum(Priority).nullable();

const SESSION_PRIORITY_BODY = z
  .object({
    priority: priorityValue,
    expectedPriority: priorityValue.optional(),
    surface: z.unknown().optional(),
  })
  .passthrough();

const SESSION_WRITABLE_FIELDS: ReadonlySet<string> = new Set(
  Object.values(AgentSessionPatchField)
);
const SESSION_UNWRITABLE_ROW_FIELDS: ReadonlySet<string> = new Set(
  [
    ...Object.keys(AGENT_SESSION_ROW_FIELD_EDIT),
    ...Object.keys(AGENT_SESSION_RETIRED_PATCH_KEYS),
  ].filter((key) => !SESSION_WRITABLE_FIELDS.has(key))
);

const SESSION_MIXED_WITH_PRIORITY: ReadonlySet<string> = new Set([
  AgentSessionPatchField.Name,
  AgentSessionPatchField.Status,
  AgentSessionPatchField.ProjectId,
  "expectedName",
  "expectedStatus",
  "expectedProjectId",
]);

const BRANCH_PRIORITY_BODY = z
  .object({
    priority: priorityValue,
    expectedPriority: priorityValue.optional(),
    surface: z.unknown().optional(),
  })
  .strict();

const SESSION_PRIORITY_SURFACES: ReadonlySet<string> = new Set([
  ArtifactStatusEditSurface.Detail,
  ArtifactStatusEditSurface.InlineCell,
]);

const BRANCH_PRIORITY_SURFACES: ReadonlySet<string> = new Set([
  ArtifactStatusEditSurface.Detail,
  ArtifactStatusEditSurface.InlineCell,
]);

const BATCH_PRIORITY_IDS = z.object({ documentIds: z.array(z.string()) });
