import { ArtifactType } from "@repo/api/src/types/artifact";
import { ThreadSource } from "@repo/api/src/types/comment";
import { CommentDestination } from "@repo/api/src/types/comment-thread-dto";
import {
  buildScopedDocumentPath,
  DOCUMENT_ROUTE_PREFIX,
} from "@repo/api/src/types/document";
import { GitHubIssueSyncState } from "@repo/api/src/types/github-issue-sync";
import { Result, Status } from "@repo/api/src/types/result";
import {
  ArtifactSubtype,
  type GitHubSyncRequest,
  Prisma,
  withDb,
} from "@repo/database";
import { toGitHubUserTokenProviderFailure } from "@repo/github/provider-error-classification";
import {
  GitHubProviderResultStatus,
  GitHubUserTokenProviderResultStatus,
} from "@repo/github/provider-result";
import {
  getUserTokenOctokit,
  type Octokit,
} from "@repo/github/user-token-auth";
import { z } from "zod";
import { meetsGitHubRepoScopeFloor } from "@/lib/github/github-connection-credential";
import { resolveGitHubUserCredential } from "@/lib/github/github-user-credential";
import { sourceVisibleIssueMirrorWhere } from "@/lib/github/source-access";
import {
  claimGenerationFence,
  claimLeaseFence,
  holdClaim,
} from "./claim-fence";
import {
  GitHubIssueCommentConflict,
  githubIssueCommentConflictService,
} from "./comment-conflict-service";
import { verifyIssuePublicationTarget } from "./publication-target";
import { githubSyncRequestQueue } from "./request-queue";
import { GitHubSyncRequestReason } from "./sync-request-reasons";
import { GitHubSyncWorkKind } from "./work-kind";

