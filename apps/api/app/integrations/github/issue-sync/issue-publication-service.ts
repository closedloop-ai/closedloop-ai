import { isDeepStrictEqual } from "node:util";
import {
  buildScopedDocumentPath,
  DOCUMENT_ROUTE_PREFIX,
  IssueStatus,
} from "@repo/api/src/types/document";
import {
  githubIssueStatusTransition,
  statusFromGitHubIssue,
  statusToGitHubIssue,
} from "@repo/api/src/types/github-issue-status";
import { GitHubIssueSyncState } from "@repo/api/src/types/github-issue-sync";
import {
  NotificationSource,
  NotificationType,
} from "@repo/api/src/types/notification";
import {
  normalizePullRequestLabelName,
  resolveTagLabelColor,
} from "@repo/api/src/types/pull-request-label";
import { TagColor } from "@repo/api/src/types/tag";
import { type GitHubSyncRequest, type Prisma, withDb } from "@repo/database";
import {
  issuePublicationMarker,
  stripIssuePublicationFooter,
} from "@repo/github/issue-publication-body";
import {
  readRepositoryIssue,
  repositoryIssueUpdateObserved,
  updateRepositoryIssue,
} from "@repo/github/issues";
import { GitHubProviderResultStatus } from "@repo/github/provider-result";
import { ensureRepositoryLabelsExist } from "@repo/github/pull-request-labels";
import {
  getUserTokenOctokit,
  type Octokit,
} from "@repo/github/user-token-auth";
import { z } from "zod";
import { documentVersionService } from "@/app/documents/document-version-service";
import { resetDocumentRoom } from "@/app/documents/room-utils";
import { githubSyncNotificationService } from "@/app/notifications/service/github-sync-events";
import { resolveGitHubUserCredential } from "@/lib/github/github-user-credential";
import { sourceVisibleIssueMirrorWhere } from "@/lib/github/source-access";
import { jsonObjectSchema, parseJsonObject } from "@/lib/json-schema";
import { resolveSourceIssueAssignee } from "./assignee-mapping";
import { claimLeaseFence, holdClaim } from "./claim-fence";
import { mergeGitHubMembershipSet } from "./label-projection";
import { mergeGitHubFields } from "./merge";
import { retryProviderFailure } from "./provider-failure-retry";
import { verifyObservedIssuePublicationTarget } from "./publication-target";
import { githubSyncRequestQueue } from "./request-queue";
import { GitHubSyncRequestReason } from "./sync-request-reasons";

const publicationSchema = z.object({
  artifactId: z.uuid(),
  desired: z.object({
    title: z.string(),
    body: z.string(),
    status: z.string(),
    labels: z.array(z.string()).default([]),
    assigneeId: z.uuid().nullable().default(null),
  }),
  base: z.record(z.string(), z.json()),
});

