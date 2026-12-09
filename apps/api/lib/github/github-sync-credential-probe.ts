import { withDb } from "@repo/database";
import type { GetGitHubSyncClientInput } from "@/lib/github/github-sync-client-pool";
import { findCoveringInstallation } from "@/lib/github/installation-repository-lookup";

export async function gitHubSyncPoolIsEmpty(
  input: GetGitHubSyncClientInput
): Promise<boolean> {
  const covering = await findCoveringInstallation(
    input.organizationId,
    `${input.target.owner}/${input.target.repo}`
  );
  if (covering) {
    return false;
  }
  const connection = await withDb((db) =>
    db.gitHubUserConnection.findFirst({
      where: { organizationId: input.organizationId },
      select: { id: true },
    })
  );
  return connection === null;
}
