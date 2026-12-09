import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { usageScopeHashForContent } from "@repo/api/src/agent-component-usage-scope";
import { AgentComponentKind } from "@repo/api/src/types/agent-component";
import { afterEach, test } from "vitest";
import type { NormalizedToolUse } from "../src/main/collectors/types.js";
import {
  parseSessionDefinitionWrites,
  sessionDefinitionWritesText,
} from "../src/main/database/session-definition-writes.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { makeSession } from "./normalized-session-test-utils.js";

const NOW = "2026-11-17T12:00:00.000Z";
const STARTED_AT = "2026-11-17T11:00:00.000Z";
const OLD_FILE_MTIME_MS = Date.parse("2026-11-16T00:00:00.000Z");
const SKILL_PATH = "/repo/.claude/skills/release-notes/SKILL.md";
const SKILL_CONTENT = "---\nname: release-notes\n---\nWrite the notes.\n";
const AGENT_PATH = "/repo/.claude/agents/reviewer.md";
const AGENT_CONTENT = "---\nname: reviewer\n---\nReview the diff.\n";
const COMMAND_PATH = String.raw`C:\repo\.claude\commands\ship.md`;
const COMMAND_CONTENT = "Ship it.\n";
const SKILL_HASH =
  usageScopeHashForContent(SKILL_CONTENT, AgentComponentKind.Skill) ?? "";

type DesktopDb = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

const cleanups: Array<() => Promise<void>> = [];

afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) {
    await cleanup();
  }
});

test("a full-content Write to a definition file hashes to the revision's whole-file digest", () => {
  const text = sessionDefinitionWritesText({
    toolUses: [
      writeTool(SKILL_PATH, SKILL_CONTENT),
      writeTool(COMMAND_PATH, COMMAND_CONTENT),
    ],
    subagents: [{ toolUses: [writeTool(AGENT_PATH, AGENT_CONTENT)] }],
  });
  assert.deepEqual(
    parseSessionDefinitionWrites(text).definitionWriteHashes,
    [
      usageScopeHashForContent(SKILL_CONTENT, AgentComponentKind.Skill),
      usageScopeHashForContent(AGENT_CONTENT, AgentComponentKind.Subagent),
      usageScopeHashForContent(COMMAND_CONTENT, AgentComponentKind.Command),
    ].sort()
  );
});

test("an Edit, a failed or unanswered Write, a Write without content and a non-definition path yield no hash", () => {
  const text = sessionDefinitionWritesText({
    toolUses: [
      {
        name: "Edit",
        timestamp: NOW,
        input: {
          file_path: SKILL_PATH,
          old_string: "Write",
          new_string: SKILL_CONTENT,
        },
      },
      { ...writeTool(SKILL_PATH, SKILL_CONTENT), isError: true },
      {
        name: "Write",
        timestamp: NOW,
        input: { file_path: SKILL_PATH, content: SKILL_CONTENT },
      },
      { name: "Write", timestamp: NOW, input: { file_path: SKILL_PATH } },
      writeTool("/repo/README.md", SKILL_CONTENT),
      writeTool("/repo/.claude/agents/notes.txt", AGENT_CONTENT),
    ],
  });
  assert.equal(text, null);
});

test("corrupt stored text and malformed entries are omitted from the sync item", () => {
  const valid = "a".repeat(64);
  const other = "b".repeat(64);
  assert.deepEqual(parseSessionDefinitionWrites("{not json"), {});
  assert.deepEqual(parseSessionDefinitionWrites('{"a":1}'), {});
  assert.deepEqual(parseSessionDefinitionWrites('[{"hash":"nope"}]'), {});
  assert.deepEqual(
    parseSessionDefinitionWrites(
      JSON.stringify([
        { hash: "nope", writtenAt: NOW },
        { hash: valid, writtenAt: "not a time" },
        { hash: other, writtenAt: NOW },
        7,
      ])
    ),
    {
      definitionWriteHashes: [valid, other],
      definitionWriteTimes: { [other]: NOW },
    }
  );
});

