import assert from "node:assert/strict";
import { test } from "vitest";
import { ClaudeCodeOtelAttributeKey } from "../src/main/otel/claude-code-otel-attributes.js";
import { ClaudeCodeAttributionAttributeKey } from "../src/main/otel/claude-code-otel-attribution.js";
import { ClaudeCodeOtelEventName } from "../src/main/otel/claude-code-otel-log-signals.js";
import { normalizeClaudeCodeOtelExport } from "../src/main/otel/claude-code-otel-normalizer.js";
import {
  ClaudeCodeOtelSignalType,
  ClaudeCodeOtelTableName,
  ClaudeCodePluginLifecycle,
} from "../src/main/otel/claude-code-otel-signal-contract.js";
import {
  CONTENT_SENTINEL,
  claudeLogExportOf,
  encodeAttributes,
  encodeLogRecords,
  type OtlpAttributeValue,
  openTestDatabase,
  postOtlp,
  SESSION_ID,
  seedSession,
  selectRows,
  startWiredReceiver,
  unixNano,
} from "./helpers/claude-code-otel-fixtures.js";

const MCP_AT = "2026-06-18T19:00:21.000Z";
const AUTH_AT = "2026-06-18T19:00:23.000Z";
const PLUGIN_AT = "2026-06-18T19:00:25.000Z";
const PLUGIN_ID_HASH = "0f3a1c";
const OTHER_PLUGIN_ID_HASH = "9b7d20";
const MARKETPLACE = "closedloop-ai";

test("ISS-7352 item C: an mcp_server_connection is captured with its whole taxonomy", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const response = await postOtlp(
        port,
        "/v1/logs",
        encodeLogRecords([
          mcpConnectionRecord({
            [ClaudeCodeOtelAttributeKey.Status]: "failed",
            [ClaudeCodeOtelAttributeKey.TransportType]: "stdio",
            [ClaudeCodeOtelAttributeKey.ServerScope]: "project",
            [ClaudeCodeOtelAttributeKey.DurationMs]: 512,
            [ClaudeCodeOtelAttributeKey.ErrorCode]: "ECONNREFUSED",
            [ClaudeCodeOtelAttributeKey.IsPlugin]: true,
            [ClaudeCodeOtelAttributeKey.PluginIdHash]: PLUGIN_ID_HASH,
          }),
        ])
      );
      assert.equal(response.status, 200);
      await settled(1);
    } finally {
      await receiver.stop();
    }

    const rows = await selectRows(
      db,
      ClaudeCodeOtelTableName.McpServerConnection
    );
    assert.equal(rows.length, 1);
    const row = rows[0];
    assert.equal(row?.session_id, SESSION_ID);
    assert.equal(row?.observed_at, MCP_AT);
    assert.equal(row?.status, "failed");
    assert.equal(row?.transport_type, "stdio");
    assert.equal(row?.server_scope, "project");
    assert.equal(Number(row?.duration_ms), 512);
    assert.equal(row?.error_code, "ECONNREFUSED");
    assert.equal(Number(row?.is_plugin), 1);
    assert.equal(row?.plugin_id_hash, PLUGIN_ID_HASH);
  } finally {
    await cleanup();
  }
});

test("ISS-7352 item C: two plugin-provided MCP servers connecting in one millisecond stay separate rows", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const response = await postOtlp(
        port,
        "/v1/logs",
        encodeLogRecords([
          mcpConnectionRecord({
            [ClaudeCodeOtelAttributeKey.Status]: "connected",
            [ClaudeCodeOtelAttributeKey.IsPlugin]: true,
            [ClaudeCodeOtelAttributeKey.PluginIdHash]: PLUGIN_ID_HASH,
          }),
          mcpConnectionRecord({
            [ClaudeCodeOtelAttributeKey.Status]: "connected",
            [ClaudeCodeOtelAttributeKey.IsPlugin]: true,
            [ClaudeCodeOtelAttributeKey.PluginIdHash]: OTHER_PLUGIN_ID_HASH,
          }),
        ])
      );
      assert.equal(response.status, 200);
      await settled(1);
    } finally {
      await receiver.stop();
    }

    const rows = await selectRows(
      db,
      ClaudeCodeOtelTableName.McpServerConnection
    );
    assert.equal(rows.length, 2);
    assert.deepEqual(
      rows.map((row) => row.plugin_id_hash).sort(),
      [PLUGIN_ID_HASH, OTHER_PLUGIN_ID_HASH].sort()
    );
    assert.notEqual(rows[0]?.id, rows[1]?.id);
    for (const row of rows) {
      assert.notEqual(row.connection_key, "");
    }
  } finally {
    await cleanup();
  }
});

