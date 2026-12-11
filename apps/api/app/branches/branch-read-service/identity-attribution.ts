import { ArtifactType } from "@repo/api/src/types/artifact";
import {
  type BranchCollaborators,
  type BranchOwnerIdentity,
  type BranchPersonCandidate,
  BranchPersonProvider,
} from "@repo/api/src/types/branch-identity";
import type { PrismaClient } from "@repo/database";
import {
  type DirectParticipationEntry,
  directParticipationService,
  type KnownThreadComment,
  mergeDirectArtifactPeople,
} from "@/app/artifacts/collaborators/direct-participation-service";
import { chunksOf } from "@/lib/chunks-of";
import type { BranchOwnerEvidence } from "./batch-session-link-evidence";
import { BRANCH_MEMBERSHIP_SESSION_LIMIT } from "./branch-membership-limit";
import {
  assigneeOwnerIdentity,
  type GitHubConnection,
  gitHubPersonForLogin,
  isPushMethod,
  ownerPersonForUser,
  type PushOwnerEvidence,
  projectOwner,
} from "./branch-owner-projection";
import {
  type BranchCommentEvidence,
  type NativeUser,
  projectBranchCollaborators,
} from "./collaborator-projection";
import {
  type BranchContributorEvidence,
  readBranchContributorEvidence,
} from "./collaborator-source-evidence";
import {
  attachSessionOwnerProfiles,
  collectBranchOwnerIds,
  type OwnerProfile,
  ownerDisplayNames,
  readOwnerDirectory,
  sessionOwnerProfileFromUser,
  sessionOwnerProfiles,
} from "./owner-attribution";
import {
  groupByBranch,
  readPageCommentEvidence,
} from "./page-comment-evidence";
import { readPushSessionCreators } from "./push-session-creator-read";
import {
  getBranchLifetimeUsage,
  getSessionUsageByBranch,
  type SessionBranchIdentityEvidence,
  type SessionUsage,
  type SessionUsageClient,
  type SessionUsageDateWindow,
} from "./session-usage-window";
import {
  BRANCH_IDENTITY_READ_CHUNK_SIZE,
  readGitHubIdentityConnections,
  readVerifiedGitHubUserIds,
} from "./verified-github-identity";

type BranchIdentityReadClient = Pick<
  PrismaClient,
  | "$queryRaw"
  | "artifact"
  | "comment"
  | "gitHubCommentProjection"
  | "gitHubUserConnection"
  | "user"
  | "branchDetail"
  | "pullRequestDetail"
  | "branchPushContribution"
  | "externalCommentAuthor"
>;

export type BranchIdentityInput = {
  branchId: string;
  assigneeId: string | null;
  firstPushedAt: Date | null;
  associatedPullRequestCount: number;
  pullRequestAuthorLogins?: readonly string[];
};

export type BranchIdentityProjection = {
  ownerIdentity: BranchOwnerIdentity;
  collaborators: BranchCollaborators;
};

