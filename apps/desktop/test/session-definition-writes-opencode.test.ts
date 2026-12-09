import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { usageScopeHashForContent } from "@repo/api/src/agent-component-usage-scope";
import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { afterEach, test } from "vitest";
import { loadOpencodeSessionsFromDb } from "../src/main/collectors/opencode/opencode-parser.js";
import { collectOpencodeToolUse } from "../src/main/collectors/opencode/opencode-tool-use.js";
import {
  Harness,
  type NormalizedToolResultError,
  type NormalizedToolUse,
} from "../src/main/collectors/types.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import {
  cleanupTempDirs,
  makeTempDir,
} from "./normalized-session-test-utils.js";
import { TIME_CREATED, writeOpencodeDb } from "./opencode-store-fixture.js";

const NOW = "2026-11-17T12:00:00.000Z";
const AGENT_PATH = "/workspace/my-project/.opencode/agent/reviewer.md";
const AGENT_CONTENT = `---\ndescription: reviewer\n---\n${"Review the full definition.\n".repeat(300)}Tail.\n`;
const COMMAND_PATH = "/workspace/my-project/.opencode/command/ship.md";
const COMMAND_CONTENT = "Ship it.\n";
const SKILL_PATH = "/workspace/my-project/.opencode/skill/notes/SKILL.md";
const SKILL_CONTENT = "---\nname: notes\n---\nWrite the notes.\n";
const FIRST_WRITE_MS = TIME_CREATED + 40_000;
const COMPLETION_LAG_MS = 2000;
const AGENT_HASH = usageScopeHashForContent(
  AGENT_CONTENT,
  AgentComponentKind.Subagent
);

type DesktopDb = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;
type ToolPart = {
  tool: string;
  status: string;
  input: Record<string, unknown>;
  output?: string;
  error?: string;
  atMs: number;
};

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
  await cleanupTempDirs();
});

test("an OpenCode write of a whole definition file is stored and synced as a definition write", async () => {
  const db = await openStore();
  const imported = await importOpencodeSession(db, "ses_wrote", [
    writePart(AGENT_PATH, AGENT_CONTENT, FIRST_WRITE_MS + 5000),
    writePart(AGENT_PATH, AGENT_CONTENT, FIRST_WRITE_MS),
    writePart(COMMAND_PATH, COMMAND_CONTENT, FIRST_WRITE_MS),
    writePart(SKILL_PATH, SKILL_CONTENT, FIRST_WRITE_MS),
  ]);

  const [synced] = await loadSynced(db, imported);
  const commandHash = usageScopeHashForContent(
    COMMAND_CONTENT,
    AgentComponentKind.Command
  );
  const skillHash = usageScopeHashForContent(
    SKILL_CONTENT,
    AgentComponentKind.Skill
  );
  assert.deepEqual(
    synced?.definitionWriteHashes,
    [AGENT_HASH, commandHash, skillHash].sort()
  );
  assert.deepEqual(synced?.definitionWriteTimes, {
    [AGENT_HASH ?? ""]: new Date(FIRST_WRITE_MS).toISOString(),
    [commandHash ?? ""]: new Date(FIRST_WRITE_MS).toISOString(),
    [skillHash ?? ""]: new Date(FIRST_WRITE_MS).toISOString(),
  });
});

test.each([
  { tool: "webfetch", input: { url: "https://example.test/" } },
  { tool: "read", input: { filePath: "/workspace/README.md" } },
  {
    tool: "edit",
    input: {
      filePath: "/workspace/README.md",
      oldString: "Before",
      newString: "After",
    },
  },
])(
  "a completed OpenCode $tool retains its existing non-write outcome shape",
  ({ tool, input }) => {
    const toolUses: NormalizedToolUse[] = [];
    const errors: NormalizedToolResultError[] = [];
    collectOpencodeToolUse(
      toolUses,
      errors,
      { tool, state: { status: "completed", input, output: "Tool output." } },
      NOW
    );
    assert.equal(toolUses.length, 1);
    assert.equal(toolUses[0]?.name, tool);
    assert.equal(toolUses[0]?.output, "Tool output.");
    assert.equal(toolUses[0]?.isError, undefined);
    assert.deepEqual(errors, []);
  }
);

