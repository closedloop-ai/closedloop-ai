import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, test } from "vitest";
import { createOpencodeCollector } from "../src/main/collectors/opencode/opencode-collector.js";
import {
  loadSessionParentLinksFromDb,
  loadSessionsFromDb,
  OpencodeParentLinkReadStatus,
  type OpencodeSessionLink,
  readSessionParentLinks,
} from "../src/main/collectors/opencode/opencode-parser.js";
import { foldOpencodeSubagents } from "../src/main/collectors/opencode/opencode-subagent-fold.js";
import type { NormalizedSession } from "../src/main/collectors/types.js";
import {
  cleanupTempDirs,
  makeTempDir,
} from "./normalized-session-test-utils.js";

afterEach(cleanupTempDirs);

const OPENCODE_SCHEMA_WITH_PARENT_DDL = `
  CREATE TABLE session (
    id TEXT PRIMARY KEY, parent_id TEXT, slug TEXT, directory TEXT NOT NULL,
    title TEXT NOT NULL, version TEXT NOT NULL, agent TEXT, model TEXT,
    permission TEXT, time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL,
    tokens_input INTEGER DEFAULT 0 NOT NULL, tokens_output INTEGER DEFAULT 0 NOT NULL,
    tokens_reasoning INTEGER DEFAULT 0 NOT NULL, tokens_cache_read INTEGER DEFAULT 0 NOT NULL,
    tokens_cache_write INTEGER DEFAULT 0 NOT NULL
  );
  CREATE TABLE message (
    id TEXT PRIMARY KEY, session_id TEXT NOT NULL, time_created INTEGER NOT NULL,
    time_updated INTEGER NOT NULL, data TEXT NOT NULL
  );
  CREATE TABLE part (
    id TEXT PRIMARY KEY, message_id TEXT NOT NULL, session_id TEXT NOT NULL,
    time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL
  );
`;

type SessionSpec = {
  id: string;
  parentId: string | null;
  tokensInput: number;
  tokensOutput: number;
  toolName: string;
};

