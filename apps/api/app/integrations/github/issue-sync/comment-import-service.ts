import { ArtifactType } from "@repo/api/src/types/artifact";
import { CommentDestination } from "@repo/api/src/types/comment-thread-dto";
import { GitHubIssueSyncState } from "@repo/api/src/types/github-issue-sync";
import { type Prisma, withDb } from "@repo/database";
import {
  readIssueCommentPublicationIdentity,
  stripIssuePublicationFooter,
} from "@repo/github/issue-publication-body";
import { gitHubIssueCommentPayloadSchema } from "@repo/github/issues";
import type { z } from "zod";
import { resolveExternalGitHubAuthorInTransaction } from "@/app/comments/external-authors";
import { commitThreadChanges } from "@/app/comments/service/comment-command-pipeline";
import { ThreadChangeKind } from "@/app/comments/service/comment-thread-signal";
import { persistImportedIssueComment } from "@/app/comments/service/github/issue-comment-projection";
import { commentWritten } from "@/app/notifications/service/comment";
import { sourceVisibleIssueMirrorWhere } from "@/lib/github/source-access";
import { parseJsonObject } from "@/lib/json-schema";
import { githubIssueCommentConflictService } from "./comment-conflict-service";
import { observeGitHubIssueComment } from "./comment-observation";
import { adoptPendingIssueCommentPublication } from "./comment-publication-adoption";

export const githubIssueCommentImportService = {
  import(
    organizationId: string,
    artifactId: string,
    raw: unknown,
    options: {
      historical: boolean;
      deleted?: boolean;
      publicationIdentitySource?: unknown;
    }
  ) {
    const source = gitHubIssueCommentPayloadSchema.parse(raw);
    const identitySource = commentAdoptionSource(
      organizationId,
      source,
      options.publicationIdentitySource
    );
    return withDb.tx(async (db) => {
      const issue = await db.gitHubIssueMirror.findFirst({
        where: {
          organizationId,
          artifactId,
          AND: [sourceVisibleIssueMirrorWhere(organizationId)],
          organization: { githubIssueSyncConfig: { enabled: true } },
        },
      });
      if (!issue) {
        return;
      }
      const providerId = String(source.id);
      await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`github-issue-comment:${organizationId}:${providerId}`}, 0::bigint))`;
      const existing =
        (await db.gitHubIssueCommentMirror.findFirst({
          where: { organizationId, providerId },
          include: { comment: true },
        })) ??
        (await adoptPendingIssueCommentPublication(
          db,
          organizationId,
          issue.id,
          identitySource
        ));
      if (existing && existing.issueMirrorId !== issue.id) {
        throw new Error("GitHub comment belongs to a different source issue");
      }
      const observation = observeGitHubIssueComment({
        source,
        historical: options.historical,
        deleted: options.deleted ?? false,
        existing: existing
          ? {
              deleted: Boolean(existing.comment.deletedAt),
              observedAt: existing.observedAt,
              publication: existing.source,
            }
          : null,
      });
      if (observation === "ignore") {
        return;
      }
      if (observation === "echo") {
        await db.gitHubIssueCommentMirror.updateMany({
          where: { id: existing?.id, organizationId },
          data: { observedAt: new Date(source.updated_at) },
        });
        return;
      }
      if (
        existing &&
        (await githubIssueCommentConflictService.preservePendingSourceEdit(
          organizationId,
          artifactId,
          existing.commentId,
          source.body,
          options.deleted ?? false
        ))
      ) {
        return;
      }
      const author = await commentSourceAuthor(
        db,
        organizationId,
        issue.repositoryId,
        providerId,
        source,
        existing?.comment.authorId
      );
      const row = await persistImportedIssueComment(db, {
        organizationId,
        artifactId,
        source: nativeCommentPayload(
          source,
          organizationId,
          existing?.commentId
        ),
        authorId: author.user.id,
        existingCommentId: existing?.commentId,
        deleted: options.deleted,
      });
      await db.gitHubIssueCommentMirror.upsert({
        where: { organizationId_providerId: { organizationId, providerId } },
        create: {
          organizationId,
          issueMirrorId: issue.id,
          commentId: row.commentId,
          providerId,
          providerNodeId: source.node_id,
          url: source.html_url,
          source: commentSourceMetadata(
            existing?.source,
            source,
            author.user.id
          ),
          state: GitHubIssueSyncState.Current,
          observedAt: new Date(source.updated_at),
        },
        update: {
          source: commentSourceMetadata(
            existing?.source,
            source,
            author.user.id
          ),
          state: GitHubIssueSyncState.Current,
          observedAt: new Date(source.updated_at),
          url: source.html_url,
        },
        select: { id: true },
      });
      await commitThreadChanges(db, {
        target: {
          organizationId,
          artifactId,
          artifactType: ArtifactType.Document,
        },
        outboundSyncProvider: null,
        changes: [{ threadId: row.threadId, kind: ThreadChangeKind.Updated }],
      });
      if (!(options.historical || options.deleted || existing)) {
        await commentWritten(db, {
          organizationId,
          artifactId,
          commentId: row.commentId,
          threadId: row.threadId,
          actorId: author.user.id,
          isRoot: true,
        });
      }
    });
  },
};

function commentSourceAuthor(
  db: Prisma.TransactionClient,
  organizationId: string,
  repositoryId: string,
  providerId: string,
  source: z.infer<typeof gitHubIssueCommentPayloadSchema>,
  existingAuthorId: string | undefined
) {
  if (existingAuthorId) {
    return Promise.resolve({ user: { id: existingAuthorId } });
  }
  return resolveExternalGitHubAuthorInTransaction(db, {
    organizationId,
    author: source.user,
    source: {
      sourceKind: "issue_comment",
      githubObjectId: providerId,
      repositoryId,
    },
  });
}

function nativeCommentPayload(
  source: z.infer<typeof gitHubIssueCommentPayloadSchema>,
  organizationId: string,
  commentId?: string
) {
  const body = commentId
    ? stripIssuePublicationFooter(
        source.body,
        `<!-- closedloop-comment:${organizationId}:${commentId} -->`
      )
    : source.body;
  return { ...source, body };
}
function commentSourceMetadata(
  previous: unknown,
  source: z.infer<typeof gitHubIssueCommentPayloadSchema>,
  actorId: string
) {
  const publication = parseJsonObject(previous) ?? {};
  return JSON.parse(
    JSON.stringify({
      ...publication,
      ...source,
      destination: CommentDestination.Github,
      publishedBody: source.body,
      actorId: publication.actorId ?? actorId,
    })
  );
}

function commentAdoptionSource(
  organizationId: string,
  source: z.infer<typeof gitHubIssueCommentPayloadSchema>,
  hint: unknown
) {
  if (hint === undefined) {
    return source;
  }
  const signed = gitHubIssueCommentPayloadSchema.parse(hint);
  if (
    signed.id !== source.id ||
    (signed.user && source.user && signed.user.id !== source.user.id)
  ) {
    throw new Error(
      "GitHub comment publication identity does not match the live comment"
    );
  }
  const identity = readIssueCommentPublicationIdentity(signed.body);
  if (identity?.organizationId !== organizationId) {
    return source;
  }
  return { ...source, body: signed.body, user: source.user ?? signed.user };
}
