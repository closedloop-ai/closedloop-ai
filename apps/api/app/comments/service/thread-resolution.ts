import { ThreadStatus } from "@repo/api/src/types/comment";
import type { JsonObject } from "@repo/api/src/types/common";
import { Prisma, type TransactionClient, withDb } from "@repo/database";
import { z } from "zod";
import { emitThreadStatusChanged } from "@/app/notifications/thread-status-signal";
import { commentThreadMetadataObject } from "./comment-thread-metadata";

export const GitHubReviewThreadResolutionAttributionKind = {
  ConnectedUser: "connected_user",
  ExternalUnconnected: "external_unconnected",
  LegacyMissing: "legacy_missing",
} as const;

export type GitHubReviewThreadResolutionAttributionKind =
  (typeof GitHubReviewThreadResolutionAttributionKind)[keyof typeof GitHubReviewThreadResolutionAttributionKind];

const GITHUB_REVIEW_THREAD_RESOLUTION_ATTRIBUTION_KEY =
  "githubReviewThreadResolutionAttribution";

export type GitHubReviewThreadResolutionAttribution = {
  kind: GitHubReviewThreadResolutionAttributionKind;
  githubUserId: string | null;
  githubNodeId: string | null;
  githubLogin: string | null;
  source: "pull_request_review_thread";
  recordedAt: string;
};

const githubReviewThreadResolutionAttributionShape = {
  kind: z.union([
    z.literal(GitHubReviewThreadResolutionAttributionKind.ConnectedUser),
    z.literal(GitHubReviewThreadResolutionAttributionKind.ExternalUnconnected),
    z.literal(GitHubReviewThreadResolutionAttributionKind.LegacyMissing),
  ]),
  githubUserId: z.string().nullable(),
  githubNodeId: z.string().nullable(),
  githubLogin: z.string().nullable(),
  source: z.literal("pull_request_review_thread"),
  recordedAt: z.string(),
} satisfies Record<keyof GitHubReviewThreadResolutionAttribution, z.ZodTypeAny>;

const githubReviewThreadResolutionAttributionSchema: z.ZodType<GitHubReviewThreadResolutionAttribution> =
  z.object(githubReviewThreadResolutionAttributionShape);

export type GitHubReviewThreadResolutionInput = {
  resolvedAt: Date;
  resolvedById?: string | null;
  attribution?: GitHubReviewThreadResolutionAttribution;
};

type CommentThreadResolutionMutationKind =
  | "transition"
  | "metadata_repair"
  | "noop";

export type CommentThreadResolutionMutationResult =
  CommentThreadResolution | null;

export type CommentThreadResolution = {
  kind: CommentThreadResolutionMutationKind;
  thread: {
    id: string;
    status: ThreadStatus;
    resolvedAt: Date | null;
    resolvedById: string | null;
    metadata: JsonObject | null;
  };
};

const RESOLUTION_THREAD_SELECT = {
  id: true,
  status: true,
  resolvedAt: true,
  resolvedById: true,
  metadata: true,
} as const;

export function resolveThreadByExternalId(
  organizationId: string,
  threadExternalId: string,
  resolvedAt: Date,
  options?: Omit<GitHubReviewThreadResolutionInput, "resolvedAt">
): Promise<CommentThreadResolutionMutationResult> {
  return withResolution(async (tx) => {
    await lockCommentThreadRow(tx, organizationId, threadExternalId);
    const existing = await tx.commentThread.findUnique({
      where: {
        organizationId_externalId: {
          organizationId,
          externalId: threadExternalId,
        },
      },
      select: RESOLUTION_THREAD_SELECT,
    });
    if (!existing) {
      return null;
    }

    const metadata = commentThreadMetadataObject(existing.metadata);
    const nextMetadata = options?.attribution
      ? {
          ...metadata,
          [GITHUB_REVIEW_THREAD_RESOLUTION_ATTRIBUTION_KEY]:
            options.attribution,
        }
      : metadata;
    const isResolved = existing.status === ThreadStatus.Resolved;
    const { shouldRepairMetadata, shouldRepairResolvedById } =
      computeResolveRepair({
        isResolved,
        existingResolvedById: existing.resolvedById,
        existingAttribution: getResolutionAttribution(metadata),
        options,
      });

    if (isResolved && !(shouldRepairMetadata || shouldRepairResolvedById)) {
      return {
        kind: "noop",
        thread: {
          ...existing,
          status: existing.status as ThreadStatus,
          metadata,
        },
      };
    }

    const thread = await tx.commentThread.update({
      where: { id: existing.id },
      data: {
        status: ThreadStatus.Resolved,
        resolvedAt: isResolved
          ? (existing.resolvedAt ?? resolvedAt)
          : resolvedAt,
        resolvedById: isResolved
          ? (existing.resolvedById ?? options?.resolvedById ?? null)
          : (options?.resolvedById ?? null),
        metadata: nextMetadata,
      },
      select: RESOLUTION_THREAD_SELECT,
    });
    return {
      kind:
        shouldRepairMetadata || shouldRepairResolvedById
          ? "metadata_repair"
          : "transition",
      thread: toResolutionThreadResult(thread),
    };
  });
}

