import { randomUUID } from "node:crypto";
import { BranchPushSource } from "@repo/api/src/types/artifact";
import { BranchStatus } from "@repo/api/src/types/branch";
import {
  type BranchPerson,
  BranchPersonProvider,
  branchPersonKey,
} from "@repo/api/src/types/branch-identity";
import { ThreadSource } from "@repo/api/src/types/comment";
import { CommentBodyFormat } from "@repo/api/src/types/comment-thread-dto";
import { CommitProvenanceSource } from "@repo/api/src/types/commit";
import {
  BRANCH_PUSH_METHOD_VALUES,
  SessionArtifactLinkKind,
} from "@repo/api/src/types/session-artifact-link";
import {
  ArtifactType,
  ExternalCommentProvider,
  GitHubCommentThreadKind,
  Prisma,
  withDb,
} from "@repo/database";
import { keys } from "@repo/database/keys";
import { BRANCH_OWNER_UNATTRIBUTED_LABEL } from "@repo/lib/branches/branch-list-page";
import { linkValidSessionToBranch } from "@/__tests__/utils/db-helpers";
import {
  branchListOwnerColumnsSql,
  branchListOwnerJoinSql,
} from "@/app/branches/branch-list-sql/branch-list-dimension-sql";
import { seedBranchOwners } from "@/app/branches/branch-owner-seed/branch-owner-seed";
import { branchPullRequestDetailOrderBy } from "@/app/branches/branch-pull-request-summary-select";
import {
  type BranchIdentityProjection,
  identityInputs,
  resolveBranchIdentities,
} from "@/app/branches/branch-read-service/identity-attribution";
import {
  getSessionUsageByBranch,
  type SessionBranchIdentityEvidence,
} from "@/app/branches/branch-read-service/session-usage-window";

/**
 * ISS-10298 — the shared corpus/oracle harness behind the Branches-list owner
 * identity SQL suite (`branch-list-identity-sql.integration.test.ts`), and the
 * seeders behind the JS-only GitHub comment-author Collaborator suite
 * (`branch-list-identity-collaborators.integration.test.ts`).
 *
 * `readIdentityProjections` is the oracle: it reads the SQL owner columns and the
 * production JavaScript projector (`resolveBranchIdentities`) over the same
 * seeded branch, so a case asserts the two AGREE rather than restating a
 * hand-written expectation that could agree with a shared mistake.
 *
 * ISS-12463: the Owner both sides read is the branch's assignee. The oracle
 * first runs the production seed, which writes the assignee from the evidence a
 * case seeded, so the owner cases still name the person that evidence names.
 */

export const HAS_DATABASE = Boolean(keys().DATABASE_URL);

export const FIRST_PUSHED_AT = new Date("2026-07-01T00:00:00.000Z");
export const LATER_PUSHED_AT = new Date("2026-07-02T00:00:00.000Z");
export const [GIT_PUSH_METHOD] = BRANCH_PUSH_METHOD_VALUES;
export const NON_PUSH_METHOD = "git_command";

type IdentitySqlRow = {
  ownerKey: string | null;
  ownerLabel: string | null;
  ownerAvailability: string;
};

export function closedloopKey(userId: string): string {
  return `${BranchPersonProvider.ClosedLoop}:${userId}`;
}

/** The single display string the SQL projects as `owner_label`. */
function personLabel(person: BranchPerson): string | null {
  return person.displayName ?? person.login ?? null;
}

export async function renameUser(
  userId: string,
  firstName: string,
  lastName: string
): Promise<void> {
  await withDb((db) =>
    db.user.update({
      where: { id: userId },
      data: { firstName, lastName },
      select: { id: true },
    })
  );
}

export async function seedBranch(
  organizationId: string,
  branchName: string,
  options: { firstPushedAt: Date | null }
): Promise<string> {
  return await withDb(async (db) => {
    const artifact = await db.artifact.create({
      data: {
        organizationId,
        type: ArtifactType.BRANCH,
        name: branchName,
        status: BranchStatus.Open,
      },
      select: { id: true },
    });
    await db.branchDetail.create({
      data: {
        artifactId: artifact.id,
        organizationId,
        repositoryFullName: `acme/${branchName}`,
        branchName,
        firstPushedAt: options.firstPushedAt,
        pushSource: options.firstPushedAt ? BranchPushSource.Session : null,
        lastActivityAt: FIRST_PUSHED_AT,
      },
      select: { artifactId: true },
    });
    return artifact.id;
  });
}

