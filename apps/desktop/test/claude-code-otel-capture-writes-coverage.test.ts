import assert from "node:assert/strict";
import { test } from "vitest";
import { effectiveDataRevision } from "../src/main/collectors/engine/effective-data-revision.js";
import { deterministicEventId } from "../src/main/database/deterministic-event-id.js";
import {
  createActiveTimeOperation,
  createAuthEventOperation,
  createLinesOfCodeOperation,
  createMcpServerConnectionOperation,
  createPluginEventOperation,
  createSessionStartOperation,
  createToolResultOperation,
} from "../src/main/otel/claude-code-otel-capture-writes.js";
import {
  type ClaudeCodeActiveTimeSignal,
  ClaudeCodeActivityType,
  type ClaudeCodeAuthEventSignal,
  type ClaudeCodeLinesOfCodeSignal,
  type ClaudeCodeMcpServerConnectionSignal,
  ClaudeCodeOtelSignalType,
  ClaudeCodeOtelTableName,
  type ClaudeCodePluginEventSignal,
  ClaudeCodePluginLifecycle,
  type ClaudeCodeSessionStartSignal,
  type ClaudeCodeToolResultSignal,
  mcpConnectionKeyOf,
  pluginKeyOf,
  toolResultKeyOf,
} from "../src/main/otel/claude-code-otel-signal-contract.js";
import {
  openTestDatabase,
  SESSION_ID,
  type SqliteDb,
  seedSession,
  selectRows,
} from "./helpers/claude-code-otel-fixtures.js";

const OBSERVED_AT = "2026-06-18T19:00:41.000Z";
const NOW = "2026-06-18T19:30:00.000Z";
const MODEL = "claude-sonnet-4-5";

async function withOtelDb(run: (db: SqliteDb) => Promise<void>): Promise<void> {
  const { db, cleanup } = await openTestDatabase();
  try {
    await seedSession(db);
    await run(db);
  } finally {
    await cleanup();
  }
}

function mcpEvent(
  overrides: Partial<ClaudeCodeMcpServerConnectionSignal> = {}
): ClaudeCodeMcpServerConnectionSignal {
  return {
    type: ClaudeCodeOtelSignalType.McpServerConnection,
    sessionId: SESSION_ID,
    observedAt: OBSERVED_AT,
    status: "connected",
    ...overrides,
  };
}

function authEvent(
  overrides: Partial<ClaudeCodeAuthEventSignal> = {}
): ClaudeCodeAuthEventSignal {
  return {
    type: ClaudeCodeOtelSignalType.AuthEvent,
    sessionId: SESSION_ID,
    observedAt: OBSERVED_AT,
    action: "login",
    ...overrides,
  };
}

function pluginEvent(
  overrides: Partial<ClaudeCodePluginEventSignal> = {}
): ClaudeCodePluginEventSignal {
  return {
    type: ClaudeCodeOtelSignalType.PluginEvent,
    sessionId: SESSION_ID,
    observedAt: OBSERVED_AT,
    lifecycle: ClaudeCodePluginLifecycle.Loaded,
    ...overrides,
  };
}

function locEvent(
  overrides: Partial<ClaudeCodeLinesOfCodeSignal> = {}
): ClaudeCodeLinesOfCodeSignal {
  return {
    type: ClaudeCodeOtelSignalType.LinesOfCode,
    sessionId: SESSION_ID,
    model: MODEL,
    observedAt: OBSERVED_AT,
    changeType: "added",
    lineCount: 120,
    ...overrides,
  };
}

function sessionStartEvent(
  overrides: Partial<ClaudeCodeSessionStartSignal> = {}
): ClaudeCodeSessionStartSignal {
  return {
    type: ClaudeCodeOtelSignalType.SessionStart,
    sessionId: SESSION_ID,
    observedAt: OBSERVED_AT,
    startType: "resume",
    sessionCount: 1,
    ...overrides,
  };
}

function activeTimeEvent(
  overrides: Partial<ClaudeCodeActiveTimeSignal> = {}
): ClaudeCodeActiveTimeSignal {
  return {
    type: ClaudeCodeOtelSignalType.ActiveTime,
    sessionId: SESSION_ID,
    observedAt: OBSERVED_AT,
    activityType: ClaudeCodeActivityType.User,
    seconds: 12,
    ...overrides,
  };
}

