import { createClient } from "@libsql/client";
import {
  applyDesktopSeedPragmas,
  branchesDbPath,
  waitForTablesPresent,
} from "./desktop-seed-core.js";

const MODEL_USAGE_REQUIRED_TABLES = ["sessions", "token_usage"] as const;

export type ModelUsageSeed = {
  sessionId: string;
  models: readonly string[];
  topCostUsd?: number;
};

export async function seedModelUsage(
  userDataDir: string,
  seed: ModelUsageSeed,
  options: { schemaTimeoutMs?: number } = {}
): Promise<void> {
  const client = createClient({
    url: `file:${branchesDbPath(userDataDir)}`,
    intMode: "number",
  });
  try {
    await applyDesktopSeedPragmas(client);
    await waitForTablesPresent(
      client,
      MODEL_USAGE_REQUIRED_TABLES,
      options.schemaTimeoutMs ?? 30_000
    );

    const topCost = seed.topCostUsd ?? 12;
    await client.batch(
      seed.models.map((model, index) => ({
        sql: `INSERT INTO token_usage
                (session_id, model, input_tokens, output_tokens, cost_usd_estimated)
              VALUES (?, ?, ?, ?, ?)`,
        args: [
          seed.sessionId,
          model,
          10_000 - index * 500,
          4000 - index * 200,
          Number((topCost / (index + 1)).toFixed(4)),
        ],
      })),
      "write"
    );

    await client.execute("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    client.close();
  }
}