/** @returns the seeded SESSION artifact id, so a case can mutate its detail row. */
export async function seedEvidenceLink(params: {
  organizationId: string;
  branchId: string;
  userId: string;
  label: string;
  method: string;
  observedAt: Date | null;
}): Promise<string> {
  const sessionArtifactId = await linkValidSessionToBranch({
    organizationId: params.organizationId,
    userId: params.userId,
    branchArtifactId: params.branchId,
    label: params.label,
    linkKind: SessionArtifactLinkKind.SessionBranch,
  });
  await withDb((db) =>
    db.artifactLink.updateMany({
      where: {
        organizationId: params.organizationId,
        sourceId: sessionArtifactId,
        targetId: params.branchId,
      },
      data: {
        branchParticipationMethod: params.method,
        branchParticipationObservedAt: params.observedAt,
      },
    })
  );
  return sessionArtifactId;
}

export async function seedPullRequestDetail(
  organizationId: string,
  branchId: string,
  label: string,
  authorLogin?: string
): Promise<string> {
  return await withDb(async (db) => {
    const pullRequest = await db.pullRequestDetail.create({
      data: {
        organizationId,
        branchArtifactId: branchId,
        repositoryFullName: `acme/${label}`,
        number: 1,
        ...(authorLogin === undefined ? {} : { authorLogin }),
      },
      select: { id: true },
    });
    return pullRequest.id;
  });
}

export async function seedCommit(params: {
  organizationId: string;
  branchId: string;
  sha: string;
  authorLogin: string | null;
  committedAt: Date | null;
}): Promise<void> {
  await withDb((db) =>
    db.commitDetail.create({
      data: {
        organizationId: params.organizationId,
        branchArtifactId: params.branchId,
        repositoryFullName: `acme/${params.sha}`,
        sha: params.sha,
        authorLogin: params.authorLogin,
        committedAt: params.committedAt,
        source: CommitProvenanceSource.PushWebhook,
      },
      select: { id: true },
    })
  );
}

export async function seedGitHubConnection(params: {
  organizationId: string;
  userId: string;
  login: string;
}): Promise<void> {
  await withDb((db) =>
    db.gitHubUserConnection.create({
      data: {
        organizationId: params.organizationId,
        userId: params.userId,
        githubUserId: `gh-${params.userId}`,
        login: params.login,
        normalizedLogin: params.login.toLowerCase(),
      },
      select: { id: true },
    })
  );
}

export async function seedGitHubComment(params: {
  organizationId: string;
  branchId: string;
  label: string;
  /** Comments seeded on the one thread, all by `author`; defaults to 1. */
  commentCount?: number;
  /** Every seeded comment's `createdAt`; the column default when unset. */
  createdAt?: Date;
  author: {
    userId: string;
    providerUserId: string;
    providerLogin: string;
    displayName: string;
    providerDetail: Prisma.InputJsonObject | null;

    organizationId?: string;
  };
}): Promise<void> {
  const pullRequestDetailId = await seedPullRequestDetail(
    params.organizationId,
    params.branchId,
    params.label
  );
  await withDb(async (db) => {
    const externalAuthor = await db.externalCommentAuthor.create({
      data: {
        organizationId: params.author.organizationId ?? params.organizationId,
        provider: ExternalCommentProvider.GITHUB,
        providerUserId: params.author.providerUserId,
        providerLogin: params.author.providerLogin,
        normalizedProviderLogin: params.author.providerLogin.toLowerCase(),
        displayName: params.author.displayName,
        userId: params.author.userId,
        ...(params.author.providerDetail
          ? { providerDetail: params.author.providerDetail }
          : {}),
      },
      select: { id: true },
    });
    const thread = await db.commentThread.create({
      data: {
        organizationId: params.organizationId,
        artifactId: params.branchId,
        source: ThreadSource.Github,
      },
      select: { id: true },
    });
    await db.gitHubCommentThreadProjection.create({
      data: {
        threadId: thread.id,
        branchArtifactId: params.branchId,
        pullRequestDetailId,
        threadKind: GitHubCommentThreadKind.ISSUE_COMMENT,
      },
      select: { threadId: true },
    });
    const commentIds = Array.from({ length: params.commentCount ?? 1 }, () =>
      randomUUID()
    );
    await db.comment.createMany({
      data: commentIds.map((id) => ({
        id,
        threadId: thread.id,
        authorId: params.author.userId,
        body: {},
        bodyFormat: CommentBodyFormat.Markdown,
        ...(params.createdAt ? { createdAt: params.createdAt } : {}),
      })),
    });
    await db.gitHubCommentProjection.createMany({
      data: commentIds.map((commentId, index) => ({
        commentId,
        threadId: thread.id,
        externalAuthorId: externalAuthor.id,
        githubCommentId: `gh-comment-${params.label}-${index}`,
      })),
    });
  });
}

