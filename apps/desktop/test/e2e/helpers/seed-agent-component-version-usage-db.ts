import { createHash } from "node:crypto";
import { createClient, type InStatement } from "@libsql/client";
import { computeDefinitionHash } from "@repo/api/src/definition-fingerprint.ts";
import type { AgentComponentKind } from "@repo/api/src/types/agent-component.ts";
import {
  applyDesktopSeedPragmas,
  branchesDbPath,
  SEED_SCHEMA_TIMEOUT_MS,
  waitForMigrationsApplied,
} from "./desktop-seed-core";

export type AgentComponentVersionSeed = {
  content: string;
  usage: readonly { sessionId: string; invocations: number }[];
};

export type AgentComponentVersionUsageSeed = {
  id: string;
  kind: AgentComponentKind;
  key: string;
  name: string;
  harness: string;
  revisions: readonly AgentComponentVersionSeed[];
};

export function usageDigestFor(
  content: string,
  kind: AgentComponentKind
): string {
  return computeDefinitionHash({ frontmatter: "", body: content, kind })
    .definitionHash;
}

export async function seedAgentComponentVersionUsage(
  userDataDir: string,
  seed: AgentComponentVersionUsageSeed,
  options: { schemaTimeoutMs?: number } = {}
): Promise<void> {
  const client = createClient({
    intMode: "number",
    url: `file:${branchesDbPath(userDataDir)}`,
  });
  try {
    await applyDesktopSeedPragmas(client);
    await waitForMigrationsApplied(
      client,
      options.schemaTimeoutMs ?? SEED_SCHEMA_TIMEOUT_MS
    );
    const observedAt = new Date().toISOString();
    await client.batch(versionUsageStatements(seed, observedAt), "write");
    await client.execute("PRAGMA wal_checkpoint(TRUNCATE)");
  } finally {
    client.close();
  }
}

function versionUsageStatements(
  seed: AgentComponentVersionUsageSeed,
  observedAt: string
): InStatement[] {
  const current = seed.revisions.at(-1);
  const statements: InStatement[] = [
    {
      sql: `INSERT INTO agent_components
              (id, component_kind, external_id, component_key, name, harness,
               source, description, content, content_hash, resolved_state,
               first_seen_at, last_seen_at)
            VALUES (?, ?, ?, ?, ?, ?,
                    ?, ?, ?, ?, 'resolved', ?, ?)`,
      args: [
        seed.id,
        seed.kind,
        `${seed.kind}:${seed.key}`,
        seed.key,
        seed.name,
        seed.harness,
        "acme/app",
        seed.name,
        current?.content ?? "",
        current ? revisionContentHash(current.content) : "",
        observedAt,
        observedAt,
      ],
    },
  ];
  for (const revision of seed.revisions) {
    statements.push({
      sql: `INSERT INTO agent_component_versions
              (id, component_kind, component_key, source, content_hash, content,
               format, first_seen_at, last_seen_at)
            VALUES (?, ?, ?, '', ?, ?, 'md', ?, ?)`,
      args: [
        `v-${revisionContentHash(revision.content)}`,
        seed.kind,
        seed.key,
        revisionContentHash(revision.content),
        revision.content,
        observedAt,
        observedAt,
      ],
    });
    for (const usage of revision.usage) {
      statements.push({
        sql: `INSERT INTO agent_component_session_usage
                (session_id, component_kind, component_key, git_branch,
                 agent_component_id, harness, invocations, error_count,
                 component_version_hash, first_invoked_at, last_invoked_at,
                 started_day)
              VALUES (?, ?, ?, '',
                      ?, ?, ?, 0,
                      ?, ?, ?, ?)`,
        args: [
          usage.sessionId,
          seed.kind,
          seed.key,
          seed.id,
          seed.harness,
          usage.invocations,
          usageDigestFor(revision.content, seed.kind),
          observedAt,
          observedAt,
          observedAt.slice(0, 10),
        ],
      });
    }
  }
  return statements;
}

export function revisionContentHash(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}