function toolResultEvent(
  overrides: Partial<ClaudeCodeToolResultSignal> = {}
): ClaudeCodeToolResultSignal {
  return {
    type: ClaudeCodeOtelSignalType.ToolResult,
    sessionId: SESSION_ID,
    observedAt: OBSERVED_AT,
    toolName: "Bash",
    ...overrides,
  };
}

test("createMcpServerConnectionOperation: a minimal event creates a row with an empty connection_key, null detail, and the deterministic id", async () => {
  await withOtelDb(async (db) => {
    const event = mcpEvent();
    await db.prisma.write((client) =>
      createMcpServerConnectionOperation(client, event, NOW)
    );

    const rows = await selectRows(
      db,
      ClaudeCodeOtelTableName.McpServerConnection
    );
    assert.equal(rows.length, 1);
    const row = rows[0];
    assert.equal(row?.session_id, SESSION_ID);
    assert.equal(row?.observed_at, OBSERVED_AT);
    assert.equal(row?.status, "connected");
    assert.equal(row?.connection_key, "");
    assert.equal(row?.transport_type, null);
    assert.equal(row?.server_scope, null);
    assert.equal(row?.duration_ms, null);
    assert.equal(row?.error_code, null);
    assert.equal(row?.is_plugin, null);
    assert.equal(row?.plugin_id_hash, null);
    assert.equal(row?.data_revision, effectiveDataRevision());
    assert.equal(
      row?.id,
      deterministicEventId(
        SESSION_ID,
        ClaudeCodeOtelTableName.McpServerConnection,
        OBSERVED_AT,
        "connected",
        mcpConnectionKeyOf(event)
      )
    );
  });
});

test("createMcpServerConnectionOperation: every optional detail is written verbatim on create", async () => {
  await withOtelDb(async (db) => {
    const event = mcpEvent({
      transportType: "stdio",
      serverScope: "project",
      durationMs: 250,
      errorCode: "ECONNRESET",
      isPlugin: true,
      pluginIdHash: "hash-abc",
    });
    await db.prisma.write((client) =>
      createMcpServerConnectionOperation(client, event, NOW)
    );

    const rows = await selectRows(
      db,
      ClaudeCodeOtelTableName.McpServerConnection
    );
    assert.equal(rows.length, 1);
    const row = rows[0];
    assert.equal(row?.connection_key, mcpConnectionKeyOf(event));
    assert.notEqual(row?.connection_key, "");
    assert.equal(row?.transport_type, "stdio");
    assert.equal(row?.server_scope, "project");
    assert.equal(Number(row?.duration_ms), 250);
    assert.equal(row?.error_code, "ECONNRESET");
    assert.equal(Number(row?.is_plugin), 1);
    assert.equal(row?.plugin_id_hash, "hash-abc");
  });
});

test("createMcpServerConnectionOperation: two attempts differing only in transport_type land as two rows", async () => {
  await withOtelDb(async (db) => {
    await db.prisma.write((client) =>
      createMcpServerConnectionOperation(
        client,
        mcpEvent({ transportType: "stdio" }),
        NOW
      )
    );
    await db.prisma.write((client) =>
      createMcpServerConnectionOperation(
        client,
        mcpEvent({ transportType: "http" }),
        NOW
      )
    );

    const rows = await selectRows(
      db,
      ClaudeCodeOtelTableName.McpServerConnection
    );
    assert.equal(rows.length, 2);
  });
});

test("createMcpServerConnectionOperation: a second call on the same key REPLACES a non-key detail field, including nulling one it omits", async () => {
  await withOtelDb(async (db) => {
    await db.prisma.write((client) =>
      createMcpServerConnectionOperation(
        client,
        mcpEvent({ transportType: "stdio", durationMs: 100 }),
        NOW
      )
    );
    await db.prisma.write((client) =>
      createMcpServerConnectionOperation(
        client,
        mcpEvent({ transportType: "stdio" }),
        NOW
      )
    );

    const rows = await selectRows(
      db,
      ClaudeCodeOtelTableName.McpServerConnection
    );
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.duration_ms, null);
  });
});

