import { getResolvedGitPathAsync } from "../../server/operations/binary-path-overrides.js";
import type { DbHostAgentDatabase } from "../database/sqlite.js";

export function createStartupHistoricalBackfillTask(options: {
  isClosed: () => boolean;
  agentDatabase: Pick<DbHostAgentDatabase, "runHistoricalBackfill">;
  log: (scope: string, message: string) => void;
}): () => Promise<void> {
  const { isClosed, agentDatabase, log } = options;

  const runStartupHistoricalBackfill = async (): Promise<void> => {
    if (isClosed()) {
      return;
    }

    const gitPath = await getResolvedGitPathAsync();
    if (isClosed()) {
      return;
    }
    await agentDatabase
      .runHistoricalBackfill(gitPath, 50)
      .catch((e: unknown) =>
        log(
          "agent-enrichment",
          `Startup backfill failed: ${e instanceof Error ? e.message : String(e)}`
        )
      );
  };
  return runStartupHistoricalBackfill;
}