export const publicationService = {
  enqueue(input: PublicationInput) {
    return withDb.tx(async (db) => {
      const context = await readContext(input);
      if (!context) {
        return Result.err(Status.Forbidden);
      }
      const mapping = await db.gitHubIssueCommentMirror.findFirst({
        where: {
          organizationId: input.organizationId,
          commentId: input.commentId,
          issueMirrorId: context.mirror.id,
        },
      });
      if (input.operation !== "create" && !mapping) {
        return Result.err(Status.Forbidden);
      }
      await db.gitHubIssueCommentMirror.upsert({
        select: { id: true },
        where: { commentId: input.commentId },
        create: {
          organizationId: input.organizationId,
          issueMirrorId: context.mirror.id,
          commentId: input.commentId,
          source: {
            destination: CommentDestination.Github,
            actorId: input.actorId,
          },
          state: GitHubIssueSyncState.Pending,
        },
        update: {
          state: GitHubIssueSyncState.Pending,
          source: withoutFailure(readPublicationSource(mapping?.source)),
        },
      });
      const request = await githubSyncRequestQueue.enqueue(
        input.organizationId,
        {
          subjectKey: context.mirror.repositoryId,
          operationKey: `comment:${input.commentId}:${context.comment.revision}:${input.operation}`,
          kind: GitHubSyncWorkKind.PublishComment,
          actorId: input.actorId,
          payload: {
            artifactId: input.artifactId,
            commentId: input.commentId,
            body: input.body,
            operation: input.operation,
            revision: context.comment.revision,
          },
        }
      );
      return Result.ok(request);
    });
  },

  async execute(claim: GitHubSyncRequest) {
    const parsed = payloadSchema.safeParse(claim.payload);
    if (!(parsed.success && claim.actorId)) {
      await reschedulePublication(
        claim,
        GitHubSyncRequestReason.PublicationPermissionRequired,
        300
      );
      return;
    }
    const input = {
      ...parsed.data,
      actorId: claim.actorId,
      organizationId: claim.organizationId,
    };
    const context = await readContext(input);
    const mapping = await withDb((db) =>
      db.gitHubIssueCommentMirror.findFirst({
        where: {
          organizationId: claim.organizationId,
          commentId: input.commentId,
          issueMirror: {
            organizationId: claim.organizationId,
            artifactId: input.artifactId,
          },
        },
      })
    );
    const source = readPublicationSource(mapping?.source);
    if (
      !(
        context &&
        mapping &&
        commentPublicationOwnedByActor(source, claim.actorId)
      )
    ) {
      await reschedulePublication(
        claim,
        GitHubSyncRequestReason.PublicationPermissionRequired,
        300
      );
      return;
    }
    if (source.operationKey === claim.operationKey) {
      await githubSyncRequestQueue.settle(claim);
      return;
    }
    if (context.comment.revision !== input.revision) {
      await githubSyncRequestQueue.settle(claim);
      return;
    }
    const ownedClaim = await withDb((db) =>
      db.gitHubSyncRequest.findFirst({
        where: claimGenerationFence(claim),
      })
    );
    if (!ownedClaim) {
      return;
    }
    const publication = await publicationClient(claim, context, source);
    if (!publication) {
      return;
    }
    const { client, credential } = publication;
    if (!(await verifyIssuePublicationTarget(claim, client, context.mirror))) {
      return;
    }
    const target = {
      owner: context.mirror.repository.owner,
      repo: context.mirror.repository.name,
    };
    const marker = `<!-- closedloop-comment:${claim.organizationId}:${input.commentId} -->`;
    const origin =
      process.env.NEXT_PUBLIC_APP_URL ?? "https://app.closedloop.ai";
    const link = new URL(
      buildScopedDocumentPath(
        DOCUMENT_ROUTE_PREFIX,
        context.mirror.artifact.slug ?? input.artifactId,
        context.mirror.organization.slug
      ),
      origin
    );
    link.searchParams.set("comments", "open");
    link.searchParams.set("comment", input.commentId);
    const body = `${input.body}\n\n[View in ClosedLoop](${link.toString()})\n${marker}`;
    try {
      if (!(await githubSyncRequestQueue.refreshBeforeWrite(claim))) {
        return;
      }
      const remote = await publish(
        client,
        target,
        context.mirror.number,
        mapping.providerId,
        input,
        marker,
        body,
        credential.credential.githubUserId,
        commentPublicationBaseline(source),
        Boolean(source.createAttempted),
        () => {
          return withDb.tx(async (db) => {
            const owned = await db.gitHubSyncRequest.findFirst({
              where: claimGenerationFence(claim),
            });
            if (!owned) {
              return false;
            }
            const reserved = await db.gitHubIssueCommentMirror.updateMany({
              where: {
                id: mapping.id,
                organizationId: claim.organizationId,
                source: { equals: mapping.source ?? Prisma.JsonNull },
              },
              data: {
                source: {
                  ...source,
                  createAttempted: true,
                  githubUserId: credential.credential.githubUserId,
                  login: credential.credential.login,
                  actorId: claim.actorId,
                  destination: CommentDestination.Github,
                },
              },
            });
            return reserved.count === 1;
          });
        }
      );
      if (!remote) {
        await reschedulePublication(
          claim,
          failedPublicationReason(remote),
          300
        );
        return;
      }
      await withDb.tx(async (db) => {
        if (!(await holdClaim(db, claim, claimLeaseFence))) {
          return;
        }
        await db.gitHubIssueCommentMirror.updateMany({
          where: { id: mapping.id, organizationId: claim.organizationId },
          data: {
            providerId: remote.id === null ? null : String(remote.id),
            providerNodeId: remote.node_id,
            url: remote.html_url,
            ...publicationObservation(remote),
            state: GitHubIssueSyncState.Current,
            source: {
              ...withoutFailure(source),
              destination: CommentDestination.Github,
              actorId: claim.actorId,
              githubUserId: credential.credential.githubUserId,
              login: credential.credential.login,
              marker,
              publishedBody: body,
              operationKey: claim.operationKey,
              revision: input.revision,
            },
          },
        });
        await githubSyncRequestQueue.settle(claim);
      });
    } catch (error) {
      if (await recordPublicationConflict(error, claim, input)) {
        return;
      }
      const failure = toGitHubUserTokenProviderFailure(error);
      await repairCreationDenial(claim, mapping.id, source, failure.status);
      await reschedulePublication(
        claim,
        failure.status,
        "retryAfterSeconds" in failure
          ? (failure.retryAfterSeconds ?? undefined)
          : undefined
      );
    }
  },
};

type PublicationInput = {
  organizationId: string;
  actorId: string;
  artifactId: string;
  commentId: string;
  body: string;
  operation: "create" | "update" | "delete";
};
const payloadSchema = z.object({
  artifactId: z.uuid(),
  commentId: z.uuid(),
  body: z.string(),
  operation: z.enum(["create", "update", "delete"]),
  revision: z.number().int().nonnegative(),
});
const sourceSchema = z
  .object({
    destination: z.string().optional(),
    actorId: z.string().optional(),
    githubUserId: z.string().optional(),
    login: z.string().optional(),
    createAttempted: z.boolean().optional(),
    marker: z.string().optional(),
    operationKey: z.string().optional(),
    revision: z.number().optional(),
    reason: z.string().optional(),
  })
  .catchall(z.json());