test("createAuthEventOperation: a minimal event creates a row with an empty occurrence_key, null detail, and the deterministic id", async () => {
  await withOtelDb(async (db) => {
    const event = authEvent();
    await db.prisma.write((client) =>
      createAuthEventOperation(client, event, NOW)
    );

    const rows = await selectRows(db, ClaudeCodeOtelTableName.AuthEvent);
    assert.equal(rows.length, 1);
    const row = rows[0];
    assert.equal(row?.action, "login");
    assert.equal(row?.occurrence_key, "");
    assert.equal(row?.success, null);
    assert.equal(row?.auth_method, null);
    assert.equal(row?.error_category, null);
    assert.equal(row?.status_code, null);
    assert.equal(row?.data_revision, effectiveDataRevision());
  });
});

test("createAuthEventOperation: two logins differing only in auth_method land as two rows", async () => {
  await withOtelDb(async (db) => {
    await db.prisma.write((client) =>
      createAuthEventOperation(client, authEvent({ authMethod: "oauth" }), NOW)
    );
    await db.prisma.write((client) =>
      createAuthEventOperation(
        client,
        authEvent({ authMethod: "api_key" }),
        NOW
      )
    );

    const rows = await selectRows(db, ClaudeCodeOtelTableName.AuthEvent);
    assert.equal(rows.length, 2);
  });
});

test("createAuthEventOperation: a genuinely identical repeat upserts to ONE row under the same id", async () => {
  await withOtelDb(async (db) => {
    const event = authEvent({ authMethod: "oauth", success: true });
    await db.prisma.write((client) =>
      createAuthEventOperation(client, event, NOW)
    );
    await db.prisma.write((client) =>
      createAuthEventOperation(client, event, NOW)
    );

    const rows = await selectRows(db, ClaudeCodeOtelTableName.AuthEvent);
    assert.equal(rows.length, 1);
  });
});

test("createPluginEventOperation: a minimal event creates a row with an empty plugin_key and the deterministic id", async () => {
  await withOtelDb(async (db) => {
    const event = pluginEvent();
    await db.prisma.write((client) =>
      createPluginEventOperation(client, event, NOW)
    );

    const rows = await selectRows(db, ClaudeCodeOtelTableName.PluginEvent);
    assert.equal(rows.length, 1);
    const row = rows[0];
    assert.equal(row?.lifecycle, ClaudeCodePluginLifecycle.Loaded);
    assert.equal(row?.plugin_key, "");
    assert.equal(row?.plugin_name, null);
    assert.equal(row?.install_trigger, null);
    assert.equal(
      row?.id,
      deterministicEventId(
        SESSION_ID,
        ClaudeCodeOtelTableName.PluginEvent,
        OBSERVED_AT,
        ClaudeCodePluginLifecycle.Loaded,
        pluginKeyOf(event)
      )
    );
  });
});

test("createPluginEventOperation: two plugins loaded at one instant land as two rows", async () => {
  await withOtelDb(async (db) => {
    await db.prisma.write((client) =>
      createPluginEventOperation(
        client,
        pluginEvent({ pluginName: "alpha" }),
        NOW
      )
    );
    await db.prisma.write((client) =>
      createPluginEventOperation(
        client,
        pluginEvent({ pluginName: "beta" }),
        NOW
      )
    );

    const rows = await selectRows(db, ClaudeCodeOtelTableName.PluginEvent);
    assert.equal(rows.length, 2);
  });
});

test("createPluginEventOperation: a second call on the same key REPLACES install_trigger, nulling it when omitted", async () => {
  await withOtelDb(async (db) => {
    await db.prisma.write((client) =>
      createPluginEventOperation(
        client,
        pluginEvent({ pluginName: "alpha", installTrigger: "startup" }),
        NOW
      )
    );
    await db.prisma.write((client) =>
      createPluginEventOperation(
        client,
        pluginEvent({ pluginName: "alpha" }),
        NOW
      )
    );

    const rows = await selectRows(db, ClaudeCodeOtelTableName.PluginEvent);
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.install_trigger, null);
  });
});

