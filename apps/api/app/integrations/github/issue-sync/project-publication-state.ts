import {
  gitHubProjectCommandSchema,
  gitHubProjectFieldValueSchema,
} from "@repo/api/src/types/github-issue-sync";
import { ProjectStatus } from "@repo/api/src/types/project";
import { type GitHubSyncRequest, withDb } from "@repo/database";
import {
  gitHubIssueProjectDetailSchema,
  gitHubProjectFieldInventorySchema,
} from "@repo/github/issue-projects";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import { z } from "zod";
import { jsonObjectSchema } from "@/lib/json-schema";
import { checkpointClaim, claimLeaseFence } from "./claim-fence";
import { retryProviderFailure } from "./provider-failure-retry";
import { githubSyncRequestQueue } from "./request-queue";
import { GitHubSyncRequestReason } from "./sync-request-reasons";

const nativeFieldsSchema = z.object({
  name: z.string(),
  description: z.string(),
  status: z.enum(ProjectStatus),
});
export const progressSchema = z.object({
  membershipAfter: z.string().optional(),
  membershipComplete: z.boolean().default(false),
  membershipItemId: z.string().optional(),
  awaitingObservation: z.boolean().default(false),
  inventory: gitHubIssueProjectDetailSchema.optional(),
  fieldInventory: gitHubProjectFieldInventorySchema.optional(),
  fieldsAfter: z.string().optional(),
  itemsAfter: z.string().optional(),
  values: z
    .array(gitHubIssueProjectDetailSchema.shape.fields.shape.nodes.element)
    .default([]),
  valuesAfter: z.string().optional(),
  valuesComplete: z.boolean().default(false),
  createAfter: z.string().optional(),
  createAttempted: z.boolean().default(false),
  createdFieldId: z.string().optional(),
});
export const projectPublicationSchema = z
  .object({
    projectId: z.uuid().optional(),
    command: gitHubProjectCommandSchema.optional(),
    baseValue: gitHubProjectFieldValueSchema.nullable().optional(),
    identityMarker: z.string().optional(),
    desired: nativeFieldsSchema,
    base: jsonObjectSchema,
    progress: progressSchema.default({
      membershipComplete: false,
      awaitingObservation: false,
      values: [],
      valuesComplete: false,
      createAttempted: false,
    }),
  })
  .refine((input) => Boolean(input.projectId || input.command));
export type Publication = z.infer<typeof projectPublicationSchema>;

export async function retryCreationObservation(
  claim: GitHubSyncRequest,
  input: Publication
) {
  input.progress.createAfter = undefined;
  invalidateInventories(input);
  await checkpoint(claim, input);
  await retry(
    claim,
    GitHubSyncRequestReason.ProjectCreationOutcomeUnconfirmed,
    30
  );
}

export function checkpoint(
  claim: GitHubSyncRequest,
  input: Publication,
  keepClaim = false
) {
  return withDb((db) =>
    checkpointClaim(db, claim, claimLeaseFence, input, keepClaim)
  );
}

export const retry = githubSyncRequestQueue.reschedule;

export async function retryFailure(
  claim: GitHubSyncRequest,
  result: { status: string; retryAfterSeconds?: number | null },
  creation?: Publication
) {
  if (
    creation &&
    (result.status === GitHubProviderResultStatus.ProviderRateLimit ||
      result.status === GitHubProviderResultStatus.ProviderPermissionFiltered)
  ) {
    creation.progress.createAttempted = false;
    creation.progress.createAfter = undefined;
    creation.progress.inventory = undefined;
    await checkpoint(claim, creation);
  }
  await retryProviderFailure(claim, result);
}

export async function beginMutation(
  claim: GitHubSyncRequest,
  input: Publication
) {
  if (!(await githubSyncRequestQueue.refreshBeforeWrite(claim))) {
    return false;
  }
  resetObservation(input);
  return checkpoint(claim, input, true);
}

export async function awaitMutationObservation(
  claim: GitHubSyncRequest,
  input: Publication
) {
  input.progress.awaitingObservation = true;
  await checkpoint(claim, input);
}
export async function deferUnobservedMutation(
  claim: GitHubSyncRequest,
  input: Publication
) {
  if (!input.progress.awaitingObservation) {
    return false;
  }
  resetObservation(input);
  if (await checkpoint(claim, input, true)) {
    await retry(claim, GitHubSyncRequestReason.ProviderWriteNotObserved, 5);
  }
  return true;
}

export function invalidateInventories(input: Publication) {
  input.progress.inventory = undefined;
  input.progress.fieldInventory = undefined;
  input.progress.fieldsAfter = undefined;
}

function resetObservation(input: Publication) {
  input.progress = progressSchema.parse({
    createAttempted: input.progress.createAttempted,
    createdFieldId: input.progress.createdFieldId,
  });
}
