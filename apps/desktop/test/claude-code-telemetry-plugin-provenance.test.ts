import assert from "node:assert/strict";
import { AgentComponentInvocationKind } from "@repo/api/src/types/agent-component-invocation";
import {
  ClaudeCodeTranscriptAttribution,
  DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_PROTOCOL_VERSION,
  desktopClaudeCodeTelemetrySyncRequestSchema,
} from "@repo/api/src/types/desktop-claude-code-telemetry-sync";
import { describe, it } from "vitest";
import { createClaudeCodeTelemetrySyncStore } from "../src/main/database/claude-code-telemetry-sync-store.js";
import { seededOtelExternalInvocationId } from "../src/main/database/otel-seeded-invocation-candidate.js";
import { ClaudeCodeAttributionSource } from "../src/main/otel/claude-code-otel-attribution.js";
import {
  openTestDatabase,
  SESSION_ID,
  type SqliteDb,
  seedSession,
} from "./helpers/claude-code-otel-fixtures.js";

const SOURCE_KEY = "claude_code_telemetry:target-1";
const AT = "2026-06-18T19:00:00.000Z";

async function seedPluginEvent(
  db: SqliteDb,
  row: {
    id: string;
    lifecycle: string;
    pluginKey: string;
    pluginName: string | null;
    pluginVersion: string | null;
    marketplaceName: string | null;
  }
): Promise<void> {
  await db.run(
    `INSERT INTO claude_code_plugin_event
       (id, session_id, lifecycle, observed_at, plugin_key, plugin_name,
        plugin_version, marketplace_name, marketplace_is_official, data_revision)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, 1, 1)`,
    row.id,
    SESSION_ID,
    row.lifecycle,
    AT,
    row.pluginKey,
    row.pluginName,
    row.pluginVersion,
    row.marketplaceName
  );
}

async function seedCostEvent(
  db: SqliteDb,
  row: {
    id: string;
    attributionKey: string;
    agentName?: string;
    skillName?: string;
    pluginName?: string;
    marketplaceName?: string;
  }
): Promise<void> {
  await db.run(
    `INSERT INTO claude_code_cost_event
       (id, session_id, model, cost_usd, observed_at, attribution_key,
        attribution_source, agent_name, skill_name, plugin_name,
        marketplace_name, data_revision)
     VALUES ($1, $2, 'claude-sonnet-4-5', 1.25, $3, $4, $5, $6, $7, $8, $9, 1)`,
    row.id,
    SESSION_ID,
    AT,
    row.attributionKey,
    ClaudeCodeAttributionSource.HarnessOtel,
    row.agentName ?? null,
    row.skillName ?? null,
    row.pluginName ?? null,
    row.marketplaceName ?? null
  );
}

async function seedInvocation(
  db: SqliteDb,
  row: { externalInvocationId: string; kind: string; key: string }
): Promise<void> {
  await db.run(
    `INSERT INTO agent_component_invocations
       (id, session_id, external_invocation_id, component_kind, component_key,
        raw_name, normalized_name, relationship, sequence, anchor_kind,
        anchor_value, attribution_status, evidence_class, created_at,
        updated_at)
     VALUES ($1, $2, $1, $3, $4, $4, $4, 'direct', 0, 'session', $2,
             'matched', 'none', $5, $5)`,
    row.externalInvocationId,
    SESSION_ID,
    row.kind,
    row.key,
    AT
  );
}

async function pendingSession(db: SqliteDb) {
  const store = createClaudeCodeTelemetrySyncStore(db.prisma);
  const [pending] = await store.loadPendingSessions(SOURCE_KEY, 10);
  if (!pending) {
    throw new Error("the session must be owed a delivery");
  }
  return pending.session;
}