function readIdentitySql(
  organizationId: string,
  branchId: string
): Promise<IdentitySqlRow[]> {
  return withDb((db) =>
    db.$queryRaw<IdentitySqlRow[]>(Prisma.sql`
      SELECT
        list_owner.owner_key AS "ownerKey",
        list_owner.owner_label AS "ownerLabel",
        list_owner.owner_availability AS "ownerAvailability"
      FROM artifacts a
      INNER JOIN branch_detail b
        ON b.artifact_id = a.id
      ${branchListOwnerJoinSql()}
      CROSS JOIN LATERAL (SELECT ${branchListOwnerColumnsSql()}) list_owner
      WHERE a.organization_id = ${organizationId}::uuid
        AND a.id = ${branchId}::uuid
        AND a.type = ${ArtifactType.BRANCH}::"ArtifactType"
    `)
  );
}

function readIdentityJs(
  organizationId: string,
  branchId: string
): Promise<BranchIdentityProjection | undefined> {
  return withDb(async (db) => {
    const evidence: SessionBranchIdentityEvidence[] = [];
    await getSessionUsageByBranch(db, organizationId, [branchId], {
      identityEvidenceOut: evidence,
    });
    const row = await db.artifact.findUniqueOrThrow({
      where: { id: branchId },
      select: {
        assigneeId: true,
        branch: { select: { firstPushedAt: true } },

        pullRequestDetails: {
          select: { id: true, authorLogin: true },
          orderBy: branchPullRequestDetailOrderBy,
        },
      },
    });
    const projections = await resolveBranchIdentities(
      db,
      organizationId,

      identityInputs([
        {
          id: branchId,
          assigneeId: row.assigneeId,
          branch: { firstPushedAt: row.branch?.firstPushedAt ?? null },
          pullRequestDetails: row.pullRequestDetails,
        },
      ]),
      evidence
    );
    return projections.get(branchId);
  });
}

function expectedSqlRow(js: BranchIdentityProjection): IdentitySqlRow {
  const owner = js.ownerIdentity.person;
  return {
    ownerKey: owner ? branchPersonKey(owner) : BRANCH_OWNER_UNATTRIBUTED_LABEL,
    ownerLabel: owner ? personLabel(owner) : BRANCH_OWNER_UNATTRIBUTED_LABEL,
    ownerAvailability: js.ownerIdentity.availability,
  };
}

export async function readIdentityProjections(
  organizationId: string,
  branchId: string
): Promise<{ sql: IdentitySqlRow; expected: IdentitySqlRow }> {
  await withDb.tx((tx) => seedBranchOwners(tx, organizationId, [branchId]));
  const [rows, js] = await Promise.all([
    readIdentitySql(organizationId, branchId),
    readIdentityJs(organizationId, branchId),
  ]);
  const sql = rows[0];
  if (!(sql && js)) {
    throw new Error("readIdentityProjections: missing projection");
  }
  return { sql, expected: expectedSqlRow(js) };
}

export async function readAssignee(branchId: string): Promise<string | null> {
  const row = await withDb((db) =>
    db.artifact.findUniqueOrThrow({
      where: { id: branchId },
      select: { assigneeId: true },
    })
  );
  return row.assigneeId;
}