test("ISS-7352 item C: a plugin-backed and a plain connection stay separate when no plugin_id_hash is stamped", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const response = await postOtlp(
        port,
        "/v1/logs",
        encodeLogRecords([
          mcpConnectionRecord({
            [ClaudeCodeOtelAttributeKey.Status]: "connected",
            [ClaudeCodeOtelAttributeKey.TransportType]: "stdio",
            [ClaudeCodeOtelAttributeKey.IsPlugin]: true,
          }),
          mcpConnectionRecord({
            [ClaudeCodeOtelAttributeKey.Status]: "connected",
            [ClaudeCodeOtelAttributeKey.TransportType]: "stdio",
            [ClaudeCodeOtelAttributeKey.IsPlugin]: false,
          }),
        ])
      );
      assert.equal(response.status, 200);
      await settled(1);
    } finally {
      await receiver.stop();
    }

    const rows = await selectRows(
      db,
      ClaudeCodeOtelTableName.McpServerConnection
    );
    assert.equal(rows.length, 2);
    assert.deepEqual(rows.map((row) => Number(row.is_plugin)).sort(), [0, 1]);
    for (const row of rows) {
      assert.equal(row.plugin_id_hash, null);
    }
    assert.notEqual(rows[0]?.connection_key, rows[1]?.connection_key);
  } finally {
    await cleanup();
  }
});

test("ISS-7352 item C: two connections colliding on the key with different durations refuse the second", () => {
  const result = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(
      encodeLogRecords([
        mcpConnectionRecord({
          [ClaudeCodeOtelAttributeKey.Status]: "connected",
          [ClaudeCodeOtelAttributeKey.TransportType]: "stdio",
          [ClaudeCodeOtelAttributeKey.DurationMs]: 512,
        }),
        mcpConnectionRecord({
          [ClaudeCodeOtelAttributeKey.Status]: "connected",
          [ClaudeCodeOtelAttributeKey.TransportType]: "stdio",
          [ClaudeCodeOtelAttributeKey.DurationMs]: 1024,
        }),
      ])
    )
  );
  assert.equal(result.signals.length, 1);
  assert.equal(result.unusable, 1);
  const [signal] = result.signals;
  assert.equal(signal?.type, ClaudeCodeOtelSignalType.McpServerConnection);
  assert.equal(
    signal?.type === ClaudeCodeOtelSignalType.McpServerConnection
      ? signal.durationMs
      : undefined,
    512
  );
});

test("ISS-7352 item C: two plugin records colliding on the key with different triggers refuse the second", () => {
  const result = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(
      encodeLogRecords([
        pluginRecord(ClaudeCodeOtelEventName.PluginInstalled, {
          [ClaudeCodeAttributionAttributeKey.PluginName]: "design-pack",
          [ClaudeCodeOtelAttributeKey.InstallTrigger]: "cli",
        }),
        pluginRecord(ClaudeCodeOtelEventName.PluginInstalled, {
          [ClaudeCodeAttributionAttributeKey.PluginName]: "design-pack",
          [ClaudeCodeOtelAttributeKey.InstallTrigger]: "ui",
        }),
      ])
    )
  );
  assert.equal(result.signals.length, 1);
  assert.equal(result.unusable, 1);
  const [signal] = result.signals;
  assert.equal(
    signal?.type === ClaudeCodeOtelSignalType.PluginEvent
      ? signal.installTrigger
      : undefined,
    "cli"
  );
});