function readContext(input: PublicationInput) {
  return withDb(async (db) => {
    const enabled = await db.gitHubIssueSyncConfig.findFirst({
      where: { organizationId: input.organizationId, enabled: true },
    });
    const actor = await db.user.findFirst({
      where: {
        id: input.actorId,
        organizationId: input.organizationId,
        active: true,
      },
      select: { id: true },
    });
    if (!(enabled && actor)) {
      return null;
    }
    const mirror = await db.gitHubIssueMirror.findFirst({
      where: {
        organizationId: input.organizationId,
        artifactId: input.artifactId,
        AND: [sourceVisibleIssueMirrorWhere(input.organizationId)],
        artifact: {
          organizationId: input.organizationId,
          type: ArtifactType.Document,
          subtype: { in: [ArtifactSubtype.FEATURE, ArtifactSubtype.ISSUE] },
        },
        repository: {
          removedAt: null,
          installation: { organizationId: input.organizationId },
        },
      },
      include: {
        repository: true,
        organization: { select: { slug: true } },
        artifact: { select: { slug: true } },
      },
    });
    const comment = await db.comment.findFirst({
      where: {
        id: input.commentId,
        authorId: input.actorId,
        ...(input.operation === "delete" ? {} : { deletedAt: null }),
        thread: {
          organizationId: input.organizationId,
          artifactId: input.artifactId,
          source:
            input.operation === "create"
              ? ThreadSource.Native
              : { in: [ThreadSource.Native, ThreadSource.Github] },
        },
      },
    });
    return mirror && comment ? { mirror, comment } : null;
  });
}

async function publish(
  client: Octokit,
  target: { owner: string; repo: string },
  issueNumber: number,
  initialProviderId: string | null,
  input: PublicationInput,
  marker: string,
  body: string,
  githubUserId: string,
  publishedBody: string | undefined,
  attempted: boolean,
  beforeCreate: () => Promise<boolean>
) {
  let providerId = initialProviderId;
  if (!providerId) {
    providerId = await findPublishedComment(
      client,
      target,
      issueNumber,
      marker,
      githubUserId
    );
    if (!providerId) {
      if (input.operation === "delete") {
        return { id: null, node_id: "", html_url: "" };
      }
      if (attempted) {
        return null;
      }
      if (!(await beforeCreate())) {
        return null;
      }
      return (
        await client.rest.issues.createComment({
          ...target,
          issue_number: issueNumber,
          body,
        })
      ).data;
    }
  }
  const commentId = Number(providerId);
  if (!Number.isSafeInteger(commentId) || commentId <= 0) {
    return null;
  }
  if (
    !(await isRemoteAuthor(
      client,
      target,
      commentId,
      githubUserId,
      input.operation,
      publishedBody,
      body
    ))
  ) {
    return false;
  }
  if (input.operation === "delete") {
    await deletePublishedComment(client, target, commentId);
    return { id: providerId, node_id: "", html_url: "" };
  }
  return (
    await client.rest.issues.updateComment({
      ...target,
      comment_id: commentId,
      body,
    })
  ).data;
}

async function findPublishedComment(
  client: Octokit,
  target: { owner: string; repo: string },
  issueNumber: number,
  marker: string,
  githubUserId: string
) {
  for (let page = 1; ; page += 1) {
    const result = await client.rest.issues.listComments({
      ...target,
      issue_number: issueNumber,
      per_page: 100,
      page,
    });
    const found = result.data.find(
      (comment) =>
        comment.body?.includes(marker) &&
        String(comment.user?.id) === githubUserId
    );
    if (found) {
      return String(found.id);
    }
    if (result.data.length < 100) {
      return null;
    }
  }
}

function readPublicationSource(value: unknown) {
  const parsed = sourceSchema.safeParse(value);
  return parsed.success ? parsed.data : {};
}

function isDefinitiveCredentialDenial(status: string) {
  return (
    status === GitHubUserTokenProviderResultStatus.CredentialUnauthorized ||
    status === GitHubUserTokenProviderResultStatus.CredentialInsufficientScope
  );
}

function hasChangedAuthor(original: string | undefined, current: string) {
  return original !== undefined && original !== current;
}

function withoutFailure(source: z.infer<typeof sourceSchema>) {
  const { reason: _reason, ...rest } = source;
  return rest;
}

async function reschedulePublication(
  claim: GitHubSyncRequest,
  reason: string,
  retryAfterSeconds?: number
) {
  await withDb.tx(async (db) => {
    const owned = await db.gitHubSyncRequest.findFirst({
      where: claimGenerationFence(claim),
    });
    if (!owned) {
      return;
    }
    const parsed = payloadSchema.safeParse(claim.payload);
    if (parsed.success) {
      const mapping = await db.gitHubIssueCommentMirror.findFirst({
        where: {
          organizationId: claim.organizationId,
          commentId: parsed.data.commentId,
          issueMirror: {
            organizationId: claim.organizationId,
            artifactId: parsed.data.artifactId,
          },
        },
      });
      if (mapping) {
        const source = readPublicationSource(mapping.source);
        await db.gitHubIssueCommentMirror.updateMany({
          where: { id: mapping.id, organizationId: claim.organizationId },
          data: {
            state: unavailableReasons.has(reason)
              ? GitHubIssueSyncState.Unavailable
              : GitHubIssueSyncState.Failed,
            source: { ...source, reason },
          },
        });
      }
    }
    await githubSyncRequestQueue.reschedule(claim, reason, retryAfterSeconds);
  });
}

