import "server-only";

import {
  BranchIdentityAvailability,
  type BranchPerson,
  type BranchPersonCandidate,
  BranchPersonProvider,
  branchPersonKey,
} from "@repo/api/src/types/branch-identity";
import { normalizeRepoFullName } from "@repo/api/src/types/branch-repository";
import { type PrismaClient, SourceOccurrenceType } from "@repo/database";
import { reconcileVerifiedProviderIdentity } from "@/app/branches/branch-read-service/collaborator-projection";
import {
  type BranchContributorEvidence,
  readBranchContributorEvidence,
} from "@/app/branches/branch-read-service/collaborator-source-evidence";
import { readVerifiedGitHubUserIds } from "@/app/branches/branch-read-service/verified-github-identity";
import { isGitHubShadowClerkId } from "@/app/comments/github-shadow-identity";
import { chunksOf } from "@/lib/chunks-of";
import { mapWithDbConcurrency } from "@/lib/db-fanout";
import { readPullRequestsByMergeCommit } from "@/lib/merge-commit-pull-request-population";
import { displayUserName } from "@/lib/user-display-name";
import type { EvidenceAuthor } from "./author-evidence-order";

type GitAuthorClient = Pick<
  PrismaClient,
  | "artifact"
  | "sourceOccurrence"
  | "commitDetail"
  | "pullRequestDetail"
  | "branchDetail"
  | "branchPushContribution"
  | "externalCommentAuthor"
  | "gitHubUserConnection"
  | "user"
  | "$queryRaw"
>;

export type GitAuthor = EvidenceAuthor;

export const GIT_AUTHOR_READ_CHUNK_SIZE = 1000;

export async function resolveGitAuthorsByDefinitionHash(
  db: GitAuthorClient,
  organizationId: string,
  definitionHashes: readonly string[]
): Promise<Map<string, GitAuthor[]>> {
  const byHash = new Map<string, GitAuthor[]>();
  const occurrences = await readRepositoryOccurrences(
    db,
    organizationId,
    definitionHashes
  );
  if (occurrences.length === 0) {
    return byHash;
  }
  const commits = distinctCommits(occurrences);
  const { branchIdsByCommit, recordedAtByCommit } = await readCoveringBranchIds(
    db,
    organizationId,
    commits
  );
  const coveringBranchIds = [
    ...new Set([...branchIdsByCommit.values()].flat()),
  ].sort();
  const evidenceByBranch = await readEvidenceChunks(
    db,
    organizationId,
    coveringBranchIds
  );
  const exactPushers = await readExactPushers(
    db,
    organizationId,
    coveringBranchIds,
    commits
  );
  const candidatesByCommit = new Map<string, BranchPersonCandidate[]>();
  for (const [commit, branchIds] of branchIdsByCommit) {
    candidatesByCommit.set(
      commit,
      commitCandidates(
        branchIds,
        evidenceByBranch,
        exactPushers.get(commit) ?? new Set()
      )
    );
  }
  const peopleByCommit = await resolvePeople(
    db,
    organizationId,
    candidatesByCommit
  );
  for (const occurrence of occurrences) {
    const recordedAt = recordedAtByCommit.get(occurrence.commit);
    if (!recordedAt) {
      continue;
    }
    const authors = byHash.get(occurrence.definitionHash) ?? [];
    for (const person of peopleByCommit.get(occurrence.commit) ?? []) {
      const known = authors.find((author) => author.key === person.key);
      if (!known) {
        authors.push({ ...person, evidenceAt: recordedAt });
      } else if (recordedAt < known.evidenceAt) {
        known.evidenceAt = recordedAt;
      }
    }
    if (authors.length > 0) {
      byHash.set(occurrence.definitionHash, authors);
    }
  }
  return byHash;
}

type RepositoryOccurrence = {
  definitionHash: string;
  commit: string;
  repoFullName: string;
  sha: string;
};

type CommitRef = { key: string; repoFullName: string; sha: string };

