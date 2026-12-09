import {
  applyDesktopBusyTimeout,
  applyDesktopSeedPragmas,
  openSeedClient,
  SEED_SCHEMA_TIMEOUT_MS,
  waitForMigrationsApplied,
} from "./desktop-seed-core";

export const SeedHarness = {
  Claude: "claude",
  Codex: "codex",
  OpenCode: "opencode",
} as const;
export type SeedHarness = (typeof SeedHarness)[keyof typeof SeedHarness];

export type HarnessSessionSurplusSeed = {
  harness: SeedHarness;
  count: number;
  idPrefix: string;
};

export async function seedHarnessSessionSurplus(
  userDataDir: string,
  seed: HarnessSessionSurplusSeed
): Promise<void> {
  const client = openSeedClient(userDataDir);
  try {
    await applyDesktopSeedPragmas(client);
    await waitForMigrationsApplied(client, SEED_SCHEMA_TIMEOUT_MS);
    const now = new Date().toISOString();
    const rows = Array.from({ length: seed.count }, (_unused, index) => ({
      sql: `INSERT INTO sessions
              (id, name, status, started_at, ended_at, updated_at,
               last_activity_at, harness, data_revision)
            VALUES (?, ?, 'inactive', ?, ?, ?, ?, ?, 1)`,
      args: [
        `${seed.idPrefix}${index}`,
        `${seed.idPrefix}${index}`,
        now,
        now,
        now,
        now,
        seed.harness,
      ],
    }));
    await client.batch(rows, "write");
    await client.execute("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    client.close();
  }
}

export async function countHarnessSessionRows(
  userDataDir: string,
  harness: SeedHarness
): Promise<number> {
  const client = openSeedClient(userDataDir);
  try {
    await applyDesktopBusyTimeout(client);
    const rs = await client.execute({
      sql: "SELECT COUNT(*) AS n FROM sessions WHERE harness = ?",
      args: [harness],
    });
    return Number(rs.rows[0]?.n ?? 0);
  } finally {
    client.close();
  }
}
