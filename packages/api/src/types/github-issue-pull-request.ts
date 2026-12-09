import { z } from "zod";
import {
  BranchAssociatedPullRequestCompletenessReason,
  BranchAssociatedPullRequestCompletenessState,
  BranchAssociatedPullRequestProvenance,
  BranchAssociatedPullRequestSelectionReason,
} from "./branch-associated-pull-request.ts";
import { ReviewDecision } from "./branch-checks.ts";
import type { GitHubIssuePullRequestCandidates } from "./github-issue-sync.ts";
import { GitHubPRState } from "./github-status.ts";

export const gitHubIssuePullRequestCandidatesSchema: z.ZodType<GitHubIssuePullRequestCandidates> =
  z
    .object({
      collection: z.object({
        items: z.array(
          z.object({
            id: z.string().min(1),
            repositoryFullName: z.string().min(1),
            number: z.number().int().positive().safe(),
            title: z.string().nullable(),
            url: z.url().nullable(),
            state: z.enum(GitHubPRState),
            isDraft: z.boolean().nullable(),
            reviewDecision: z.enum(ReviewDecision).nullable(),
            openedAt: z.iso.datetime().nullable(),
            closedAt: z.iso.datetime().nullable(),
            mergedAt: z.iso.datetime().nullable(),
            lifecycleObserved: z.boolean().optional(),
          })
        ),
        selectedId: z.string().nullable(),
        selectionReason: z.enum(BranchAssociatedPullRequestSelectionReason),
        completeness: z.object({
          state: z.enum(BranchAssociatedPullRequestCompletenessState),
          reasons: z.array(
            z.enum(BranchAssociatedPullRequestCompletenessReason)
          ),
          provenance: z.enum(BranchAssociatedPullRequestProvenance),
        }),
      }),
      nativeIds: z.record(z.string(), z.uuid()),
      hasMore: z.boolean(),
      nextCursor: z.uuid().optional(),
    })
    .superRefine((value, context) => {
      if (value.hasMore && !value.nextCursor) {
        context.addIssue({
          code: "custom",
          path: ["nextCursor"],
          message: "A continuation requires its cursor",
        });
      }
      for (const item of value.collection.items) {
        if (!value.nativeIds[item.id]) {
          context.addIssue({
            code: "custom",
            path: ["nativeIds", item.id],
            message: "Candidate has no native identity",
          });
        }
      }
    });

export const gitHubIssuePullRequestQueuedSchema = z.literal(true);