test("each hash keeps the earliest recorded time of the Writes that produced it", () => {
  const earlier = "2026-11-17T09:00:00.000Z";
  const text = sessionDefinitionWritesText({
    toolUses: [
      writeTool(SKILL_PATH, SKILL_CONTENT),
      { ...writeTool(SKILL_PATH, SKILL_CONTENT), timestamp: null },
      { ...writeTool(AGENT_PATH, AGENT_CONTENT), timestamp: "garbage" },
    ],
    subagents: [
      {
        toolUses: [
          { ...writeTool(SKILL_PATH, SKILL_CONTENT), timestamp: earlier },
        ],
      },
    ],
  });
  const skillHash = SKILL_HASH;
  const agentHash = usageScopeHashForContent(
    AGENT_CONTENT,
    AgentComponentKind.Subagent
  );
  const parsed = parseSessionDefinitionWrites(text);
  assert.deepEqual(parsed.definitionWriteHashes, [skillHash, agentHash].sort());
  assert.deepEqual(parsed.definitionWriteTimes, { [skillHash]: earlier });
});

test("the importer stores the write hashes and the sync item carries them", async () => {
  const db = await openStore();
  await importSession(db, "wrote-skill", [
    writeTool(SKILL_PATH, SKILL_CONTENT),
  ]);
  const [synced] = await loadSynced(db, "wrote-skill");
  assert.deepEqual(synced?.definitionWriteHashes, [SKILL_HASH]);
  assert.deepEqual(synced?.definitionWriteTimes, { [SKILL_HASH]: NOW });
});

test("a session that wrote no definition file whole omits the field", async () => {
  const db = await openStore();
  await importSession(db, "edited-only", [
    {
      name: "Edit",
      timestamp: NOW,
      input: { file_path: SKILL_PATH, old_string: "a", new_string: "b" },
    },
  ]);
  const [synced] = await loadSynced(db, "edited-only");
  assert.ok(synced, "edited-only hydrates");
  assert.equal(Object.hasOwn(synced, "definitionWriteHashes"), false);
  assert.equal(Object.hasOwn(synced, "definitionWriteTimes"), false);
});

test("a re-import that adds a write replaces the stored set", async () => {
  const db = await openStore();
  await importSession(db, "grows", [writeTool(SKILL_PATH, SKILL_CONTENT)]);
  await importSession(db, "grows", [
    writeTool(SKILL_PATH, SKILL_CONTENT),
    writeTool(AGENT_PATH, AGENT_CONTENT),
  ]);
  const [synced] = await loadSynced(db, "grows");
  assert.deepEqual(
    synced?.definitionWriteHashes,
    [
      usageScopeHashForContent(SKILL_CONTENT, AgentComponentKind.Skill),
      usageScopeHashForContent(AGENT_CONTENT, AgentComponentKind.Subagent),
    ].sort()
  );
});

test("re-importing a session stored before the column fills it and resyncs the row", async () => {
  const db = await openStore();
  const toolUses = [writeTool(SKILL_PATH, SKILL_CONTENT)];
  await importSession(db, "pre-upgrade", toolUses);
  await db.run(
    "UPDATE sessions SET definition_write_hashes = NULL, updated_at = $1 WHERE id = $2",
    STARTED_AT,
    "pre-upgrade"
  );
  await importSession(db, "pre-upgrade", toolUses);
  const [synced] = await loadSynced(db, "pre-upgrade");
  assert.deepEqual(synced?.definitionWriteHashes, [
    usageScopeHashForContent(SKILL_CONTENT, AgentComponentKind.Skill),
  ]);
  assert.notEqual(synced?.updatedAt, STARTED_AT);
});

function writeTool(filePath: string, content: string): NormalizedToolUse {
  return {
    name: "Write",
    timestamp: NOW,
    input: { file_path: filePath, content },
    isError: false,
  };
}

async function openStore(): Promise<DesktopDb> {
  const dir = await mkdtemp(path.join(os.tmpdir(), "iss14348-"));
  cleanups.push(() => rm(dir, { recursive: true, force: true }));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "agent-dashboard.sqlite"),
    detectBillingMode: () => "metered_api",
    now: () => NOW,
  });
  cleanups.push(() => db.close());
  return db;
}

function importSession(
  db: DesktopDb,
  sessionId: string,
  toolUses: NormalizedToolUse[]
) {
  return db.importer.importSession(
    makeSession({
      sessionId,
      cwd: "/sandbox/project",
      startedAt: STARTED_AT,
      endedAt: STARTED_AT,
      fileModifiedAt: OLD_FILE_MTIME_MS,
      toolUses,
    }),
    "claude"
  );
}

function loadSynced(db: DesktopDb, sessionId: string) {
  return db.syncSource.loadSyncedSessions([sessionId], {
    attributionByCwd: new Map(),
    repoFullNameByPath: new Map(),
  });
}