test("createLinesOfCodeOperation: a second call on the same key REPLACES line_count rather than summing it", async () => {
  await withOtelDb(async (db) => {
    await db.prisma.write((client) =>
      createLinesOfCodeOperation(client, locEvent({ lineCount: 120 }), NOW)
    );
    await db.prisma.write((client) =>
      createLinesOfCodeOperation(client, locEvent({ lineCount: 40 }), NOW)
    );

    const rows = await selectRows(db, ClaudeCodeOtelTableName.LinesOfCode);
    assert.equal(rows.length, 1);
    assert.equal(Number(rows[0]?.line_count), 40);
  });
});

test("createLinesOfCodeOperation: added and removed at one instant land as two rows", async () => {
  await withOtelDb(async (db) => {
    await db.prisma.write((client) =>
      createLinesOfCodeOperation(client, locEvent({ changeType: "added" }), NOW)
    );
    await db.prisma.write((client) =>
      createLinesOfCodeOperation(
        client,
        locEvent({ changeType: "removed" }),
        NOW
      )
    );

    const rows = await selectRows(db, ClaudeCodeOtelTableName.LinesOfCode);
    assert.equal(rows.length, 2);
  });
});

test("createSessionStartOperation: a second call on the same key REPLACES session_count rather than summing it", async () => {
  await withOtelDb(async (db) => {
    await db.prisma.write((client) =>
      createSessionStartOperation(
        client,
        sessionStartEvent({ sessionCount: 1 }),
        NOW
      )
    );
    await db.prisma.write((client) =>
      createSessionStartOperation(
        client,
        sessionStartEvent({ sessionCount: 2 }),
        NOW
      )
    );

    const rows = await selectRows(db, ClaudeCodeOtelTableName.SessionStart);
    assert.equal(rows.length, 1);
    assert.equal(Number(rows[0]?.session_count), 2);
  });
});

test("createSessionStartOperation: a genuinely identical repeat upserts to ONE row under the same id", async () => {
  await withOtelDb(async (db) => {
    const event = sessionStartEvent();
    const firstId = await db.prisma.write(async (client) => {
      const written = await createSessionStartOperation(client, event, NOW);
      return written.id;
    });
    const secondId = await db.prisma.write(async (client) => {
      const written = await createSessionStartOperation(client, event, NOW);
      return written.id;
    });

    const rows = await selectRows(db, ClaudeCodeOtelTableName.SessionStart);
    assert.equal(rows.length, 1);
    assert.equal(firstId, secondId);
  });
});

test("createActiveTimeOperation: a sub-second seconds value is stored as its exact fraction", async () => {
  await withOtelDb(async (db) => {
    await db.prisma.write((client) =>
      createActiveTimeOperation(client, activeTimeEvent({ seconds: 0.25 }), NOW)
    );

    const rows = await selectRows(db, ClaudeCodeOtelTableName.ActiveTime);
    assert.equal(rows.length, 1);
    assert.equal(Number(rows[0]?.seconds), 0.25);
  });
});

test("createActiveTimeOperation: a second call on the same key REPLACES seconds rather than summing it", async () => {
  await withOtelDb(async (db) => {
    await db.prisma.write((client) =>
      createActiveTimeOperation(client, activeTimeEvent({ seconds: 12 }), NOW)
    );
    await db.prisma.write((client) =>
      createActiveTimeOperation(client, activeTimeEvent({ seconds: 30 }), NOW)
    );

    const rows = await selectRows(db, ClaudeCodeOtelTableName.ActiveTime);
    assert.equal(rows.length, 1);
    assert.equal(Number(rows[0]?.seconds), 30);
  });
});

test("createActiveTimeOperation: the user's time and the CLI's time at one instant land as two rows", async () => {
  await withOtelDb(async (db) => {
    await db.prisma.write((client) =>
      createActiveTimeOperation(
        client,
        activeTimeEvent({ activityType: ClaudeCodeActivityType.User }),
        NOW
      )
    );
    await db.prisma.write((client) =>
      createActiveTimeOperation(
        client,
        activeTimeEvent({ activityType: ClaudeCodeActivityType.Cli }),
        NOW
      )
    );

    const rows = await selectRows(db, ClaudeCodeOtelTableName.ActiveTime);
    assert.equal(rows.length, 2);
  });
});