export const githubIssuePublicationService = {
  async execute(claim: GitHubSyncRequest) {
    const input = publicationSchema.parse(claim.payload);
    const mirror = await withDb((db) =>
      db.gitHubIssueMirror.findFirst({
        where: {
          organizationId: claim.organizationId,
          artifactId: input.artifactId,
          AND: [sourceVisibleIssueMirrorWhere(claim.organizationId)],
          repository: {
            removedAt: null,
            installation: { organizationId: claim.organizationId },
          },
        },
        include: {
          repository: true,
          organization: { select: { slug: true } },
          artifact: { select: { slug: true } },
        },
      })
    );
    if (!(mirror && claim.actorId)) {
      await githubSyncRequestQueue.reschedule(
        claim,
        GitHubSyncRequestReason.PublicationPermissionRequired,
        300
      );
      return;
    }
    const credential = await resolveGitHubUserCredential({
      organizationId: claim.organizationId,
      userId: claim.actorId,
      now: new Date(),
      capabilityScope: {
        normalizedTargetOwner: mirror.repository.owner,
        normalizedTargetRepo: mirror.repository.name,
      },
    });
    if (!credential.ok) {
      await githubSyncRequestQueue.reschedule(
        claim,
        `publication_${credential.denial}`,
        300
      );
      return;
    }
    const client = getUserTokenOctokit(credential.credential.token);
    const target = {
      owner: mirror.repository.owner,
      repo: mirror.repository.name,
      issueNumber: mirror.number,
    };
    const current = await readRepositoryIssue(client, target);
    if (current.status !== GitHubProviderResultStatus.Success) {
      await retryProviderFailure(claim, current);
      return;
    }
    if (
      !(await verifyObservedIssuePublicationTarget(
        claim,
        mirror,
        current.value
      ))
    ) {
      return;
    }
    const remote = {
      title: current.value.title,
      body: stripIssuePublicationFooter(
        current.value.body ?? null,
        issuePublicationMarker(claim.organizationId, input.artifactId)
      ),
      assigneeId: await withDb((db) =>
        resolveSourceIssueAssignee(
          db,
          claim.organizationId,
          current.value.assignees ?? []
        )
      ),
      status: publicationRemoteStatus(
        current.value,
        input.base.status,
        mirror.source
      ),
    };
    const baseCore = {
      title: input.base.title,
      body: input.base.body,
      status: input.base.status,
      assigneeId: input.base.assigneeId ?? null,
    };
    const desiredCore = {
      title: input.desired.title,
      body: input.desired.body,
      status: input.desired.status,
      assigneeId: input.desired.assigneeId,
    };
    const merged = mergeGitHubFields(baseCore, desiredCore, remote);
    if (Object.keys(merged.conflicts).length) {
      await markCoreConflict(
        claim,
        mirror.id,
        input.artifactId,
        merged.conflicts
      );
      return;
    }
    const resolvedAssignees = await outboundAssignees(
      claim.organizationId,
      merged.merged.assigneeId,
      remote.assigneeId,
      current.value.assignees ?? []
    );
    if (!resolvedAssignees) {
      await githubSyncRequestQueue.reschedule(
        claim,
        GitHubSyncRequestReason.AssigneeGithubIdentityRequired,
        300
      );
      return;
    }
    const assignees = resolvedAssignees.assignees;
    if (!(await githubSyncRequestQueue.refreshBeforeWrite(claim))) {
      return;
    }
    const labels = await prepareLabels(
      client,
      target,
      claim,
      input,
      current.value.labels
    );
    if (!labels) {
      await githubSyncRequestQueue.reschedule(
        claim,
        GitHubSyncRequestReason.LabelPublicationFailed
      );
      return;
    }
    const status = String(merged.merged.status);
    if (!(await githubSyncRequestQueue.refreshBeforeWrite(claim))) {
      return;
    }
    const changes = {
      assignees,
      labels,
      title: String(merged.merged.title),
      body: publicationBody(
        String(merged.merged.body),
        mirror,
        claim.organizationId,
        input.artifactId
      ),
      ...publicationStatusChanges(status, remote.status, current.value.status),
    };
    const result = await updateRepositoryIssue(client, target, changes);
    if (result.status !== GitHubProviderResultStatus.Success) {
      await retryProviderFailure(claim, result);
      return;
    }
    if (!repositoryIssueUpdateObserved(result.value, changes)) {
      await githubSyncRequestQueue.reschedule(
        claim,
        GitHubSyncRequestReason.ProviderWriteNotObserved,
        5
      );
      return;
    }
    const remoteFields = fieldsFromRemote(desiredCore, merged.merged);
    let remoteBodyApplied = false;
    await withDb.tx(async (db) => {
      await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`github-conflict:${claim.organizationId}:issue:${input.artifactId}`},0::bigint))`;
      if (!(await holdClaim(db, claim, claimLeaseFence))) {
        return;
      }
      remoteBodyApplied = await applyRemoteFieldsLocally(
        db,
        claim,
        input.artifactId,
        remoteFields
      );
      const latest = await db.gitHubIssueMirror.findFirst({
        where: { id: mirror.id, organizationId: claim.organizationId },
        select: { confirmed: true, conflict: true },
      });
      await db.gitHubIssueMirror.updateMany({
        where: { id: mirror.id, organizationId: claim.organizationId },
        data: {
          confirmed: {
            ...(parseJsonObject(latest?.confirmed) ?? {}),
            ...merged.merged,
            labels,
          },
          state: Object.keys(parseJsonObject(latest?.conflict) ?? {}).length
            ? GitHubIssueSyncState.Conflict
            : GitHubIssueSyncState.Current,
          observedAt: new Date(result.value.updated_at),
          source: JSON.parse(JSON.stringify(result.value)),
        },
      });
      if (
        typeof input.base.status === "string" &&
        input.base.status !== input.desired.status
      ) {
        await githubSyncNotificationService.activity(db, {
          organizationId: claim.organizationId,
          artifactId: input.artifactId,
          eventKey: `native-github-status:${claim.id}`,
          type: NotificationType.ArtifactStatusChange,
          actorId: claim.actorId ?? undefined,
          source: NotificationSource.Native,
          occurredAt: new Date(),
          isInitialImport: false,
          isEcho: false,
          payload: {
            snippet: githubIssueStatusTransition(
              input.base.status,
              input.desired.status
            ),
          },
        });
      }
      await githubSyncRequestQueue.settle(claim);
    });
    if (remoteBodyApplied) {
      await refreshPublishedDocument(claim.organizationId, input.artifactId);
    }
  },
};

function fieldsFromRemote(
  desired: Record<string, unknown>,
  merged: Record<string, unknown>
) {
  return Object.fromEntries(
    Object.entries(merged).filter(
      ([field, value]) => !isDeepStrictEqual(desired[field], value)
    )
  );
}

async function applyRemoteFieldsLocally(
  db: Prisma.TransactionClient,
  claim: GitHubSyncRequest,
  artifactId: string,
  fields: Record<string, unknown>
) {
  const data = {
    ...(typeof fields.title === "string" ? { name: fields.title } : {}),
    ...(typeof fields.status === "string" ? { status: fields.status } : {}),
    ...(Object.hasOwn(fields, "assigneeId")
      ? {
          assigneeId:
            typeof fields.assigneeId === "string" ? fields.assigneeId : null,
        }
      : {}),
  };
  if (Object.keys(data).length) {
    await db.artifact.updateMany({
      where: { id: artifactId, organizationId: claim.organizationId },
      data,
    });
  }
  if (typeof fields.body !== "string") {
    return false;
  }
  await documentVersionService.createVersion(
    artifactId,
    claim.organizationId,
    claim.actorId,
    fields.body,
    undefined,
    { sourceIssueImport: true, publishLatest: true }
  );
  return true;
}

async function refreshPublishedDocument(
  organizationId: string,
  artifactId: string
) {
  const artifact = await withDb((db) =>
    db.artifact.findFirst({
      where: { id: artifactId, organizationId },
      select: {
        id: true,
        organizationId: true,
        slug: true,
        document: { select: { latestVersion: true } },
      },
    })
  );
  if (artifact?.document && artifact.slug) {
    await resetDocumentRoom({
      id: artifact.id,
      organizationId: artifact.organizationId,
      slug: artifact.slug,
      latestVersion: artifact.document.latestVersion,
    });
  }
}

function closureReason(status: string) {
  if (status === IssueStatus.Done) {
    return "completed" as const;
  }
  if (status === IssueStatus.Canceled) {
    return "not_planned" as const;
  }
  return "reopened" as const;
}

async function outboundAssignees(
  organizationId: string,
  desired: unknown,
  remote: unknown,
  sourceAssignees: { login: string }[]
) {
  if (desired === remote) {
    return {};
  }
  const previous =
    typeof remote === "string"
      ? await withDb((db) =>
          db.gitHubUserConnection.findFirst({
            where: {
              organizationId,
              userId: remote,
              revokedAt: null,
              user: { organizationId, active: true },
            },
            select: { login: true },
          })
        )
      : null;
  if (typeof remote === "string" && !previous) {
    return null;
  }
  const preserved = sourceAssignees
    .map((row) => row.login)
    .filter((login) => login.toLowerCase() !== previous?.login.toLowerCase());
  if (typeof desired !== "string") {
    return { assignees: preserved };
  }
  const connection = await withDb((db) =>
    db.gitHubUserConnection.findFirst({
      where: {
        organizationId,
        userId: desired,
        revokedAt: null,
        user: { organizationId, active: true },
      },
      select: { login: true },
    })
  );
  return connection
    ? { assignees: [...new Set([...preserved, connection.login])] }
    : null;
}

async function prepareLabels(
  client: Octokit,
  target: { owner: string; repo: string },
  claim: GitHubSyncRequest,
  input: z.infer<typeof publicationSchema>,
  remoteSource: (string | { name?: string })[]
) {
  const baselineLabels = Array.isArray(input.base.labels)
    ? input.base.labels.filter(
        (value): value is string => typeof value === "string"
      )
    : [];
  const remoteLabels = remoteSource.map((label) =>
    normalizePullRequestLabelName(
      typeof label === "string" ? label : (label.name ?? "")
    )
  );
  const labels = mergeGitHubMembershipSet(
    baselineLabels,
    input.desired.labels,
    remoteLabels
  );
  const nativeTags = await withDb((db) =>
    db.tagArtifact.findMany({
      where: {
        artifactId: input.artifactId,
        artifact: { organizationId: claim.organizationId },
        tag: { organizationId: claim.organizationId },
      },
      include: { tag: true },
    })
  );
  const labelSpecs = labels.map((name) => ({
    name,
    color: resolveTagLabelColor(
      nativeTags.find(
        (row) => normalizePullRequestLabelName(row.tag.name) === name
      )?.tag.color ?? TagColor.Blue
    ),
  }));
  const ensured = await ensureRepositoryLabelsExist(client, target, labelSpecs);
  if (!ensured || ensured.failed.length) {
    return null;
  }

  return labels;
}

function publicationBody(
  body: string,
  mirror: { organization: { slug: string }; artifact: { slug: string | null } },
  organizationId: string,
  artifactId: string
) {
  const url = new URL(
    buildScopedDocumentPath(
      DOCUMENT_ROUTE_PREFIX,
      mirror.artifact.slug ?? artifactId,
      mirror.organization.slug
    ),
    process.env.NEXT_PUBLIC_APP_URL ?? "https://app.closedloop.ai"
  );
  return `${body}\n\n[View in ClosedLoop](${url.toString()})\n${issuePublicationMarker(organizationId, artifactId)}`;
}

function publicationRemoteStatus(
  source: { state: string; state_reason?: string | null; status?: unknown },
  base: unknown,
  previous: unknown
) {
  const prior = z.enum(IssueStatus).safeParse(base);
  const observed = parseJsonObject(previous);
  return statusFromGitHubIssue(
    {
      state: source.state,
      stateReason: source.state_reason,
      status: source.status,
    },
    prior.success ? prior.data : undefined,
    observed && typeof observed.state === "string"
      ? { state: observed.state, status: observed.status }
      : undefined
  );
}

function publicationStatusChanges(
  status: string,
  remoteStatus: string,
  providerStatus: unknown
) {
  if (status === remoteStatus) {
    return {};
  }
  return {
    state:
      status === IssueStatus.Done || status === IssueStatus.Canceled
        ? ("closed" as const)
        : ("open" as const),
    stateReason: closureReason(status),
    ...(providerStatus ? { nativeStatus: statusToGitHubIssue(status) } : {}),
  };
}

function markCoreConflict(
  claim: GitHubSyncRequest,
  mirrorId: string,
  artifactId: string,
  conflicts: Record<string, unknown>
) {
  return withDb.tx(async (db) => {
    await db.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`github-conflict:${claim.organizationId}:issue:${artifactId}`},0::bigint))`;
    if (!(await holdClaim(db, claim, claimLeaseFence))) {
      return;
    }
    const current = await db.gitHubIssueMirror.findFirst({
      where: { id: mirrorId, organizationId: claim.organizationId },
      select: { conflict: true },
    });
    await db.gitHubIssueMirror.updateMany({
      where: { id: mirrorId, organizationId: claim.organizationId },
      data: {
        state: GitHubIssueSyncState.Conflict,
        conflict: jsonObjectSchema.parse({
          ...parseJsonObject(current?.conflict),
          ...conflicts,
        }),
      },
    });
    await githubSyncRequestQueue.reschedule(
      claim,
      GitHubSyncRequestReason.FieldConflict,
      300
    );
  });
}
