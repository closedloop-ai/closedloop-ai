import { GitHubIssueSyncState } from "@repo/api/src/types/github-issue-sync";
import { type GitHubSyncRequest, Prisma } from "@repo/database";
import { z } from "zod";
import {
  GitHubSyncRequestReason,
  isPendingReason,
} from "./sync-request-reasons";
import { GitHubSyncWorkKind } from "./work-kind";

export async function recordSyncFailure(
  db: Prisma.TransactionClient,
  claim: GitHubSyncRequest,
  reason: string
) {
  if (
    claim.kind === GitHubSyncWorkKind.NotifyFailure ||
    isPendingReason(reason)
  ) {
    return;
  }
  const subject = parseFailureSubject(claim.payload);
  if (shouldNotifyFailure(claim.attempts, reason)) {
    await enqueueFailureNotification(db, claim, reason, subject);
  }
  if (subject) {
    await recordFailureState(db, claim, reason, subject);
  }
}

const failureSubjectSchema = z.object({
  artifactId: z.uuid().optional(),
  projectId: z.uuid().optional(),
  command: z
    .object({
      artifactId: z.uuid().optional(),
      projectId: z.uuid().optional(),
    })
    .optional(),
});
type FailureSubject = z.infer<typeof failureSubjectSchema>;

function parseFailureSubject(payload: unknown) {
  const parsed = failureSubjectSchema.safeParse(payload);
  return parsed.success ? parsed.data : null;
}

function shouldNotifyFailure(attempts: number, reason: string) {
  if (reason === GitHubSyncRequestReason.ProjectTeamMappingRequired) {
    return false;
  }
  return attempts >= 3 || actionableFailurePattern.test(reason);
}

async function enqueueFailureNotification(
  db: Prisma.TransactionClient,
  claim: GitHubSyncRequest,
  reason: string,
  subject: FailureSubject | null
) {
  const streak = claim.claimGeneration - claim.attempts;
  const eventKey = `github-sync-failure:${claim.id}:${streak}:${reason}`;
  await db.gitHubSyncRequest.upsert({
    select: { id: true },
    where: {
      organizationId_operationKey: {
        organizationId: claim.organizationId,
        operationKey: eventKey,
      },
    },
    create: {
      organizationId: claim.organizationId,
      operationKey: eventKey,
      subjectKey: `notification:${claim.organizationId}`,
      kind: GitHubSyncWorkKind.NotifyFailure,
      payload: {
        eventKey,
        reason,
        occurredAt: new Date().toISOString(),
        ...(claim.actorId ? { authorId: claim.actorId } : {}),
        ...failureTargets(subject),
      },
    },
    update: {},
  });
}

function failureTargets(subject: FailureSubject | null) {
  const artifactId = subject?.artifactId ?? subject?.command?.artifactId;
  const projectId = subject?.projectId ?? subject?.command?.projectId;
  return {
    ...(artifactId ? { artifactId } : {}),
    ...(projectId ? { projectId } : {}),
  };
}

async function recordFailureState(
  db: Prisma.TransactionClient,
  claim: GitHubSyncRequest,
  reason: string,
  subject: FailureSubject
) {
  if (subject.command && !subject.command.projectId) {
    return;
  }
  const state = unavailableFailurePattern.test(reason)
    ? GitHubIssueSyncState.Unavailable
    : GitHubIssueSyncState.Failed;
  const mirrorState = reason !== GitHubSyncRequestReason.FieldConflict;
  if (subject.artifactId && mirrorState) {
    await db.gitHubIssueMirror.updateMany({
      where: {
        organizationId: claim.organizationId,
        artifactId: subject.artifactId,
        conflict: { equals: Prisma.DbNull },
      },
      data: { state },
    });
  }
  const projectId = subject.projectId ?? subject.command?.projectId;
  if (projectId && mirrorState) {
    await db.gitHubProjectMirror.updateMany({
      where: {
        organizationId: claim.organizationId,
        projectId,
        conflict: { equals: Prisma.DbNull },
      },
      data: { state },
    });
  }
  if (z.uuid().safeParse(claim.subjectKey).success) {
    await db.gitHubIssueSyncRepository.updateMany({
      where: {
        organizationId: claim.organizationId,
        repositoryId: claim.subjectKey,
      },
      data: { state, lastError: reason },
    });
  }
}

const actionableFailurePattern =
  /permission|denied|revoked|conflict|unconfirmed/;
const unavailableFailurePattern = /permission|denied|revoked/;