test("ISS-7352 item C: plugins the producer REDACTED to one name are truncated LOUDLY, not silently", () => {
  const record = pluginRecord(ClaudeCodeOtelEventName.PluginLoaded, {
    [ClaudeCodeAttributionAttributeKey.PluginName]: "third-party",
    [ClaudeCodeAttributionAttributeKey.MarketplaceName]: MARKETPLACE,
  });
  const result = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(encodeLogRecords([record, record, record]))
  );
  assert.equal(result.signals.length, 1);
  assert.equal(result.unusable, 2);
});

test("ISS-7352 item C: identical MCP connections are counted too, for the same redaction reason", () => {
  const record = mcpConnectionRecord({
    [ClaudeCodeOtelAttributeKey.Status]: "connected",
    [ClaudeCodeOtelAttributeKey.TransportType]: "stdio",
    [ClaudeCodeOtelAttributeKey.DurationMs]: 512,
  });
  const result = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(encodeLogRecords([record, record]))
  );
  assert.equal(result.signals.length, 1);
  assert.equal(result.unusable, 1);
});

test("ISS-7352 item C: a boolean attribute with no reading fails its whole record", () => {
  const result = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(
      encodeLogRecords([
        mcpConnectionRecord({
          [ClaudeCodeOtelAttributeKey.Status]: "connected",
          [ClaudeCodeOtelAttributeKey.IsPlugin]: "yes",
        }),
        pluginRecord(ClaudeCodeOtelEventName.PluginLoaded, {
          [ClaudeCodeAttributionAttributeKey.PluginName]: "design-pack",
          [ClaudeCodeOtelAttributeKey.MarketplaceIsOfficial]: "yes",
        }),
        authRecord({
          [ClaudeCodeOtelAttributeKey.Action]: "login",
          [ClaudeCodeOtelAttributeKey.Success]: "yes",
        }),
      ])
    )
  );
  assert.equal(result.signals.length, 0);
  assert.equal(result.unusable, 3);
});

test("ISS-7352 item C: the same three records with a readable boolean ARE captured", () => {
  const result = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(
      encodeLogRecords([
        mcpConnectionRecord({
          [ClaudeCodeOtelAttributeKey.Status]: "connected",
          [ClaudeCodeOtelAttributeKey.IsPlugin]: 0,
        }),
        pluginRecord(ClaudeCodeOtelEventName.PluginLoaded, {
          [ClaudeCodeAttributionAttributeKey.PluginName]: "design-pack",
          [ClaudeCodeOtelAttributeKey.MarketplaceIsOfficial]: 0,
        }),
        authRecord({
          [ClaudeCodeOtelAttributeKey.Action]: "login",
          [ClaudeCodeOtelAttributeKey.Success]: 0,
        }),
      ])
    )
  );
  assert.equal(result.signals.length, 3);
  assert.equal(result.unusable, 0);
  for (const signal of result.signals) {
    const flag =
      (signal.type === ClaudeCodeOtelSignalType.McpServerConnection &&
        signal.isPlugin) ||
      (signal.type === ClaudeCodeOtelSignalType.PluginEvent &&
        signal.marketplaceIsOfficial) ||
      (signal.type === ClaudeCodeOtelSignalType.AuthEvent && signal.success);
    assert.equal(flag, false);
  }
});