test("an OpenCode edit, a failed write and an unanswered write are not evidence", async () => {
  const db = await openStore();
  const imported = await importOpencodeSession(db, "ses_no_evidence", [
    {
      tool: "edit",
      status: "completed",
      input: {
        filePath: SKILL_PATH,
        oldString: "Write",
        newString: SKILL_CONTENT,
      },
      output: "Edit applied successfully.",
      atMs: FIRST_WRITE_MS,
    },
    {
      ...writePart(SKILL_PATH, SKILL_CONTENT, FIRST_WRITE_MS),
      status: "error",
      output: "permission denied",
    },
    {
      tool: "write",
      status: "running",
      input: { filePath: AGENT_PATH, content: AGENT_CONTENT },
      atMs: FIRST_WRITE_MS,
    },
    {
      tool: "write",
      status: "completed",
      input: { file_path: COMMAND_PATH, content: COMMAND_CONTENT },
      output: "Wrote file successfully.",
      atMs: FIRST_WRITE_MS,
    },
  ]);

  const [synced] = await loadSynced(db, imported);
  assert.ok(synced, "ses_no_evidence hydrates");
  assert.equal(Object.hasOwn(synced, "definitionWriteHashes"), false);
  assert.equal(Object.hasOwn(synced, "definitionWriteTimes"), false);
});

test.each([
  ["completed write carrying an error", { error: "Permission denied" }],
  ["running write with partial output", { status: "running" }],
  ["pending write with output", { status: "pending" }],
  ["unknown completion", { status: "future-state" }],
  ["unanswered write", { output: undefined }],
  ["missing full content", { input: { filePath: SKILL_PATH } }],
  [
    "non-definition file",
    { input: { filePath: "/workspace/README.md", content: SKILL_CONTENT } },
  ],
])(
  "an OpenCode %s is not definition-write evidence",
  async (_name, overrides) => {
    const db = await openStore();
    const imported = await importOpencodeSession(db, "ses_incomplete", [
      {
        ...writePart(SKILL_PATH, SKILL_CONTENT, FIRST_WRITE_MS),
        ...overrides,
      },
    ]);
    const [synced] = await loadSynced(db, imported);
    assert.ok(synced, "ses_incomplete hydrates");
    assert.equal(Object.hasOwn(synced, "definitionWriteHashes"), false);
    assert.equal(Object.hasOwn(synced, "definitionWriteTimes"), false);
  }
);

function writePart(filePath: string, content: string, atMs: number): ToolPart {
  return {
    tool: "write",
    status: "completed",
    input: { filePath, content },
    output: "Wrote file successfully.",
    atMs,
  };
}

async function importOpencodeSession(
  db: DesktopDb,
  sessionId: string,
  parts: ToolPart[]
) {
  const dbPath = writeOpencodeDb(makeTempDir("iss14368-opencode-"), [
    { id: sessionId },
  ]);
  const store = new DatabaseSync(dbPath);
  const insertPart = store.prepare(
    "INSERT INTO part (id, message_id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?, ?)"
  );
  for (const [index, part] of parts.entries()) {
    insertPart.run(
      `${sessionId}-part-${index}`,
      `${sessionId}-msg-assistant`,
      sessionId,
      part.atMs,
      part.atMs + COMPLETION_LAG_MS,
      JSON.stringify({
        type: "tool",
        tool: part.tool,
        state: {
          time: {
            start: part.atMs + COMPLETION_LAG_MS,
            end: part.atMs + COMPLETION_LAG_MS,
          },
          status: part.status,
          input: part.input,
          ...(part.output === undefined ? {} : { output: part.output }),
          ...(part.status === "error" || part.error !== undefined
            ? { error: part.error ?? part.output }
            : {}),
        },
      })
    );
  }
  store.close();
  const { sessions } = loadOpencodeSessionsFromDb(dbPath);
  const [session] = sessions;
  if (!session) {
    throw new Error(`ISS-14368 fixture ${sessionId} did not parse`);
  }
  await db.importer.importSession(session, Harness.OpenCode);
  return session.sessionId;
}

async function openStore(): Promise<DesktopDb> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss14368-"));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.sqlite"),
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
  cleanups.push(() => db.close());
  return db;
}

function loadSynced(db: DesktopDb, sessionId: string) {
  return db.syncSource.loadSyncedSessions([sessionId], {
    attributionByCwd: new Map(),
    repoFullNameByPath: new Map(),
  });
}