async function readRepositoryOccurrences(
  db: GitAuthorClient,
  organizationId: string,
  definitionHashes: readonly string[]
): Promise<RepositoryOccurrence[]> {
  const pages = await mapWithDbConcurrency(
    chunksOf([...new Set(definitionHashes)], GIT_AUTHOR_READ_CHUNK_SIZE),
    (chunk) =>
      db.sourceOccurrence.findMany({
        where: {
          organizationId,
          occurrenceType: SourceOccurrenceType.repository,
          definitionVersion: { organizationId, definitionHash: { in: chunk } },
        },
        select: {
          repoFullName: true,
          repoCommit: true,
          definitionVersion: { select: { definitionHash: true } },
        },
        orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      })
  );
  const occurrences: RepositoryOccurrence[] = [];
  for (const row of pages.flat()) {
    const repoFullName = row.repoFullName
      ? normalizeRepoFullName(row.repoFullName)
      : "";
    const sha = row.repoCommit?.toLowerCase() ?? "";
    if (repoFullName && sha) {
      occurrences.push({
        definitionHash: row.definitionVersion.definitionHash,
        commit: commitKey(repoFullName, sha),
        repoFullName,
        sha,
      });
    }
  }
  return occurrences;
}

function distinctCommits(
  occurrences: readonly RepositoryOccurrence[]
): CommitRef[] {
  const commits = new Map<string, CommitRef>();
  for (const occurrence of occurrences) {
    commits.set(occurrence.commit, {
      key: occurrence.commit,
      repoFullName: occurrence.repoFullName,
      sha: occurrence.sha,
    });
  }
  return [...commits.values()];
}

async function readCoveringBranchIds(
  db: GitAuthorClient,
  organizationId: string,
  commits: readonly CommitRef[]
): Promise<{
  branchIdsByCommit: Map<string, string[]>;
  recordedAtByCommit: Map<string, Date>;
}> {
  const mergedBy = new Map<string, Set<string>>();
  const observedOn = new Map<string, Set<string>>();
  const commitRecordedAt = new Map<string, Date>();
  const add = (into: Map<string, Set<string>>, key: string, id: string) => {
    const ids = into.get(key) ?? new Set<string>();
    ids.add(id);
    into.set(key, ids);
  };
  const pages = await mapWithDbConcurrency(
    chunksOf(commits, GIT_AUTHOR_READ_CHUNK_SIZE),
    async (chunk) => {
      const commitRows = await db.commitDetail.findMany({
        where: {
          organizationId,
          OR: chunk.map((commit) => ({
            repositoryFullName: commit.repoFullName,
            sha: commit.sha,
          })),
        },
        select: {
          repositoryFullName: true,
          sha: true,
          branchArtifactId: true,
          createdAt: true,
        },
      });
      const pullRequests = await readPullRequestsByMergeCommit(
        db,
        organizationId,
        chunk.map((commit) => commit.sha)
      );
      return {
        keys: new Set(chunk.map((c) => c.key)),
        commitRows,
        pullRequests,
      };
    }
  );
  for (const { keys, commitRows, pullRequests } of pages) {
    for (const row of commitRows) {
      const key = commitKey(
        normalizeRepoFullName(row.repositoryFullName),
        row.sha
      );
      add(observedOn, key, row.branchArtifactId);
      earliest(commitRecordedAt, key, row.createdAt);
    }
    for (const pullRequest of pullRequests) {
      if (!pullRequest.repositoryFullName) {
        continue;
      }
      const key = commitKey(
        normalizeRepoFullName(pullRequest.repositoryFullName),
        pullRequest.mergeCommitSha?.toLowerCase() ?? ""
      );
      if (keys.has(key)) {
        add(mergedBy, key, pullRequest.branchArtifactId);
      }
    }
  }
  const branchCreatedAt = await readBranchCreatedAt(db, organizationId, [
    ...new Set([...mergedBy.values()].flatMap((ids) => [...ids])),
  ]);
  return coveringBranches(
    mergedBy,
    observedOn,
    commitRecordedAt,
    branchCreatedAt
  );
}