test("ISS-7352 item C: an auth failure records success=false rather than dropping the record", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const response = await postOtlp(
        port,
        "/v1/logs",
        encodeLogRecords([
          authRecord({
            [ClaudeCodeOtelAttributeKey.Action]: "login",
            [ClaudeCodeOtelAttributeKey.Success]: "false",
            [ClaudeCodeOtelAttributeKey.AuthMethod]: "oauth",
            [ClaudeCodeOtelAttributeKey.ErrorCategory]: "invalid_grant",
            [ClaudeCodeOtelAttributeKey.StatusCode]: "401",
          }),
        ])
      );
      assert.equal(response.status, 200);
      await settled(1);
    } finally {
      await receiver.stop();
    }

    const rows = await selectRows(db, ClaudeCodeOtelTableName.AuthEvent);
    assert.equal(rows.length, 1);
    const row = rows[0];
    assert.equal(row?.action, "login");
    assert.notEqual(row?.success, null);
    assert.equal(Number(row?.success), 0);
    assert.equal(row?.auth_method, "oauth");
    assert.equal(row?.error_category, "invalid_grant");
    assert.equal(Number(row?.status_code), 401);
  } finally {
    await cleanup();
  }
});

test("ISS-7352 item C: two auth events at one instant stay separate rows per occurrence_key", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const response = await postOtlp(
        port,
        "/v1/logs",
        encodeLogRecords([
          authRecord({
            [ClaudeCodeOtelAttributeKey.Action]: "login",
            [ClaudeCodeOtelAttributeKey.Success]: "false",
            [ClaudeCodeOtelAttributeKey.AuthMethod]: "oauth",
          }),
          authRecord({
            [ClaudeCodeOtelAttributeKey.Action]: "login",
            [ClaudeCodeOtelAttributeKey.Success]: "false",
            [ClaudeCodeOtelAttributeKey.AuthMethod]: "api_key",
          }),
        ])
      );
      assert.equal(response.status, 200);
      await settled(1);
    } finally {
      await receiver.stop();
    }

    const rows = await selectRows(db, ClaudeCodeOtelTableName.AuthEvent);
    assert.equal(rows.length, 2);
    assert.deepEqual(rows.map((row) => row.auth_method).sort(), [
      "api_key",
      "oauth",
    ]);
    for (const row of rows) {
      assert.notEqual(row.occurrence_key, "");
    }
    assert.notEqual(rows[0]?.occurrence_key, rows[1]?.occurrence_key);
  } finally {
    await cleanup();
  }
});

test("ISS-7352 item C: an out-of-range auth status_code fails the WHOLE record", () => {
  const result = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(
      encodeLogRecords([
        authRecord({
          [ClaudeCodeOtelAttributeKey.Action]: "login",
          [ClaudeCodeOtelAttributeKey.StatusCode]: 99_999,
        }),
      ])
    )
  );
  assert.equal(result.signals.length, 0);
  assert.equal(result.unusable, 1);
});

test("ISS-7352 item C: an auth event with a valid status_code IS captured", () => {
  const result = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(
      encodeLogRecords([
        authRecord({
          [ClaudeCodeOtelAttributeKey.Action]: "login",
          [ClaudeCodeOtelAttributeKey.StatusCode]: 401,
        }),
      ])
    )
  );
  assert.equal(result.signals.length, 1);
  assert.equal(result.unusable, 0);
  assert.equal(result.signals[0]?.type, ClaudeCodeOtelSignalType.AuthEvent);
});

test("ISS-7352 item C: every plugin loaded at session start gets its own row", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const response = await postOtlp(
        port,
        "/v1/logs",
        encodeLogRecords(
          ["design-pack", "logical-pack", "review-pack"].map((name) =>
            pluginRecord(ClaudeCodeOtelEventName.PluginLoaded, {
              [ClaudeCodeAttributionAttributeKey.PluginName]: name,
              [ClaudeCodeOtelAttributeKey.PluginVersion]: "1.2.0",
              [ClaudeCodeAttributionAttributeKey.MarketplaceName]: MARKETPLACE,
              [ClaudeCodeOtelAttributeKey.MarketplaceIsOfficial]: "false",
            })
          )
        )
      );
      assert.equal(response.status, 200);
      await settled(1);
    } finally {
      await receiver.stop();
    }

    const rows = await selectRows(db, ClaudeCodeOtelTableName.PluginEvent);
    assert.equal(rows.length, 3);
    assert.deepEqual(rows.map((row) => row.plugin_name).sort(), [
      "design-pack",
      "logical-pack",
      "review-pack",
    ]);
    for (const row of rows) {
      assert.equal(row.lifecycle, ClaudeCodePluginLifecycle.Loaded);
      assert.equal(row.plugin_version, "1.2.0");
      assert.notEqual(row.marketplace_is_official, null);
      assert.equal(Number(row.marketplace_is_official), 0);
      assert.equal(row.marketplace_name, MARKETPLACE);
    }
  } finally {
    await cleanup();
  }
});

