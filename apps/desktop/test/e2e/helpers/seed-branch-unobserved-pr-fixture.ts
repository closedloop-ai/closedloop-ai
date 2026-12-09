import { createClient } from "@libsql/client";
import {
  applyDesktopSeedPragmas,
  branchesDbPath,
  waitForMigrationsApplied,
} from "./desktop-seed-core";
import { branchArtifactId, seedNoPullRequestBranch } from "./seed-branches-db";

export type UnobservedPrBranchSeed = {
  repoFullName: string;
  branchName: string;
  sessionId: string;
  activityAt: string;
  prNumber: number;
};

export async function seedBranchWithUnobservedPullRequest(
  userDataDir: string,
  seed: UnobservedPrBranchSeed,
  options: { schemaTimeoutMs?: number } = {}
): Promise<void> {
  await seedNoPullRequestBranch(
    userDataDir,
    {
      activityAt: seed.activityAt,
      branchName: seed.branchName,
      repoFullName: seed.repoFullName,
      sessionId: seed.sessionId,
    },
    options
  );

  const client = createClient({
    url: `file:${branchesDbPath(userDataDir)}`,
    intMode: "number",
  });
  try {
    await applyDesktopSeedPragmas(client);
    await waitForMigrationsApplied(client, options.schemaTimeoutMs ?? 30_000);
    await client.batch(pullRequestEvidenceFor(seed), "write");
    await client.execute("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    client.close();
  }
}

export function seededBranchArtifactId(sessionId: string): string {
  return branchArtifactId(sessionId);
}

function pullRequestEvidenceFor(
  seed: UnobservedPrBranchSeed
): { sql: string; args: (string | number | null)[] }[] {
  const now = new Date().toISOString();
  return [
    {
      sql: `INSERT INTO pull_requests
              (id, session_id, pr_url, pr_number, repo_full_name, branch_name,
               observed_at, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [
        `pr-${seed.sessionId}`,
        seed.sessionId,
        `https://github.com/${seed.repoFullName}/pull/${seed.prNumber}`,
        seed.prNumber,
        seed.repoFullName,
        seed.branchName,
        now,
        now,
      ],
    },
  ];
}