async function readEvidenceChunks(
  db: GitAuthorClient,
  organizationId: string,
  branchIds: readonly string[]
): Promise<Map<string, BranchContributorEvidence>> {
  const pages = await mapWithDbConcurrency(
    chunksOf(branchIds, GIT_AUTHOR_READ_CHUNK_SIZE),
    (chunk) =>
      readBranchContributorEvidence(db, organizationId, chunk, {
        includeDeleted: true,
      })
  );
  const evidence = new Map<string, BranchContributorEvidence>();
  for (const page of pages) {
    for (const [branchId, entry] of page) {
      evidence.set(branchId, entry);
    }
  }
  return evidence;
}

function commitCandidates(
  branchIds: readonly string[],
  evidenceByBranch: ReadonlyMap<string, BranchContributorEvidence>,
  exactPusherIds: ReadonlySet<string>
): BranchPersonCandidate[] {
  const evidence = branchIds.flatMap((id) => {
    const entry = evidenceByBranch.get(id);
    return entry ? [entry] : [];
  });
  const authors = evidence.flatMap((entry) => entry.authors);
  if (authors.length > 0) {
    return authors;
  }
  if (
    evidence.some(
      (entry) =>
        entry.authorAvailability !== BranchIdentityAvailability.Complete
    )
  ) {
    return [];
  }
  return evidence
    .flatMap((entry) => entry.pushes)
    .filter(
      (candidate) =>
        candidate.person?.provider === BranchPersonProvider.GitHub &&
        exactPusherIds.has(candidate.person.id)
    );
}

async function readExactPushers(
  db: GitAuthorClient,
  organizationId: string,
  branchIds: readonly string[],
  commits: readonly CommitRef[]
): Promise<Map<string, Set<string>>> {
  const keys = new Set(commits.map((commit) => commit.key));
  const shas = [...new Set(commits.map((commit) => commit.sha))];
  const shaChunks = chunksOf(shas, GIT_AUTHOR_READ_CHUNK_SIZE);
  const pairs = chunksOf(branchIds, GIT_AUTHOR_READ_CHUNK_SIZE).flatMap(
    (branchChunk) => shaChunks.map((shaChunk) => ({ branchChunk, shaChunk }))
  );
  const pages = await mapWithDbConcurrency(pairs, ({ branchChunk, shaChunk }) =>
    db.branchPushContribution.findMany({
      where: {
        organizationId,
        branchArtifactId: { in: branchChunk },
        afterSha: { in: shaChunk },
      },
      select: {
        repositoryFullName: true,
        afterSha: true,
        providerUserId: true,
      },
    })
  );
  const pushers = new Map<string, Set<string>>();
  for (const row of pages.flat()) {
    const key = commitKey(
      normalizeRepoFullName(row.repositoryFullName),
      row.afterSha.toLowerCase()
    );
    if (keys.has(key)) {
      const ids = pushers.get(key) ?? new Set<string>();
      ids.add(row.providerUserId);
      pushers.set(key, ids);
    }
  }
  return pushers;
}

async function resolvePeople(
  db: GitAuthorClient,
  organizationId: string,
  candidatesByCommit: ReadonlyMap<string, BranchPersonCandidate[]>
): Promise<Map<string, Omit<GitAuthor, "evidenceAt">[]>> {
  const providerIds = new Set<string>();
  for (const candidates of candidatesByCommit.values()) {
    for (const candidate of candidates) {
      if (candidate.person?.provider === BranchPersonProvider.GitHub) {
        providerIds.add(candidate.person.id);
      }
    }
  }
  const verified = await readVerifiedGitHubUserIds(db, organizationId, [
    ...providerIds,
  ]);
  const reconciled = new Map(
    [...candidatesByCommit].map(([commit, candidates]) => [
      commit,
      candidates.map((candidate) =>
        currentlyVerified(
          reconcileVerifiedProviderIdentity(candidate, verified).person,
          verified
        )
      ),
    ])
  );
  const users = await readOrgUserNames(db, organizationId, reconciled);
  const byCommit = new Map<string, Omit<GitAuthor, "evidenceAt">[]>();
  for (const [commit, people] of reconciled) {
    const authors: Omit<GitAuthor, "evidenceAt">[] = [];
    for (const person of people) {
      const author = person ? authorOf(person, users) : null;
      if (author && !authors.some((known) => known.key === author.key)) {
        authors.push(author);
      }
    }
    byCommit.set(commit, authors);
  }
  return byCommit;
}

