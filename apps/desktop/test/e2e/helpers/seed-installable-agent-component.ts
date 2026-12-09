import { createHash } from "node:crypto";
import { createClient } from "@libsql/client";
import {
  applyDesktopSeedPragmas,
  branchesDbPath,
  SEED_SCHEMA_TIMEOUT_MS,
  waitForMigrationsApplied,
} from "./desktop-seed-core";

export type InstallableAgentComponentSeed = {
  id: string;
  kind: string;
  key: string;
  name: string;
  content: string;
  earlier?: readonly string[];
  harness: string;
};

function sha256(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export async function seedInstallableAgentComponent(
  userDataDir: string,
  seed: InstallableAgentComponentSeed
): Promise<void> {
  const client = createClient({
    url: `file:${branchesDbPath(userDataDir)}`,
    intMode: "number",
  });
  try {
    await applyDesktopSeedPragmas(client);
    await waitForMigrationsApplied(client, SEED_SCHEMA_TIMEOUT_MS);
    const now = Date.now();
    const observedAt = new Date(now).toISOString();
    const revisions = [seed.content, ...(seed.earlier ?? [])];
    await client.batch(
      [
        {
          sql: `INSERT INTO agent_components
                  (id, component_kind, external_id, component_key, name,
                   harness, source, description, content, content_hash,
                   resolved_state, first_seen_at, last_seen_at)
                VALUES (?, ?, ?, ?, ?, ?, 'local', ?, ?, ?, 'resolved', ?, ?)`,
          args: [
            seed.id,
            seed.kind,
            `${seed.kind}:${seed.key}`,
            seed.key,
            seed.name,
            seed.harness,
            seed.name,
            seed.content,
            sha256(seed.content),
            observedAt,
            observedAt,
          ],
        },
        ...revisions.map((text, index) => {
          const seenAt = new Date(now - index * 60_000).toISOString();
          return {
            sql: `INSERT INTO agent_component_versions
                    (id, component_kind, component_key, source, content_hash,
                     content, format, first_seen_at, last_seen_at)
                  VALUES (?, ?, ?, '', ?, ?, 'md', ?, ?)`,
            args: [
              `${seed.id}-v${index}`,
              seed.kind,
              seed.key,
              sha256(text),
              text,
              seenAt,
              seenAt,
            ],
          };
        }),
      ],
      "write"
    );
    await client.execute("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    client.close();
  }
}