describe("ISS-14302 plugin provenance on the telemetry lane", () => {
  it("carries each distinct harness plugin identity, omitting what the harness did not stamp", async () => {
    const { db, cleanup } = await openTestDatabase();
    try {
      await seedSession(db);
      await seedPluginEvent(db, {
        id: "p-1",
        lifecycle: "installed",
        pluginKey: "k-frank-2.4.0",
        pluginName: "frankenstein",
        pluginVersion: "2.4.0",
        marketplaceName: "claude-plugins-official",
      });
      await seedPluginEvent(db, {
        id: "p-2",
        lifecycle: "loaded",
        pluginKey: "k-frank-2.4.0",
        pluginName: "frankenstein",
        pluginVersion: "2.4.0",
        marketplaceName: "claude-plugins-official",
      });
      await seedPluginEvent(db, {
        id: "p-3",
        lifecycle: "loaded",
        pluginKey: "k-third-party",
        pluginName: "third-party",
        pluginVersion: null,
        marketplaceName: null,
      });

      const session = await pendingSession(db);

      assert.deepEqual(session.plugins, [
        {
          pluginKey: "k-frank-2.4.0",
          pluginName: "frankenstein",
          pluginVersion: "2.4.0",
          marketplaceName: "claude-plugins-official",
        },
        { pluginKey: "k-third-party", pluginName: "third-party" },
      ]);
      assert.equal(session.pluginsTruncated, undefined);

      const body = JSON.parse(
        JSON.stringify({
          protocolVersion: DESKTOP_CLAUDE_CODE_TELEMETRY_SYNC_PROTOCOL_VERSION,
          session,
          dropCounters: [],
        })
      );
      assert.ok(!JSON.stringify(body).includes("null"));
      const parsed = desktopClaudeCodeTelemetrySyncRequestSchema.parse(body);
      assert.deepEqual(parsed.session?.plugins, session.plugins);
    } finally {
      await cleanup();
    }
  });

  it("omits the plugin breakdown on a machine that has never recorded a plugin event", async () => {
    const { db, cleanup } = await openTestDatabase();
    try {
      await seedSession(db);
      await seedCostEvent(db, { id: "c-1", attributionKey: "agent:alpha" });

      const session = await pendingSession(db);

      assert.equal(Object.hasOwn(session, "plugins"), false);
    } finally {
      await cleanup();
    }
  });

  it("carries marketplace and a transcript verdict per harness-named component", async () => {
    const { db, cleanup } = await openTestDatabase();
    try {
      await seedSession(db);
      await seedCostEvent(db, {
        id: "c-alpha",
        attributionKey: "agent:alpha",
        agentName: "alpha",
      });
      await seedCostEvent(db, {
        id: "c-beta",
        attributionKey: "agent:beta",
        agentName: "Beta",
      });
      await seedCostEvent(db, {
        id: "c-deploy",
        attributionKey: "skill:deploy",
        skillName: "deploy",
      });
      await seedCostEvent(db, {
        id: "c-review",
        attributionKey: "skill:review",
        skillName: "review",
      });
      await seedCostEvent(db, {
        id: "c-lint",
        attributionKey: "skill:lint",
        skillName: "lint",
        pluginName: "linters",
        marketplaceName: "acme-market",
      });
      await seedInvocation(db, {
        externalInvocationId: "inv-alpha",
        kind: "subagent",
        key: "alpha",
      });
      await seedInvocation(db, {
        externalInvocationId: seededOtelExternalInvocationId(
          SESSION_ID,
          "subagent",
          "beta"
        ),
        kind: "subagent",
        key: "beta",
      });
      await seedInvocation(db, {
        externalInvocationId: "inv-deploy-skill",
        kind: "skill",
        key: "deploy",
      });
      await seedInvocation(db, {
        externalInvocationId: "inv-deploy-command",
        kind: "command",
        key: "deploy",
      });
      await seedInvocation(db, {
        externalInvocationId: "inv-review",
        kind: "skill",
        key: "review",
      });

      const session = await pendingSession(db);
      const byKey = new Map(
        (session.components ?? []).map((row) => [row.attributionKey, row])
      );

      assert.equal(
        byKey.get("agent:alpha")?.agentTranscriptAttribution,
        ClaudeCodeTranscriptAttribution.Matched
      );
      assert.equal(
        byKey.get("agent:beta")?.agentTranscriptAttribution,
        ClaudeCodeTranscriptAttribution.Seated
      );
      assert.equal(
        byKey.get("skill:deploy")?.skillTranscriptAttribution,
        ClaudeCodeTranscriptAttribution.Ambiguous
      );
      assert.equal(
        byKey.get("skill:review")?.skillTranscriptAttribution,
        ClaudeCodeTranscriptAttribution.Matched
      );
      assert.equal(
        byKey.get("skill:lint")?.skillTranscriptAttribution,
        ClaudeCodeTranscriptAttribution.Unmatched
      );
      assert.equal(byKey.get("skill:lint")?.marketplaceName, "acme-market");
      assert.equal(
        Object.hasOwn(
          byKey.get("skill:lint") ?? {},
          "agentTranscriptAttribution"
        ),
        false
      );
    } finally {
      await cleanup();
    }
  });

  it("sends no verdict while the session has no derived invocations", async () => {
    const { db, cleanup } = await openTestDatabase();
    try {
      await seedSession(db);
      await seedCostEvent(db, {
        id: "c-alpha",
        attributionKey: "agent:alpha",
        agentName: "alpha",
      });

      const session = await pendingSession(db);
      const [component] = session.components ?? [];

      assert.equal(component?.agentName, "alpha");
      assert.equal(
        Object.hasOwn(component ?? {}, "agentTranscriptAttribution"),
        false
      );
    } finally {
      await cleanup();
    }
  });

  it("reads unmatched when the derived transcript holds only unjoinable kinds", async () => {
    const { db, cleanup } = await openTestDatabase();
    try {
      await seedSession(db);
      await seedCostEvent(db, {
        id: "c-alpha",
        attributionKey: "agent:alpha",
        agentName: "alpha",
      });
      await seedInvocation(db, {
        externalInvocationId: "inv-bash",
        kind: AgentComponentInvocationKind.Tool,
        key: "Bash",
      });

      const session = await pendingSession(db);
      const [component] = session.components ?? [];

      assert.equal(
        component?.agentTranscriptAttribution,
        ClaudeCodeTranscriptAttribution.Unmatched
      );
    } finally {
      await cleanup();
    }
  });

  it("still carries no harness account id on the identity", async () => {
    const { db, cleanup } = await openTestDatabase();
    try {
      await seedSession(db);
      await db.run(
        `INSERT INTO claude_code_session_identity
           (session_id, observed_at, app_version, user_account_uuid,
            user_account_id, data_revision)
         VALUES ($1, $2, '1.2.3', 'acct-uuid', 'acct-id', 1)`,
        SESSION_ID,
        AT
      );

      const session = await pendingSession(db);
      const wire = JSON.stringify(session);

      assert.equal(session.identity?.appVersion, "1.2.3");
      assert.ok(!wire.includes("acct-uuid"));
      assert.ok(!wire.includes("acct-id"));
    } finally {
      await cleanup();
    }
  });
});