export function unresolveThreadByExternalId(
  organizationId: string,
  threadExternalId: string
): Promise<CommentThreadResolutionMutationResult> {
  return withResolution(async (tx) => {
    await lockCommentThreadRow(tx, organizationId, threadExternalId);
    const existing = await tx.commentThread.findUnique({
      where: {
        organizationId_externalId: {
          organizationId,
          externalId: threadExternalId,
        },
      },
      select: RESOLUTION_THREAD_SELECT,
    });
    if (!existing) {
      return null;
    }

    const metadata = commentThreadMetadataObject(existing.metadata);
    const nextMetadata = clearResolutionAttribution(metadata);
    const hadStaleResolutionData =
      existing.resolvedAt !== null ||
      existing.resolvedById !== null ||
      getResolutionAttribution(metadata) !== null;
    const isTransition = existing.status === ThreadStatus.Resolved;

    if (!(isTransition || hadStaleResolutionData)) {
      return {
        kind: "noop",
        thread: {
          ...existing,
          status: existing.status as ThreadStatus,
          metadata,
        },
      };
    }

    const thread = await tx.commentThread.update({
      where: { id: existing.id },
      data: {
        status: ThreadStatus.Open,
        resolvedAt: null,
        resolvedById: null,
        metadata: nextMetadata,
      },
      select: RESOLUTION_THREAD_SELECT,
    });
    return {
      kind: isTransition ? "transition" : "metadata_repair",
      thread: toResolutionThreadResult(thread),
    };
  });
}

async function lockCommentThreadRow(
  tx: TransactionClient,
  organizationId: string,
  externalId: string
): Promise<void> {
  await tx.$queryRaw(Prisma.sql`
    SELECT id
    FROM comment_threads
    WHERE organization_id = ${organizationId}::uuid
      AND external_id = ${externalId}
    FOR UPDATE
  `);
}

function getResolutionAttribution(
  metadata: JsonObject
): GitHubReviewThreadResolutionAttribution | null {
  const value = metadata[GITHUB_REVIEW_THREAD_RESOLUTION_ATTRIBUTION_KEY];
  const parsed = githubReviewThreadResolutionAttributionSchema.safeParse(value);
  return parsed.success ? parsed.data : null;
}

function isRepairableResolutionAttribution(
  attribution: GitHubReviewThreadResolutionAttribution | null
): boolean {
  return (
    attribution === null ||
    attribution.kind ===
      GitHubReviewThreadResolutionAttributionKind.LegacyMissing
  );
}

function computeResolveRepair(input: {
  isResolved: boolean;
  existingResolvedById: string | null;
  existingAttribution: GitHubReviewThreadResolutionAttribution | null;
  options?: Omit<GitHubReviewThreadResolutionInput, "resolvedAt">;
}): { shouldRepairMetadata: boolean; shouldRepairResolvedById: boolean } {
  if (!input.isResolved) {
    return { shouldRepairMetadata: false, shouldRepairResolvedById: false };
  }
  const attributionRepairable = isRepairableResolutionAttribution(
    input.existingAttribution
  );
  return {
    shouldRepairMetadata:
      input.options?.attribution !== undefined && attributionRepairable,
    shouldRepairResolvedById:
      input.existingResolvedById === null &&
      (input.options?.resolvedById ?? null) !== null &&
      attributionRepairable,
  };
}

export function clearResolutionAttribution(metadata: JsonObject): JsonObject {
  const nextMetadata = { ...metadata };
  Reflect.deleteProperty(
    nextMetadata,
    GITHUB_REVIEW_THREAD_RESOLUTION_ATTRIBUTION_KEY
  );
  return nextMetadata;
}

function toResolutionThreadResult(thread: {
  id: string;
  status: string;
  resolvedAt: Date | null;
  resolvedById: string | null;
  metadata: unknown;
}): NonNullable<CommentThreadResolutionMutationResult>["thread"] {
  return {
    id: thread.id,
    status: thread.status as ThreadStatus,
    resolvedAt: thread.resolvedAt,
    resolvedById: thread.resolvedById,
    metadata: commentThreadMetadataObject(thread.metadata),
  };
}

function withResolution(
  resolve: (
    tx: TransactionClient
  ) => Promise<CommentThreadResolutionMutationResult>
): Promise<CommentThreadResolutionMutationResult> {
  return withDb.tx(async (tx) => {
    const resolution = await resolve(tx);
    if (resolution?.kind === "transition") {
      await emitThreadStatusChanged(tx, resolution.thread.id);
    }
    return resolution;
  });
}