test("ISS-7352 item C: an install and a load of the same plugin are two rows, not one", async () => {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    const { receiver, port, settled } = await startWiredReceiver(db);
    try {
      const response = await postOtlp(
        port,
        "/v1/logs",
        encodeLogRecords([
          pluginRecord(ClaudeCodeOtelEventName.PluginInstalled, {
            [ClaudeCodeAttributionAttributeKey.PluginName]: "design-pack",
            [ClaudeCodeOtelAttributeKey.InstallTrigger]: "cli",
          }),
          pluginRecord(ClaudeCodeOtelEventName.PluginLoaded, {
            [ClaudeCodeAttributionAttributeKey.PluginName]: "design-pack",
          }),
        ])
      );
      assert.equal(response.status, 200);
      await settled(1);
    } finally {
      await receiver.stop();
    }

    const rows = await selectRows(db, ClaudeCodeOtelTableName.PluginEvent);
    assert.equal(rows.length, 2);
    const byLifecycle = new Map(
      rows.map((row) => [row.lifecycle as string, row])
    );
    assert.equal(
      byLifecycle.get(ClaudeCodePluginLifecycle.Installed)?.install_trigger,
      "cli"
    );
    assert.equal(
      byLifecycle.get(ClaudeCodePluginLifecycle.Loaded)?.install_trigger,
      null
    );
  } finally {
    await cleanup();
  }
});

test("ISS-7352 item C: no content-bearing attribute reaches a lifecycle signal", () => {
  const result = normalizeClaudeCodeOtelExport(
    claudeLogExportOf(
      encodeLogRecords([
        mcpConnectionRecord({
          [ClaudeCodeOtelAttributeKey.Status]: "failed",
          error: CONTENT_SENTINEL,
          server_name: CONTENT_SENTINEL,
          prompt: CONTENT_SENTINEL,
          "user.email": CONTENT_SENTINEL,
        }),
        authRecord({
          [ClaudeCodeOtelAttributeKey.Action]: "login",
          error: CONTENT_SENTINEL,
          "user.email": CONTENT_SENTINEL,
        }),
      ])
    )
  );
  assert.equal(result.signals.length, 2);
  const serialized = JSON.stringify(result.signals);
  assert.ok(
    !serialized.includes(CONTENT_SENTINEL),
    `a content-bearing attribute reached a normalized signal: ${serialized}`
  );
});

function mcpConnectionRecord(
  attributes: Record<string, OtlpAttributeValue>
): object {
  return {
    timeUnixNano: unixNano(MCP_AT),
    attributes: encodeAttributes({
      [ClaudeCodeOtelAttributeKey.EventName]:
        ClaudeCodeOtelEventName.McpServerConnection,
      [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
      ...attributes,
    }),
  };
}

function authRecord(attributes: Record<string, OtlpAttributeValue>): object {
  return {
    timeUnixNano: unixNano(AUTH_AT),
    attributes: encodeAttributes({
      [ClaudeCodeOtelAttributeKey.EventName]: ClaudeCodeOtelEventName.Auth,
      [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
      ...attributes,
    }),
  };
}

function pluginRecord(
  eventName: string,
  attributes: Record<string, OtlpAttributeValue>
): object {
  return {
    timeUnixNano: unixNano(PLUGIN_AT),
    attributes: encodeAttributes({
      [ClaudeCodeOtelAttributeKey.EventName]: eventName,
      [ClaudeCodeOtelAttributeKey.SessionId]: SESSION_ID,
      ...attributes,
    }),
  };
}