export async function resolveBranchIdentities(
  db: BranchIdentityReadClient,
  organizationId: string,
  branches: readonly BranchIdentityInput[],
  linkEvidence: readonly SessionBranchIdentityEvidence[],
  options: {
    directParticipationOut?: Map<string, DirectParticipationEntry>;
    sessionOwnerIds?: Iterable<string>;
    ownerProfilesOut?: Map<string, OwnerProfile>;
    ownerEvidenceByBranch?: ReadonlyMap<string, BranchOwnerEvidence>;
    sessionCommentRowsByBranch?: ReadonlyMap<
      string,
      readonly { authorId: string }[]
    >;
  } = {}
): Promise<Map<string, BranchIdentityProjection>> {
  if (branches.length === 0) {
    return new Map();
  }
  const sessionIdsByBranch = new Map<string, Set<string>>();
  const linksByBranch = groupByBranch(linkEvidence, (link) => [link.targetId]);
  for (const link of linkEvidence) {
    const sessionIds =
      sessionIdsByBranch.get(link.targetId) ?? new Set<string>();
    sessionIds.add(link.sourceId);
    sessionIdsByBranch.set(link.targetId, sessionIds);
  }
  const branchIds = branches.map((branch) => branch.branchId);
  const branchComments = new Map<string, KnownThreadComment[]>();
  const [evidenceByBranch, contributorByBranch, pusherBySessionId] =
    await Promise.all([
      readPageCommentEvidence(
        db,
        organizationId,
        branches,
        sessionIdsByBranch,
        options.sessionCommentRowsByBranch,
        branchComments
      ),
      readBranchContributorEvidence(db, organizationId, branchIds),
      readPushSessionCreators(
        db,
        organizationId,
        projectedPushSessionIds(linkEvidence, options.ownerEvidenceByBranch)
      ),
    ]);
  const providerIds = collectContributorProviderIds(
    evidenceByBranch,
    contributorByBranch
  );
  const userIds = ownerUserIds(branches, options.ownerEvidenceByBranch);
  for (const link of linkEvidence) {
    const pusherUserId = pusherBySessionId.get(link.sourceId);
    if (pusherUserId && isPushMethod(link.branchParticipationMethod)) {
      userIds.add(pusherUserId);
    }
  }
  for (const evidence of evidenceByBranch.values()) {
    for (const comment of [
      ...evidence.branchComments,
      ...evidence.sessionComments,
    ]) {
      userIds.add(comment.authorId);
    }
  }
  const authorLogins = collectPullRequestAuthorLogins(branches);
  const [connections, verifiedGitHubUserIds, directByArtifact] =
    await Promise.all([
      readGitHubIdentityConnections(
        db,
        organizationId,
        [...userIds],
        [],
        false,
        [...authorLogins]
      ),
      readVerifiedGitHubUserIds(db, organizationId, providerIds),
      readDirectBranchParticipation(
        db,
        organizationId,
        branchIds,
        branchComments
      ),
    ]);
  for (const [artifactId, entry] of directByArtifact) {
    options.directParticipationOut?.set(artifactId, entry);
  }
  const profileUserIds = profileUserIdsFor(
    userIds,
    options.sessionOwnerIds,
    connections
  );
  const users = await readIdentityChunks([...profileUserIds], (idChunk) =>
    db.user.findMany({
      where: { organizationId, id: { in: idChunk } },
      select: {
        id: true,
        clerkId: true,
        email: true,
        firstName: true,
        lastName: true,
        avatarUrl: true,
      },
    })
  );
  const usersById = new Map(users.map((user) => [user.id, user]));
  fillOwnerProfiles(users, options.ownerProfilesOut);
  const connectionsByUserId = new Map(
    connections.map((connection) => [connection.userId, connection])
  );
  const connectionsByLogin = new Map(
    connections.map((connection) => [connection.login, connection])
  );
  const projections = new Map<string, BranchIdentityProjection>();
  for (const branch of branches) {
    const ownerEvidence = options.ownerEvidenceByBranch?.get(branch.branchId);
    const ownerLinks = withPushers(
      linksByBranch.get(branch.branchId),
      pusherBySessionId
    );
    const ownerIdentity = assigneeOwnerIdentity(
      branch.assigneeId,
      connectionsByUserId,
      usersById
    );
    const observedOwnerIdentity = ownerEvidence
      ? {
          availability: ownerEvidence.observedAvailability,
          person: ownerPersonForUser(
            ownerEvidence.observedUserId,
            connectionsByUserId,
            usersById
          ),
        }
      : projectOwner(branch, connectionsByUserId, usersById, ownerLinks);
    projections.set(branch.branchId, {
      ownerIdentity,
      collaborators: projectBranchCollaborators({
        associatedPullRequestCount: branch.associatedPullRequestCount,
        ownerIdentity: observedOwnerIdentity,
        evidence: evidenceByBranch.get(branch.branchId),
        contributors: contributorByBranch.get(branch.branchId),
        pullRequestAuthors: pullRequestAuthorCandidates(
          branch,
          connectionsByLogin,
          usersById
        ),
        usersById,
        verifiedGitHubUserIds,
      }),
    });
  }
  mergeBranchDirectParticipation(projections, directByArtifact);
  return projections;
}

function collectPullRequestAuthorLogins(
  branches: readonly BranchIdentityInput[]
): Set<string> {
  const logins = new Set<string>();
  for (const branch of branches) {
    for (const login of branch.pullRequestAuthorLogins ?? []) {
      logins.add(login);
    }
  }
  return logins;
}

function profileUserIdsFor(
  userIds: ReadonlySet<string>,
  sessionOwnerIds: Iterable<string> | undefined,
  connections: readonly { userId: string }[]
): Set<string> {
  const ids = new Set(userIds);
  for (const ownerId of sessionOwnerIds ?? []) {
    ids.add(ownerId);
  }
  for (const connection of connections) {
    ids.add(connection.userId);
  }
  return ids;
}

