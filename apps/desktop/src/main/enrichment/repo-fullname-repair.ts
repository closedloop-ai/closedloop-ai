import { buildRepoResolver } from "../database/artifact-link-persistence.js";
import type { DesktopPrisma } from "../database/prisma-client.js";

export async function repairPollutedRepoFullNames(
  prisma: DesktopPrisma,
  log: (message: string) => void
): Promise<number> {
  const resolver = await buildRepoResolver(prisma.client);

  const bareRows = await prisma.client.$queryRawUnsafe<
    { repo_full_name: string }[]
  >(
    "SELECT DISTINCT repo_full_name FROM artifacts WHERE repo_full_name IS NOT NULL AND repo_full_name NOT LIKE '%/%'"
  );

  let repaired = 0;
  for (const { repo_full_name: bare } of bareRows) {
    const resolved = resolver(bare);
    const resolvedRepoFullName = resolved?.repoFullName ?? null;
    const resolvedGitDir = resolved?.gitDir ?? null;
    const affected = await prisma.write((client) =>
      client.$executeRawUnsafe(
        "UPDATE artifacts SET repo_full_name = $1, git_dir = COALESCE(git_dir, $2) WHERE repo_full_name = $3 AND repo_full_name NOT LIKE '%/%'",
        resolvedRepoFullName,
        resolvedGitDir,
        bare
      )
    );
    repaired += Number(affected ?? 0);
  }

  if (repaired > 0) {
    log(
      `boot: repaired ${repaired} artifact row(s) with a bare repo_full_name (FEA-2866)`
    );
  }

  const identityBackfilled = await prisma.write((client) =>
    client.$executeRawUnsafe(
      `UPDATE artifacts SET repo_full_name = (
         SELECT r.repo_full_name FROM repos r
         WHERE r.git_dir = artifacts.git_dir
           AND r.repo_full_name IS NOT NULL
           AND r.repo_full_name LIKE '%/%'
       )
       WHERE repo_full_name IS NULL
         AND git_dir IS NOT NULL
         AND EXISTS (
           SELECT 1 FROM repos r
           WHERE r.git_dir = artifacts.git_dir
             AND r.repo_full_name IS NOT NULL
             AND r.repo_full_name LIKE '%/%'
         )`
    )
  );
  const identityCount = Number(identityBackfilled ?? 0);
  repaired += identityCount;

  if (identityCount > 0) {
    log(
      `boot: backfilled ${identityCount} artifact row(s) with a canonical repo_full_name from git_dir (FEA-3371)`
    );
  }
  return repaired;
}