const unavailableReasons: ReadonlySet<string> = new Set([
  GitHubProviderResultStatus.ProviderUnavailable,
  GitHubProviderResultStatus.ProviderRateLimit,
  "publication_unavailable",
]);

async function isRemoteAuthor(
  client: Octokit,
  target: { owner: string; repo: string },
  commentId: number,
  githubUserId: string,
  operation: PublicationInput["operation"],
  publishedBody: string | undefined,
  desiredBody: string
) {
  try {
    const result = await client.rest.issues.getComment({
      ...target,
      comment_id: commentId,
    });
    if (String(result.data.user?.id) !== githubUserId) {
      return false;
    }
    if (
      typeof publishedBody === "string" &&
      result.data.body !== publishedBody &&
      result.data.body !== desiredBody
    ) {
      if (typeof result.data.body !== "string") {
        throw new Error("Invalid provider comment body");
      }
      throw new GitHubIssueCommentConflict(result.data.body);
    }
    return true;
  } catch (error) {
    if (z.object({ status: z.literal(404) }).safeParse(error).success) {
      if (operation === "delete") {
        return true;
      }
      throw new GitHubIssueCommentConflict(publishedBody ?? "", true);
    }
    throw error;
  }
}

function failedPublicationReason(result: false | null) {
  return result === false
    ? GitHubSyncRequestReason.PublicationPermissionRequired
    : GitHubSyncRequestReason.PublicationAmbiguousCreate;
}

async function deletePublishedComment(
  client: Octokit,
  target: { owner: string; repo: string },
  commentId: number
) {
  try {
    await client.rest.issues.deleteComment({
      ...target,
      comment_id: commentId,
    });
  } catch (error) {
    if (!z.object({ status: z.literal(404) }).safeParse(error).success) {
      throw error;
    }
  }
}

function publicationObservation(remote: unknown) {
  const value = z
    .object({ updated_at: z.iso.datetime().optional() })
    .parse(remote);
  return value.updated_at ? { observedAt: new Date(value.updated_at) } : {};
}

async function publicationClient(
  claim: GitHubSyncRequest,
  context: NonNullable<Awaited<ReturnType<typeof readContext>>>,
  source: ReturnType<typeof readPublicationSource>
) {
  const credential = await resolveGitHubUserCredential({
    organizationId: claim.organizationId,
    userId: claim.actorId ?? "",
    now: new Date(),
    capabilityScope: {
      normalizedTargetOwner: context.mirror.repository.owner.toLowerCase(),
      normalizedTargetRepo: context.mirror.repository.name.toLowerCase(),
    },
  });
  if (!credential.ok) {
    await reschedulePublication(claim, `publication_${credential.denial}`, 300);
    return;
  }
  if (
    !meetsGitHubRepoScopeFloor(credential.credential.scopes) ||
    hasChangedAuthor(source.githubUserId, credential.credential.githubUserId)
  ) {
    await reschedulePublication(
      claim,
      "publication_identity_or_scope_denied",
      300
    );
    return;
  }
  return {
    client: getUserTokenOctokit(credential.credential.token),
    credential,
  };
}

function commentPublicationBaseline(
  source: ReturnType<typeof readPublicationSource>
) {
  if (typeof source.publishedBody === "string") {
    return source.publishedBody;
  }
  return typeof source.body === "string" ? source.body : undefined;
}

async function recordPublicationConflict(
  error: unknown,
  claim: GitHubSyncRequest,
  input: PublicationInput
) {
  if (!(error instanceof GitHubIssueCommentConflict)) {
    return false;
  }
  await githubIssueCommentConflictService.record(
    claim,
    input.commentId,
    input.artifactId,
    { body: input.body, deleted: input.operation === "delete" },
    { body: error.remoteBody, deleted: error.deleted }
  );
  return true;
}

function commentPublicationOwnedByActor(
  source: ReturnType<typeof readPublicationSource>,
  actorId: string
) {
  return (
    source.destination === CommentDestination.Github &&
    source.actorId === actorId
  );
}
async function repairCreationDenial(
  claim: GitHubSyncRequest,
  mappingId: string,
  source: ReturnType<typeof readPublicationSource>,
  status: string
) {
  if (isDefinitiveCredentialDenial(status)) {
    await withDb((db) =>
      db.gitHubIssueCommentMirror.updateMany({
        where: {
          id: mappingId,
          organizationId: claim.organizationId,
          providerId: null,
        },
        data: { source: { ...source, createAttempted: false } },
      })
    );
  }
}