test("createToolResultOperation: a minimal event creates a row with an empty result_key, null detail, and the deterministic id", async () => {
  await withOtelDb(async (db) => {
    const event = toolResultEvent();
    await db.prisma.write((client) =>
      createToolResultOperation(client, event, NOW)
    );

    const rows = await selectRows(db, ClaudeCodeOtelTableName.ToolResult);
    assert.equal(rows.length, 1);
    const row = rows[0];
    assert.equal(row?.tool_name, "Bash");
    assert.equal(row?.result_key, "");
    assert.equal(row?.tool_use_id, null);
    assert.equal(row?.success, null);
    assert.equal(row?.error_type, null);
    assert.equal(row?.tool_input_size_bytes, null);
    assert.equal(row?.tool_result_size_bytes, null);
    assert.equal(row?.mcp_server_scope, null);
    assert.equal(
      row?.id,
      deterministicEventId(
        SESSION_ID,
        ClaudeCodeOtelTableName.ToolResult,
        OBSERVED_AT,
        "Bash",
        toolResultKeyOf(event)
      )
    );
  });
});

test("createToolResultOperation: every optional detail is written verbatim on create", async () => {
  await withOtelDb(async (db) => {
    const event = toolResultEvent({
      toolUseId: "toolu_01AAA",
      success: false,
      errorType: "Error:ENOENT",
      toolInputSizeBytes: 512,
      toolResultSizeBytes: 4096,
      mcpServerScope: "project",
    });
    await db.prisma.write((client) =>
      createToolResultOperation(client, event, NOW)
    );

    const rows = await selectRows(db, ClaudeCodeOtelTableName.ToolResult);
    assert.equal(rows.length, 1);
    const row = rows[0];
    assert.equal(row?.result_key, toolResultKeyOf(event));
    assert.notEqual(row?.result_key, "");
    assert.equal(row?.tool_use_id, "toolu_01AAA");
    assert.notEqual(row?.success, null);
    assert.equal(Number(row?.success), 0);
    assert.equal(row?.error_type, "Error:ENOENT");
    assert.equal(Number(row?.tool_input_size_bytes), 512);
    assert.equal(Number(row?.tool_result_size_bytes), 4096);
    assert.equal(row?.mcp_server_scope, "project");
  });
});

test("createToolResultOperation: two results in one millisecond stay separate rows per tool_use_id", async () => {
  await withOtelDb(async (db) => {
    await db.prisma.write((client) =>
      createToolResultOperation(
        client,
        toolResultEvent({ toolUseId: "toolu_01AAA" }),
        NOW
      )
    );
    await db.prisma.write((client) =>
      createToolResultOperation(
        client,
        toolResultEvent({ toolUseId: "toolu_01BBB" }),
        NOW
      )
    );

    const rows = await selectRows(db, ClaudeCodeOtelTableName.ToolResult);
    assert.equal(rows.length, 2);
  });
});

test("createToolResultOperation: a second call on the same key REPLACES detail, nulling a field the second call omits", async () => {
  await withOtelDb(async (db) => {
    await db.prisma.write((client) =>
      createToolResultOperation(
        client,
        toolResultEvent({
          toolUseId: "toolu_01AAA",
          success: true,
          toolInputSizeBytes: 512,
        }),
        NOW
      )
    );
    await db.prisma.write((client) =>
      createToolResultOperation(
        client,
        toolResultEvent({
          toolUseId: "toolu_01AAA",
          success: false,
          errorType: "Error:ENOENT",
        }),
        NOW
      )
    );

    const rows = await selectRows(db, ClaudeCodeOtelTableName.ToolResult);
    assert.equal(rows.length, 1);
    const row = rows[0];
    assert.notEqual(row?.success, null);
    assert.equal(Number(row?.success), 0);
    assert.equal(row?.error_type, "Error:ENOENT");
    assert.equal(row?.tool_input_size_bytes, null);
  });
});
