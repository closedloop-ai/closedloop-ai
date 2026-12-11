import "server-only";

import { normalizeRepoFullName } from "@repo/api/src/types/branch-repository";
import { type PrismaClient, SourceOccurrenceType } from "@repo/database";
import { chunksOf } from "@/lib/chunks-of";
import { mapWithDbConcurrency } from "@/lib/db-fanout";
import { AUTHORED_REVISION_SOURCE } from "./authored-revision-source";

type PriorRecordClient = Pick<
  PrismaClient,
  | "definitionVersion"
  | "agentComponentVersion"
  | "sourceOccurrence"
  | "commitDetail"
>;

export const PRIOR_RECORD_READ_CHUNK_SIZE = 1000;

export async function readEarliestPriorRecordTimes(
  db: PriorRecordClient,
  organizationId: string,
  definitionHashes: readonly string[]
): Promise<Map<string, Date>> {
  const pages = await mapWithDbConcurrency(
    chunksOf([...new Set(definitionHashes)], PRIOR_RECORD_READ_CHUNK_SIZE),
    (chunk) => readChunk(db, organizationId, chunk)
  );
  const earliest = new Map<string, Date>();
  const commitTimes = await readCommitTimes(
    db,
    organizationId,
    pages.flatMap((page) => page.commits)
  );
  for (const page of pages) {
    for (const record of page.records) {
      keepEarliest(earliest, record.hash, record.at);
    }
    for (const commit of page.commits) {
      keepEarliest(
        earliest,
        commit.hash,
        commitTimes.get(commit.key) ?? commit.createdAt
      );
    }
  }
  return earliest;
}

type PriorRecord = { hash: string; at: Date };
type CommitRecord = {
  hash: string;
  key: string;
  repoFullName: string;
  sha: string;
  createdAt: Date;
};

async function readChunk(
  db: PriorRecordClient,
  organizationId: string,
  chunk: readonly string[]
): Promise<{ records: PriorRecord[]; commits: CommitRecord[] }> {
  const definitionVersion = {
    organizationId,
    definitionHash: { in: [...chunk] },
  };
  const versions = await db.definitionVersion.findMany({
    where: definitionVersion,
    select: { definitionHash: true, firstSeenAt: true },
  });
  const revisions = await db.agentComponentVersion.findMany({
    where: { organizationId, definitionVersion },
    select: {
      source: true,
      firstSeenAt: true,
      createdAt: true,
      definitionVersion: { select: { definitionHash: true } },
    },
  });
  const occurrences = await db.sourceOccurrence.findMany({
    where: { organizationId, definitionVersion },
    select: {
      occurrenceType: true,
      repoFullName: true,
      repoCommit: true,
      firstSeenAt: true,
      createdAt: true,
      definitionVersion: { select: { definitionHash: true } },
    },
  });
  const records: PriorRecord[] = versions.map((row) => ({
    hash: row.definitionHash,
    at: row.firstSeenAt,
  }));
  for (const row of revisions) {
    if (row.definitionVersion) {
      records.push({
        hash: row.definitionVersion.definitionHash,
        at:
          row.source === AUTHORED_REVISION_SOURCE
            ? row.createdAt
            : (row.firstSeenAt ?? row.createdAt),
      });
    }
  }
  const commits: CommitRecord[] = [];
  for (const row of occurrences) {
    const hash = row.definitionVersion.definitionHash;
    const commit = repositoryCommitOf(row);
    if (commit) {
      commits.push({ hash, createdAt: row.createdAt, ...commit });
    } else {
      records.push({ hash, at: row.firstSeenAt });
    }
  }
  return { records, commits };
}

function repositoryCommitOf(row: {
  occurrenceType: SourceOccurrenceType;
  repoFullName: string | null;
  repoCommit: string | null;
}): { key: string; repoFullName: string; sha: string } | null {
  if (row.occurrenceType !== SourceOccurrenceType.repository) {
    return null;
  }
  const repoFullName = row.repoFullName
    ? normalizeRepoFullName(row.repoFullName)
    : "";
  const sha = row.repoCommit?.toLowerCase() ?? "";
  return repoFullName && sha
    ? { key: commitKey(repoFullName, sha), repoFullName, sha }
    : null;
}

async function readCommitTimes(
  db: PriorRecordClient,
  organizationId: string,
  commits: readonly CommitRecord[]
): Promise<Map<string, Date>> {
  const distinct = [
    ...new Map(commits.map((commit) => [commit.key, commit])).values(),
  ];
  const rows = (
    await mapWithDbConcurrency(
      chunksOf(distinct, PRIOR_RECORD_READ_CHUNK_SIZE),
      (chunk) =>
        db.commitDetail.findMany({
          where: {
            organizationId,
            branch: { organizationId },
            committedAt: { not: null },
            OR: chunk.map((commit) => ({
              repositoryFullName: commit.repoFullName,
              sha: commit.sha,
            })),
          },
          select: { repositoryFullName: true, sha: true, committedAt: true },
        })
    )
  ).flat();
  const times = new Map<string, Date>();
  for (const row of rows) {
    if (row.committedAt) {
      keepEarliest(
        times,
        commitKey(
          normalizeRepoFullName(row.repositoryFullName),
          row.sha.toLowerCase()
        ),
        row.committedAt
      );
    }
  }
  return times;
}

function keepEarliest(byKey: Map<string, Date>, key: string, at: Date): void {
  const known = byKey.get(key);
  if (!known || at < known) {
    byKey.set(key, at);
  }
}

function commitKey(repoFullName: string, sha: string): string {
  return `${repoFullName}\0${sha}`;
}
