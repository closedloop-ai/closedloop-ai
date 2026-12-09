import { normalizeRepoFullName } from "@repo/api/src/types/branch";
import { Prisma, withDb } from "@repo/database";
import { v7 as uuidv7 } from "uuid";
import { POSTGRES_MAX_ACCEPTED_VERBATIM_BIND_PARAMETERS } from "@/lib/postgres-bind-parameters";

const OBSERVED_REPOSITORY_BINDS_PER_ROW = 8;

export const OBSERVED_REPOSITORY_UPSERT_CHUNK_SIZE = Math.floor(
  POSTGRES_MAX_ACCEPTED_VERBATIM_BIND_PARAMETERS /
    OBSERVED_REPOSITORY_BINDS_PER_ROW /
    2
);

export type ObservedRepositoryObservation = {
  repositoryFullName: string;
  observedSessionCount: number;
};

export async function recordObservedRepositories(input: {
  organizationId: string;
  observations: readonly ObservedRepositoryObservation[];
  now: Date;
}): Promise<void> {
  const rows = foldObservationRows(input.observations);
  if (rows.length === 0) {
    return;
  }
  for (
    let start = 0;
    start < rows.length;
    start += OBSERVED_REPOSITORY_UPSERT_CHUNK_SIZE
  ) {
    const chunk = rows.slice(
      start,
      start + OBSERVED_REPOSITORY_UPSERT_CHUNK_SIZE
    );
    const values = Prisma.join(
      chunk.map(
        (row) => Prisma.sql`(
          ${uuidv7()}::uuid,
          ${input.organizationId}::uuid,
          ${row.repositoryFullName},
          ${GitHubObservedRepositoryVerificationState.Pending},
          ${input.now},
          ${input.now},
          ${row.observedSessionCount},
          ${input.now}
        )`
      )
    );
    await withDb((db) =>
      db.$executeRaw(Prisma.sql`
        INSERT INTO "github_observed_repository" (
          "id",
          "organization_id",
          "repository_full_name",
          "verification_state",
          "first_observed_at",
          "last_observed_at",
          "observed_session_count",
          "updated_at"
        )
        VALUES ${values}
        ON CONFLICT ("organization_id", "repository_full_name") DO UPDATE SET
          "last_observed_at" = EXCLUDED."last_observed_at",
          "observed_session_count" =
            "github_observed_repository"."observed_session_count"
            + EXCLUDED."observed_session_count",
          "updated_at" = EXCLUDED."updated_at"
      `)
    );
  }
}

function foldObservationRows(
  observations: readonly ObservedRepositoryObservation[]
): ObservedRepositoryObservation[] {
  const byFullName = new Map<string, number>();
  for (const observation of observations) {
    const repositoryFullName = normalizeRepoFullName(
      observation.repositoryFullName
    );
    if (repositoryFullName.length === 0) {
      continue;
    }
    const observed = Math.max(1, observation.observedSessionCount);
    byFullName.set(
      repositoryFullName,
      (byFullName.get(repositoryFullName) ?? 0) + observed
    );
  }
  return [...byFullName]
    .map(([repositoryFullName, observedSessionCount]) => ({
      repositoryFullName,
      observedSessionCount,
    }))
    .sort((left, right) =>
      left.repositoryFullName.localeCompare(right.repositoryFullName)
    );
}

export const GitHubObservedRepositoryVerificationState = {
  Pending: "pending",
  Verified: "verified",
  Denied: "denied",
} as const;
export type GitHubObservedRepositoryVerificationState =
  (typeof GitHubObservedRepositoryVerificationState)[keyof typeof GitHubObservedRepositoryVerificationState];