type BranchIdentityRow = {
  id: string;
  assigneeId: string | null;
  branch: { firstPushedAt: Date | null };
  pullRequestDetails: readonly { authorLogin?: string | null }[];
};

type BranchIdentityClient = BranchIdentityReadClient & SessionUsageClient;

export async function resolveBranchListIdentityData(
  db: BranchIdentityClient,
  organizationId: string,
  rows: readonly BranchIdentityRow[],
  dateWindow: SessionUsageDateWindow | undefined,
  preloaded?: BranchListIdentityData
): Promise<BranchListIdentityData> {
  const evidence: SessionBranchIdentityEvidence[] = [];
  const usage = await getBranchLifetimeUsage(
    db,
    organizationId,
    rows.map((row) => row.id),
    dateWindow,
    preloaded ? undefined : evidence,
    { includeLifecycleEvents: false, includeSessionPhaseSegments: false }
  );
  const ownerProfiles = new Map<string, OwnerProfile>();
  for (const previousUsage of preloaded?.lifetime.values() ?? []) {
    for (const [sessionId, profile] of previousUsage.sessionOwnerProfileById) {
      const ownerId = previousUsage.sessionOwnerById.get(sessionId);
      if (ownerId) {
        ownerProfiles.set(ownerId, profile);
      }
    }
  }
  const identityByBranch =
    preloaded?.identityByBranch ??
    (await resolveBranchIdentities(
      db,
      organizationId,
      identityInputs(rows),
      evidence,
      {
        sessionOwnerIds: describedSessionOwnerIds(usage.lifetime),
        ownerProfilesOut: ownerProfiles,
      }
    ));
  attachSessionOwnerProfiles(usage.lifetime, ownerProfiles);
  attachSessionOwnerProfiles(usage.windowed, ownerProfiles);
  return { ...usage, identityByBranch };
}

export async function resolveBranchDetailIdentityData(
  db: BranchIdentityClient,
  organizationId: string,
  row: BranchIdentityRow
): Promise<{
  usageByBranch: Map<string, SessionUsage>;
  identityByBranch: Map<string, BranchIdentityProjection>;
  nameById: Map<string, string>;
}> {
  const evidence: SessionBranchIdentityEvidence[] = [];
  const usageByBranch = await getSessionUsageByBranch(
    db,
    organizationId,
    [row.id],
    { identityEvidenceOut: evidence }
  );
  const [identityByBranch, ownerDirectory] = await Promise.all([
    resolveBranchIdentities(
      db,
      organizationId,
      identityInputs([row]),
      evidence
    ),
    readOwnerDirectory(
      db,
      organizationId,
      collectBranchOwnerIds(usageByBranch)
    ),
  ]);
  attachSessionOwnerProfiles(
    usageByBranch,
    sessionOwnerProfiles(ownerDirectory)
  );
  return {
    usageByBranch,
    identityByBranch,
    nameById: ownerDisplayNames(ownerDirectory),
  };
}

export function identityInputs(
  rows: readonly BranchIdentityRow[]
): BranchIdentityInput[] {
  return rows.map((row) => ({
    branchId: row.id,
    assigneeId: row.assigneeId,
    firstPushedAt: row.branch.firstPushedAt,
    associatedPullRequestCount: row.pullRequestDetails.length,
    pullRequestAuthorLogins: row.pullRequestDetails
      .map((pullRequest) => pullRequest.authorLogin)
      .filter((login): login is string => Boolean(login)),
  }));
}

function describedSessionOwnerIds(
  lifetime: Map<string, SessionUsage>
): Set<string> {
  const ownerIds = new Set<string>();
  for (const usage of lifetime.values()) {
    for (const session of usage.sessions.slice(
      0,
      BRANCH_MEMBERSHIP_SESSION_LIMIT
    )) {
      const ownerId = usage.sessionOwnerById.get(session.sessionId);
      if (ownerId) {
        ownerIds.add(ownerId);
      }
    }
  }
  return ownerIds;
}

function fillOwnerProfiles(
  users: readonly NativeUser[],
  out: Map<string, OwnerProfile> | undefined
): void {
  if (!out) {
    return;
  }
  for (const user of users) {
    const profile = sessionOwnerProfileFromUser(user);
    if (profile) {
      out.set(user.id, profile);
    }
  }
}