function currentlyVerified(
  person: BranchPerson | null | undefined,
  verified: ReadonlyMap<string, string>
): BranchPerson | null | undefined {
  if (
    !person?.userId ||
    person.provider !== BranchPersonProvider.GitHub ||
    verified.get(person.id) === person.userId
  ) {
    return person;
  }
  const { userId: _stale, ...external } = person;
  return external;
}

async function readOrgUserNames(
  db: GitAuthorClient,
  organizationId: string,
  reconciled: ReadonlyMap<string, (BranchPerson | null | undefined)[]>
): Promise<Map<string, string>> {
  const userIds = new Set<string>();
  for (const people of reconciled.values()) {
    for (const person of people) {
      if (person?.userId) {
        userIds.add(person.userId);
      }
    }
  }
  const userPages = await mapWithDbConcurrency(
    chunksOf([...userIds], GIT_AUTHOR_READ_CHUNK_SIZE),
    (chunk) =>
      db.user.findMany({
        where: { organizationId, id: { in: chunk } },
        select: {
          id: true,
          clerkId: true,
          email: true,
          firstName: true,
          lastName: true,
        },
      })
  );
  const users = new Map<string, string>();
  for (const row of userPages.flat()) {
    if (!isGitHubShadowClerkId(row.clerkId)) {
      users.set(row.id, displayUserName(row));
    }
  }
  return users;
}

function authorOf(
  person: BranchPerson,
  orgUserNames: ReadonlyMap<string, string>
): Omit<GitAuthor, "evidenceAt"> {
  const orgUserName = person.userId
    ? orgUserNames.get(person.userId)
    : undefined;
  if (person.userId && orgUserName !== undefined) {
    return { key: branchPersonKey(person), name: orgUserName };
  }
  const { userId: _unverified, ...external } = person;
  return {
    key: branchPersonKey(external),
    name: external.displayName ?? external.login ?? external.id,
  };
}

function commitKey(repoFullName: string, sha: string): string {
  return `${repoFullName}\0${sha}`;
}

function earliest(into: Map<string, Date>, key: string, at: Date): void {
  const known = into.get(key);
  if (!known || at < known) {
    into.set(key, at);
  }
}

async function readBranchCreatedAt(
  db: GitAuthorClient,
  organizationId: string,
  branchIds: readonly string[]
): Promise<Map<string, Date>> {
  const pages = await mapWithDbConcurrency(
    chunksOf(branchIds, GIT_AUTHOR_READ_CHUNK_SIZE),
    (chunk) =>
      db.artifact.findMany({
        where: { organizationId, id: { in: chunk } },
        select: { id: true, createdAt: true },
      })
  );
  return new Map(pages.flat().map((row) => [row.id, row.createdAt] as const));
}

function coveringBranches(
  mergedBy: ReadonlyMap<string, ReadonlySet<string>>,
  observedOn: ReadonlyMap<string, ReadonlySet<string>>,
  commitRecordedAt: ReadonlyMap<string, Date>,
  branchCreatedAt: ReadonlyMap<string, Date>
): {
  branchIdsByCommit: Map<string, string[]>;
  recordedAtByCommit: Map<string, Date>;
} {
  const branchIdsByCommit = new Map<string, string[]>();
  const recordedAtByCommit = new Map<string, Date>();
  for (const key of new Set([...mergedBy.keys(), ...observedOn.keys()])) {
    const merged = mergedBy.get(key);
    const ids = merged ?? observedOn.get(key) ?? new Set<string>();
    branchIdsByCommit.set(key, [...ids].sort());
    const recordedAt = commitRecordedAt.get(key);
    if (recordedAt) {
      earliest(recordedAtByCommit, key, recordedAt);
    }
    for (const id of merged ?? []) {
      const createdAt = branchCreatedAt.get(id);
      if (createdAt) {
        earliest(recordedAtByCommit, key, createdAt);
      }
    }
  }
  return { branchIdsByCommit, recordedAtByCommit };
}