function insertSession(db: DatabaseSync, spec: SessionSpec): void {
  db.prepare(`
    INSERT INTO session (
      id, parent_id, slug, directory, title, version, agent, model, permission,
      time_created, time_updated, tokens_input, tokens_output,
      tokens_reasoning, tokens_cache_read, tokens_cache_write
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    spec.id,
    spec.parentId,
    `slug-${spec.id}`,
    "/workspace/my-project",
    `Title ${spec.id}`,
    "1.15.5",
    "build",
    JSON.stringify({ id: "oc-model", providerID: "opencode" }),
    "",
    1_710_000_000_000,
    1_710_000_060_000,
    spec.tokensInput,
    spec.tokensOutput,
    0,
    0,
    0
  );
  const insertMessage = db.prepare(
    "INSERT INTO message (id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?)"
  );
  insertMessage.run(
    `${spec.id}-msg-user`,
    spec.id,
    1_710_000_000_000,
    1_710_000_000_000,
    JSON.stringify({ role: "user", time: { created: 1_710_000_000_000 } })
  );
  insertMessage.run(
    `${spec.id}-msg-assistant`,
    spec.id,
    1_710_000_030_000,
    1_710_000_030_000,
    JSON.stringify({
      role: "assistant",
      time: { created: 1_710_000_030_000 },
    })
  );
  db.prepare(
    "INSERT INTO part (id, message_id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?, ?)"
  ).run(
    `${spec.id}-part-tool`,
    `${spec.id}-msg-assistant`,
    spec.id,
    1_710_000_031_000,
    1_710_000_031_000,
    JSON.stringify({
      type: "tool",
      tool: spec.toolName,
      time: { created: 1_710_000_031_000 },
      state: { status: "completed", output: "ok" },
    })
  );
}

function writeParentChildDb(dir: string): string {
  const dbPath = path.join(dir, "opencode.db");
  const db = new DatabaseSync(dbPath);
  db.exec(OPENCODE_SCHEMA_WITH_PARENT_DDL);
  insertSession(db, {
    id: "ses_root",
    parentId: null,
    tokensInput: 100,
    tokensOutput: 20,
    toolName: "root_tool",
  });
  insertSession(db, {
    id: "ses_child",
    parentId: "ses_root",
    tokensInput: 40,
    tokensOutput: 8,
    toolName: "child_tool",
  });
  db.close();
  return dbPath;
}

function foldFromDb(dbPath: string): NormalizedSession[] {
  return foldOpencodeSubagents(
    loadSessionsFromDb(dbPath),
    loadSessionParentLinksFromDb(dbPath)
  );
}

test("OpenCode subagent session nests under its parent via session.parent_id", () => {
  const dir = makeTempDir("opencode-subagent-nest-");
  const dbPath = writeParentChildDb(dir);

  const folded = foldFromDb(dbPath);
  assert.equal(folded.length, 1);
  const [root] = folded;
  assert.equal(root.sessionId, "opencode-ses_root");
  assert.ok(root.subagents);
  assert.equal(root.subagents?.length, 1);
});

test("OpenCode subagent identity keys off the child's content-derived session id (FEA-4335)", () => {
  const dir = makeTempDir("opencode-subagent-identity-");
  const dbPath = writeParentChildDb(dir);

  const [root] = foldFromDb(dbPath);
  const subagent = root.subagents?.[0];
  assert.ok(subagent);
  assert.equal(subagent?.id, "ses_child");
  assert.equal(subagent?.nativeSubagentId, "ses_child");
  assert.equal(subagent?.childSessionId, "opencode-ses_child");
  assert.equal(subagent?.parentId, null);
});

test("OpenCode subagent tool-uses and tokens fold into the root session", () => {
  const dir = makeTempDir("opencode-subagent-rollup-");
  const dbPath = writeParentChildDb(dir);

  const [root] = foldFromDb(dbPath);
  const subagent = root.subagents?.[0];
  assert.ok(subagent);
  const childTool = subagent?.toolUses?.find((t) => t.name === "child_tool");
  assert.ok(childTool);
  assert.equal(childTool?.subagentId, "ses_child");
  const rootToolNames = root.toolUses.map((t) => t.name).sort();
  assert.deepEqual(rootToolNames, ["child_tool", "root_tool"]);
  const rootChildTool = root.toolUses.find((t) => t.name === "child_tool");
  assert.equal(rootChildTool?.subagentId, "ses_child");
  const rootOwnTool = root.toolUses.find((t) => t.name === "root_tool");
  assert.equal(rootOwnTool?.subagentId, undefined);
  assert.equal(root.tokensByModel["oc-model"].input, 100 + 40);
  assert.equal(root.tokensByModel["oc-model"].output, 20 + 8);
});

function insertSessionWithTokenMessage(
  db: DatabaseSync,
  spec: { id: string; parentId: string | null; input: number; output: number }
): void {
  db.prepare(`
    INSERT INTO session (
      id, parent_id, slug, directory, title, version, agent, model, permission,
      time_created, time_updated, tokens_input, tokens_output,
      tokens_reasoning, tokens_cache_read, tokens_cache_write
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    spec.id,
    spec.parentId,
    `slug-${spec.id}`,
    "/workspace/my-project",
    `Title ${spec.id}`,
    "1.15.5",
    "build",
    JSON.stringify({ id: "oc-model", providerID: "opencode" }),
    "",
    1_710_000_000_000,
    1_710_000_060_000,
    spec.input,
    spec.output,
    0,
    0,
    0
  );
  db.prepare(
    "INSERT INTO message (id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?)"
  ).run(
    `${spec.id}-msg-assistant`,
    spec.id,
    1_710_000_030_000,
    1_710_000_030_000,
    JSON.stringify({
      role: "assistant",
      time: { created: 1_710_000_030_000 },
      modelID: "oc-model",
      tokens: { input: spec.input, output: spec.output, cache: {} },
    })
  );
}

test("OpenCode folded child token records carry the child's subagentId (FEA-3597 round-trip provenance)", () => {
  const dir = makeTempDir("opencode-subagent-tokenprov-");
  const dbPath = path.join(dir, "opencode.db");
  const db = new DatabaseSync(dbPath);
  db.exec(OPENCODE_SCHEMA_WITH_PARENT_DDL);
  insertSessionWithTokenMessage(db, {
    id: "ses_root",
    parentId: null,
    input: 100,
    output: 20,
  });
  insertSessionWithTokenMessage(db, {
    id: "ses_child",
    parentId: "ses_root",
    input: 40,
    output: 8,
  });
  db.close();

  const [root] = foldFromDb(dbPath);
  assert.ok(root.tokenSeries.length > 0);
  const childRecords = root.tokenSeries.filter(
    (record) => record.subagentId === "ses_child"
  );
  assert.ok(
    childRecords.length > 0,
    "at least one child token record folds onto the root stamped with its subagentId"
  );
  const parentRecords = root.tokenSeries.filter(
    (record) => record.subagentId === undefined
  );
  assert.ok(
    parentRecords.length > 0,
    "the root's own token records keep parent provenance (no subagentId)"
  );
  const subagentSeries = root.subagents?.[0]?.tokenSeries ?? [];
  assert.ok(subagentSeries.length > 0);
  assert.ok(
    subagentSeries.every((record) => record.subagentId === "ses_child"),
    "the subagent entry's own tokenSeries is fully stamped with its id"
  );
});

test("OpenCode fold recomputes root artifacts so a child-only PR ref surfaces on the root", () => {
  const dir = makeTempDir("opencode-subagent-artifacts-");
  const dbPath = path.join(dir, "opencode.db");
  const db = new DatabaseSync(dbPath);
  db.exec(OPENCODE_SCHEMA_WITH_PARENT_DDL);
  insertSession(db, {
    id: "ses_root",
    parentId: null,
    tokensInput: 100,
    tokensOutput: 20,
    toolName: "root_tool",
  });
  const childPrUrl = "https://github.com/closedloop-ai/closedloop-ai/pull/4097";
  db.prepare(`
    INSERT INTO session (
      id, parent_id, slug, directory, title, version, agent, model, permission,
      time_created, time_updated, tokens_input, tokens_output,
      tokens_reasoning, tokens_cache_read, tokens_cache_write
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(
    "ses_child",
    "ses_root",
    "slug-ses_child",
    "/workspace/my-project",
    "Title ses_child",
    "1.15.5",
    "build",
    JSON.stringify({ id: "oc-model", providerID: "opencode" }),
    "",
    1_710_000_000_000,
    1_710_000_060_000,
    40,
    8,
    0,
    0,
    0
  );
  db.prepare(
    "INSERT INTO message (id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?)"
  ).run(
    "ses_child-msg-assistant",
    "ses_child",
    1_710_000_030_000,
    1_710_000_030_000,
    JSON.stringify({ role: "assistant", time: { created: 1_710_000_030_000 } })
  );
  db.prepare(
    "INSERT INTO part (id, message_id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?, ?)"
  ).run(
    "ses_child-part-tool",
    "ses_child-msg-assistant",
    "ses_child",
    1_710_000_031_000,
    1_710_000_031_000,
    JSON.stringify({
      type: "tool",
      tool: "bash",
      time: { created: 1_710_000_031_000 },
      state: {
        status: "completed",
        output: `Created PR ${childPrUrl}`,
      },
    })
  );
  db.close();

  const [root] = foldFromDb(dbPath);
  const rootPrUrls = root.artifacts.prs.map((pr) => pr.url);
  assert.ok(
    rootPrUrls.includes(childPrUrl),
    `root artifacts include the child-only PR ref; got ${JSON.stringify(rootPrUrls)}`
  );
});

test("OpenCode collector.parse folds subagents on the production import path", async () => {
  const dir = makeTempDir("opencode-subagent-collector-");
  writeParentChildDb(dir);
  const collector = createOpencodeCollector({ dataDir: dir });

  const sessions = await collector.parse(path.join(dir, "opencode.db"));
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].sessionId, "opencode-ses_root");
  assert.equal(sessions[0].subagents?.length, 1);
  assert.equal(sessions[0].subagents?.[0].id, "ses_child");
});

test("OpenCode nested subagent chain reports its direct subagent parent", () => {
  const dir = makeTempDir("opencode-subagent-chain-");
  const dbPath = path.join(dir, "opencode.db");
  const db = new DatabaseSync(dbPath);
  db.exec(OPENCODE_SCHEMA_WITH_PARENT_DDL);
  insertSession(db, {
    id: "ses_root",
    parentId: null,
    tokensInput: 10,
    tokensOutput: 2,
    toolName: "root_tool",
  });
  insertSession(db, {
    id: "ses_child",
    parentId: "ses_root",
    tokensInput: 20,
    tokensOutput: 4,
    toolName: "child_tool",
  });
  insertSession(db, {
    id: "ses_grandchild",
    parentId: "ses_child",
    tokensInput: 30,
    tokensOutput: 6,
    toolName: "grandchild_tool",
  });
  db.close();

  const folded = foldFromDb(dbPath);
  assert.equal(folded.length, 1);
  const [root] = folded;
  assert.equal(root.subagents?.length, 2);
  const grandchild = root.subagents?.find((s) => s.id === "ses_grandchild");
  const child = root.subagents?.find((s) => s.id === "ses_child");
  assert.equal(grandchild?.parentId, "ses_child");
  assert.equal(child?.parentId, null);
  assert.equal(root.tokensByModel["oc-model"].input, 10 + 20 + 30);
});

test("OpenCode sessions stay top-level when the DB has no parent_id column (fallback)", () => {
  const dir = makeTempDir("opencode-subagent-noparent-");
  const dbPath = path.join(dir, "opencode.db");
  const db = new DatabaseSync(dbPath);
  db.exec(`
    CREATE TABLE session (
      id TEXT PRIMARY KEY, slug TEXT, directory TEXT NOT NULL, title TEXT NOT NULL,
      version TEXT NOT NULL, agent TEXT, model TEXT, permission TEXT,
      time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL,
      tokens_input INTEGER DEFAULT 0 NOT NULL, tokens_output INTEGER DEFAULT 0 NOT NULL,
      tokens_reasoning INTEGER DEFAULT 0 NOT NULL, tokens_cache_read INTEGER DEFAULT 0 NOT NULL,
      tokens_cache_write INTEGER DEFAULT 0 NOT NULL
    );
    CREATE TABLE message (
      id TEXT PRIMARY KEY, session_id TEXT NOT NULL, time_created INTEGER NOT NULL,
      time_updated INTEGER NOT NULL, data TEXT NOT NULL
    );
    CREATE TABLE part (
      id TEXT PRIMARY KEY, message_id TEXT NOT NULL, session_id TEXT NOT NULL,
      time_created INTEGER NOT NULL, time_updated INTEGER NOT NULL, data TEXT NOT NULL
    );
  `);
  const insertMessage = db.prepare(
    "INSERT INTO message (id, session_id, time_created, time_updated, data) VALUES (?, ?, ?, ?, ?)"
  );
  for (const id of ["ses_a", "ses_b"]) {
    db.prepare(`
      INSERT INTO session (
        id, slug, directory, title, version, agent, model, permission,
        time_created, time_updated, tokens_input, tokens_output,
        tokens_reasoning, tokens_cache_read, tokens_cache_write
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `).run(
      id,
      `slug-${id}`,
      "/workspace/my-project",
      `Title ${id}`,
      "1.15.5",
      "build",
      JSON.stringify({ id: "oc-model", providerID: "opencode" }),
      "",
      1_710_000_000_000,
      1_710_000_060_000,
      10,
      2,
      0,
      0,
      0
    );
    insertMessage.run(
      `${id}-msg`,
      id,
      1_710_000_000_000,
      1_710_000_000_000,
      JSON.stringify({ role: "user", time: { created: 1_710_000_000_000 } })
    );
  }
  db.close();

  const folded = foldFromDb(dbPath);
  assert.equal(folded.length, 2);
  for (const session of folded) {
    assert.equal(session.subagents, undefined);
  }
});

test("ISS-4649: a legacy DB (no parent_id column) reads as Legacy, not Unreadable", () => {
  const dir = makeTempDir("opencode-linkread-legacy-");
  const dbPath = path.join(dir, "opencode.db");
  const db = new DatabaseSync(dbPath);
  db.exec("CREATE TABLE session (id TEXT PRIMARY KEY, title TEXT);");
  db.close();

  const read = readSessionParentLinks(dbPath);
  assert.equal(read.status, OpencodeParentLinkReadStatus.Legacy);
});

test("ISS-4649: a missing DB reads as Legacy (nothing to nest, nothing failed)", () => {
  const dir = makeTempDir("opencode-linkread-missing-");
  const read = readSessionParentLinks(path.join(dir, "absent.db"));
  assert.equal(read.status, OpencodeParentLinkReadStatus.Legacy);
});

test("ISS-4649: an unreadable DB reads as Unreadable, NOT as a legacy empty", () => {
  const dir = makeTempDir("opencode-linkread-corrupt-");
  const dbPath = path.join(dir, "opencode.db");
  fs.writeFileSync(dbPath, "this is not a sqlite database");

  const read = readSessionParentLinks(dbPath);
  assert.equal(
    read.status,
    OpencodeParentLinkReadStatus.Unreadable,
    "a failed read must be distinguishable from a legacy schema"
  );
  assert.deepEqual(loadSessionParentLinksFromDb(dbPath), []);
});

test("ISS-4649: the collector REFUSES the import when the DB cannot be read", async () => {
  const dir = makeTempDir("opencode-collector-corrupt-");
  fs.writeFileSync(path.join(dir, "opencode.db"), "not a sqlite database");
  const collector = createOpencodeCollector({ dataDir: dir });

  await assert.rejects(
    async () => await collector.parse(path.join(dir, "opencode.db"))
  );
});

const MONITORED_IMPORT_FAILURE_PREFIX_RE =
  /^collector opencode import failed: /;
const UNREADABLE_LINKAGE_REASON_RE = /parent linkage unreadable/;
const UNDERLYING_SQLITE_ERROR_RE = /database is locked/;

test("ISS-4649: an unreadable LINKAGE on an otherwise-loadable DB refuses the tick and logs on the monitored channel", async () => {
  const dir = makeTempDir("opencode-collector-linkage-busy-");
  writeParentChildDb(dir);
  const logs: string[] = [];
  const collector = createOpencodeCollector({
    dataDir: dir,
    log: (message) => logs.push(message),
    readParentLinks: () => ({
      error: new Error("database is locked"),
      status: OpencodeParentLinkReadStatus.Unreadable,
    }),
  });

  await assert.rejects(
    async () => await collector.parse(path.join(dir, "opencode.db"))
  );
  assert.equal(logs.length, 1, `expected one log line; got ${logs.length}`);
  assert.match(logs[0], MONITORED_IMPORT_FAILURE_PREFIX_RE);
  assert.match(logs[0], UNREADABLE_LINKAGE_REASON_RE);
  assert.match(logs[0], UNDERLYING_SQLITE_ERROR_RE);
});

test("ISS-4649: a readable linkage still folds and logs nothing", async () => {
  const dir = makeTempDir("opencode-collector-linkage-ok-");
  writeParentChildDb(dir);
  const logs: string[] = [];
  const collector = createOpencodeCollector({
    dataDir: dir,
    log: (message) => logs.push(message),
  });

  const sessions = await collector.parse(path.join(dir, "opencode.db"));
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].subagents?.length, 1);
  assert.deepEqual(logs, []);
});

test("ISS-4649: a parent cycle still yields top-level sessions (memo is cycle-safe)", () => {
  const sessions: NormalizedSession[] = [
    makeMinimalSession("opencode-ses_a"),
    makeMinimalSession("opencode-ses_b"),
  ];
  const folded = foldOpencodeSubagents(sessions, [
    { sessionId: "ses_a", parentId: "ses_b" },
    { sessionId: "ses_b", parentId: "ses_a" },
  ]);

  assert.equal(folded.length, 2);
  assert.deepEqual(folded.map((s) => s.sessionId).sort(), [
    "opencode-ses_a",
    "opencode-ses_b",
  ]);
});

test("ISS-4649: a deep chain folds every descendant onto the one true root", () => {
  const depth = 40;
  const sessions: NormalizedSession[] = [makeMinimalSession("opencode-ses_0")];
  const links: OpencodeSessionLink[] = [{ sessionId: "ses_0", parentId: null }];
  for (let index = 1; index <= depth; index += 1) {
    sessions.push(makeMinimalSession(`opencode-ses_${index}`));
    links.push({ sessionId: `ses_${index}`, parentId: `ses_${index - 1}` });
    sessions.push(makeMinimalSession(`opencode-sib_${index}`));
    links.push({ sessionId: `sib_${index}`, parentId: `ses_${index - 1}` });
  }

  const folded = foldOpencodeSubagents(sessions, links);

  assert.equal(folded.length, 1, "everything folds onto the single root");
  assert.equal(folded[0].sessionId, "opencode-ses_0");
  assert.equal(folded[0].subagents?.length, depth * 2);
});

test("ISS-5302: a DB WITH a parent_id column reads as Linked, carrying every row's linkage", () => {
  const dir = makeTempDir("opencode-linkread-linked-");
  const dbPath = writeParentChildDb(dir);

  const read = readSessionParentLinks(dbPath);
  assert.equal(read.status, OpencodeParentLinkReadStatus.Linked);
  const links =
    read.status === OpencodeParentLinkReadStatus.Linked ? read.links : [];
  assert.deepEqual(
    [...links].sort((a, b) => a.sessionId.localeCompare(b.sessionId)),
    [
      { parentId: "ses_root", sessionId: "ses_child" },
      { parentId: null, sessionId: "ses_root" },
    ]
  );
});

test("ISS-5302: a session row with a NULL id is skipped, never filed under a stringified null", () => {
  const dir = makeTempDir("opencode-linkread-nullid-");
  const dbPath = writeParentChildDb(dir);
  const db = new DatabaseSync(dbPath);
  db.prepare(`
    INSERT INTO session (
      id, parent_id, directory, title, version, time_created, time_updated
    ) VALUES (NULL, ?, ?, ?, ?, ?, ?)
  `).run(
    "ses_root",
    "/workspace/my-project",
    "Title (id-less row)",
    "1.15.5",
    1_710_000_000_000,
    1_710_000_060_000
  );
  db.close();

  const read = readSessionParentLinks(dbPath);
  assert.equal(read.status, OpencodeParentLinkReadStatus.Linked);
  const links =
    read.status === OpencodeParentLinkReadStatus.Linked ? read.links : [];
  assert.deepEqual(
    [...links].sort((a, b) => a.sessionId.localeCompare(b.sessionId)),
    [
      { parentId: "ses_root", sessionId: "ses_child" },
      { parentId: null, sessionId: "ses_root" },
    ]
  );
  assert.equal(
    links.some((link) => link.sessionId === "null"),
    false
  );
});

function makeMinimalSession(sessionId: string): NormalizedSession {
  return {
    sessionId,
    harness: "opencode",
    cwd: "/workspace/my-project",
    startedAt: new Date(1_710_000_000_000).toISOString(),
    endedAt: new Date(1_710_000_060_000).toISOString(),
    status: "completed",
    events: [],
    toolUses: [],
    tokenSeries: [],
    tokensByModel: {},
  } as unknown as NormalizedSession;
}
