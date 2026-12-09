import { createClient } from "@libsql/client";
import {
  applyDesktopBusyTimeout,
  applyDesktopSeedPragmas,
  branchesDbPath,
  SEED_SCHEMA_TIMEOUT_MS,
  waitForMigrationsApplied,
} from "./desktop-seed-core";

export type AgentComponentSeed = {
  id: string;
  kind: string;
  key: string;
  name: string;
  content: string;
  harness: string;
  source: string;
};

export async function waitForAgentComponentsSchema(
  userDataDir: string,
  timeoutMs = SEED_SCHEMA_TIMEOUT_MS
): Promise<void> {
  const client = createClient({
    url: `file:${branchesDbPath(userDataDir)}`,
    intMode: "number",
  });
  try {
    await applyDesktopBusyTimeout(client);
    await waitForMigrationsApplied(client, timeoutMs);
  } finally {
    client.close();
  }
}

export async function seedAgentComponent(
  userDataDir: string,
  seed: AgentComponentSeed,
  options: { schemaTimeoutMs?: number } = {}
): Promise<void> {
  const dbPath = branchesDbPath(userDataDir);
  const client = createClient({ url: `file:${dbPath}`, intMode: "number" });
  try {
    await applyDesktopSeedPragmas(client);
    await waitForMigrationsApplied(
      client,
      options.schemaTimeoutMs ?? SEED_SCHEMA_TIMEOUT_MS
    );

    const observedAt = new Date().toISOString();
    await client.batch(
      [
        {
          sql: `INSERT INTO agent_components
                  (id, component_kind, external_id, component_key, name,
                   harness, source, description, content, content_hash,
                   resolved_state, first_seen_at, last_seen_at)
                VALUES (?, ?, ?, ?, ?,
                        ?, ?, ?, ?, ?,
                        'resolved', ?, ?)`,
          args: [
            seed.id,
            seed.kind,
            `${seed.kind}:${seed.key}`,
            seed.key,
            seed.name,
            seed.harness,
            seed.source,
            seed.name,
            seed.content,
            contentHashFor(seed),
            observedAt,
            observedAt,
          ],
        },
      ],
      "write"
    );

    await client.execute("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    client.close();
  }
}

function contentHashFor(seed: AgentComponentSeed): string {
  return `seedhash-${seed.kind}-${seed.key}`;
}

export type AgentComponentProvenanceSeed = {
  id: string;
  componentKind: string;
  externalId: string;
  componentKey?: string;
  name?: string;
  harness?: string;
  source?: string | null;
  sourceUrl?: string | null;
  installPath?: string | null;
  packId?: string | null;
  scope?: string | null;
  projectPath?: string | null;
};

export async function seedAgentComponents(
  userDataDir: string,
  components: AgentComponentProvenanceSeed[],
  options: { schemaTimeoutMs?: number } = {}
): Promise<void> {
  const dbPath = branchesDbPath(userDataDir);
  const client = createClient({ url: `file:${dbPath}`, intMode: "number" });
  try {
    await applyDesktopSeedPragmas(client);
    await waitForMigrationsApplied(
      client,
      options.schemaTimeoutMs ?? SEED_SCHEMA_TIMEOUT_MS
    );

    const observedAt = new Date().toISOString();
    await client.batch(
      components.map((component) => ({
        sql: `INSERT INTO agent_components
                (id, component_kind, external_id, component_key, name, harness,
                 source, source_url, install_path, pack_id, scope, project_path,
                 resolved_state, first_seen_at, last_seen_at, uninstalled_at)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'resolved', ?, ?, NULL)`,
        args: [
          component.id,
          component.componentKind,
          component.externalId,
          component.componentKey ?? component.externalId,
          component.name ?? component.externalId,
          component.harness ?? "claude",
          component.source ?? null,
          component.sourceUrl ?? null,
          component.installPath ?? null,
          component.packId ?? null,
          component.scope ?? null,
          component.projectPath ?? null,
          observedAt,
          observedAt,
        ],
      })),
      "write"
    );

    await client.execute("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    client.close();
  }
}

export type BodylessAgentComponentSeed = {
  id: string;
  kind: string;
  key: string;
  name: string;
  harness: string;
  source: string;
  resolvedState: string;
};

export async function seedBodylessAgentComponent(
  userDataDir: string,
  seed: BodylessAgentComponentSeed,
  options: { schemaTimeoutMs?: number } = {}
): Promise<void> {
  const dbPath = branchesDbPath(userDataDir);
  const client = createClient({ url: `file:${dbPath}`, intMode: "number" });
  try {
    await applyDesktopSeedPragmas(client);
    await waitForMigrationsApplied(
      client,
      options.schemaTimeoutMs ?? SEED_SCHEMA_TIMEOUT_MS
    );

    const observedAt = new Date().toISOString();
    await client.batch(
      [
        {
          sql: `INSERT INTO agent_components
                  (id, component_kind, external_id, component_key, name,
                   harness, source, description, content, content_hash,
                   resolved_state, first_seen_at, last_seen_at)
                VALUES (?, ?, ?, ?, ?,
                        ?, ?, NULL, NULL, NULL,
                        ?, ?, ?)`,
          args: [
            seed.id,
            seed.kind,
            `${seed.kind}:${seed.key}`,
            seed.key,
            seed.name,
            seed.harness,
            seed.source,
            seed.resolvedState,
            observedAt,
            observedAt,
          ],
        },
      ],
      "write"
    );

    await client.execute("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    client.close();
  }
}