async function readIdentityChunks<T>(
  ids: readonly string[],
  readChunk: (ids: string[]) => Promise<T[]>
): Promise<T[]> {
  const chunks = chunksOf(ids, BRANCH_IDENTITY_READ_CHUNK_SIZE);
  const rows: T[] = [];
  for (const chunk of chunks.length > 0 ? chunks : [[]]) {
    rows.push(...(await readChunk(chunk)));
  }
  return rows;
}

function pullRequestAuthorCandidates(
  branch: BranchIdentityInput,
  connectionsByLogin: ReadonlyMap<string, GitHubConnection>,
  usersById: ReadonlyMap<string, NativeUser>
): BranchPersonCandidate[] {
  const candidates: BranchPersonCandidate[] = [];
  const seen = new Set<string>();
  for (const login of branch.pullRequestAuthorLogins ?? []) {
    if (seen.has(login)) {
      continue;
    }
    seen.add(login);
    const person = gitHubPersonForLogin(login, connectionsByLogin, usersById);
    if (person) {
      candidates.push({ person, actorType: person.actorType });
    }
  }
  return candidates;
}

function collectContributorProviderIds(
  comments: ReadonlyMap<string, BranchCommentEvidence>,
  contributors: ReadonlyMap<string, BranchContributorEvidence>
): string[] {
  const ids = new Set<string>();
  for (const evidence of comments.values()) {
    for (const comment of evidence.githubComments) {
      if (comment.externalAuthor) {
        ids.add(comment.externalAuthor.providerUserId);
      }
    }
  }
  for (const evidence of contributors.values()) {
    for (const candidate of [...evidence.authors, ...evidence.pushes]) {
      if (candidate.person?.provider === BranchPersonProvider.GitHub) {
        ids.add(candidate.person.id);
      }
    }
  }
  return [...ids];
}

export type BranchListIdentityData = {
  windowed: Map<string, SessionUsage>;
  lifetime: Map<string, SessionUsage>;
  identityByBranch: Map<string, BranchIdentityProjection>;
};

async function readDirectBranchParticipation(
  db: BranchIdentityReadClient,
  organizationId: string,
  artifactIds: readonly string[],
  knownComments: ReadonlyMap<string, readonly KnownThreadComment[]>
): Promise<ReadonlyMap<string, DirectParticipationEntry>> {
  const entries = await directParticipationService.read(
    db,
    organizationId,
    ArtifactType.Branch,
    artifactIds,
    knownComments
  );
  return new Map(entries.map((entry) => [entry.artifactId, entry]));
}

function mergeBranchDirectParticipation(
  projections: Map<string, BranchIdentityProjection>,
  directByArtifact: ReadonlyMap<string, DirectParticipationEntry>
): void {
  for (const [artifactId, projection] of projections) {
    const direct = directByArtifact.get(artifactId);
    if (direct) {
      projection.collaborators = mergeDirectArtifactPeople(
        projection.collaborators,
        direct.collaborators
      );
    }
  }
}

function projectedPushSessionIds(
  linkEvidence: readonly SessionBranchIdentityEvidence[],
  ownerEvidenceByBranch: ReadonlyMap<string, BranchOwnerEvidence> | undefined
): string[] {
  return linkEvidence
    .filter(
      (link) =>
        isPushMethod(link.branchParticipationMethod) &&
        !ownerEvidenceByBranch?.has(link.targetId)
    )
    .map((link) => link.sourceId);
}

function withPushers(
  links: readonly SessionBranchIdentityEvidence[] | undefined,
  pusherBySessionId: ReadonlyMap<string, string | null>
): PushOwnerEvidence[] {
  return (links ?? []).map((link) => ({
    ...link,
    pusherUserId: pusherBySessionId.get(link.sourceId) ?? null,
  }));
}

function ownerUserIds(
  branches: readonly BranchIdentityInput[],
  ownerEvidenceByBranch: ReadonlyMap<string, BranchOwnerEvidence> | undefined
): Set<string> {
  const userIds = new Set<string>();
  for (const branch of branches) {
    if (branch.assigneeId) {
      userIds.add(branch.assigneeId);
    }
  }
  for (const owner of ownerEvidenceByBranch?.values() ?? []) {
    if (owner.observedUserId) {
      userIds.add(owner.observedUserId);
    }
  }
  return userIds;
}
