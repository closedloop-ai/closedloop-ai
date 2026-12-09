import assert from "node:assert/strict";
import { utimesSync } from "node:fs";
import path from "node:path";
import { GROK_SPAWN_SUBAGENT_TOOL } from "@repo/lib/harness/delegation-tool-names";
import { LaunchThreadSource } from "@repo/lib/harness/launch-attribution";
import { afterEach, describe, test } from "vitest";
import { createGrokCollector } from "../src/main/collectors/grok/grok-collector.js";
import {
  getGrokSessionsDir,
  isGrokWatchedFile,
  listGrokUpdateFiles,
} from "../src/main/collectors/grok/grok-home.js";
import type { NormalizedSession } from "../src/main/collectors/types.js";
import { buildSubagentDedupIndex } from "../src/main/database/subagent-dedup.js";
import { pairDelegationsWithSubagents } from "../src/main/database/subagent-spawn-matching.js";
import {
  CWD,
  chunk,
  GROUP,
  type Json,
  MODEL,
  update,
  writeSession,
  writeSubagentMeta,
} from "./grok-session-fixtures.js";
import {
  cleanupTempDirs,
  makeTempDir,
} from "./normalized-session-test-utils.js";

const PARENT_ID = "0192f0a0-0000-7000-8000-0000000000a0";
const CHILD_A = "0192f0a0-0000-7000-8000-0000000000c1";
const CHILD_B = "0192f0a0-0000-7000-8000-0000000000c2";
const GRANDCHILD = "0192f0a0-0000-7000-8000-0000000000d1";
const SUBAGENT_TYPE = "general-purpose";
const IMPORT_FAILED_PREFIX = "collector grok import failed";

const originalGrokHome = process.env.GROK_HOME;

afterEach(async () => {
  if (originalGrokHome === undefined) {
    Reflect.deleteProperty(process.env, "GROK_HOME");
  } else {
    process.env.GROK_HOME = originalGrokHome;
  }
  await cleanupTempDirs();
});

function summary(id: string, extra: Json = {}): Json {
  return {
    info: { id, cwd: CWD },
    created_at: new Date(1_780_000_000_000).toISOString(),
    current_model_id: MODEL,
    ...extra,
  };
}

function usage(inputTokens: number, outputTokens: number): Json {
  const row = { inputTokens, outputTokens, cachedReadTokens: 0 };
  return { session: { ...row, modelUsage: { [MODEL]: row } } };
}

function spawnCall(seconds: number, callId: string, childId: string): Json[] {
  return [
    update(seconds, {
      sessionUpdate: "tool_call",
      toolCallId: callId,
      title: "Subagent",
      rawInput: { description: "look", subagent_type: SUBAGENT_TYPE },
      _meta: {
        "x.ai/tool": { name: GROK_SPAWN_SUBAGENT_TOOL, kind: "task" },
      },
    }),
    update(seconds, {
      sessionUpdate: "tool_call_update",
      toolCallId: callId,
      status: "completed",
      rawOutput: { type: "Text", text: `spawned ${childId}` },
    }),
  ];
}

function childToolCall(seconds: number, callId: string): Json {
  return update(seconds, {
    sessionUpdate: "tool_call",
    toolCallId: callId,
    rawInput: { target_file: "a.ts" },
    _meta: { "x.ai/tool": { name: "read_file", kind: "read" } },
  });
}

function meta(childId: string): Json {
  return {
    subagent_id: childId,
    child_session_id: childId,
    parent_session_id: PARENT_ID,
    subagent_type: SUBAGENT_TYPE,
    description: "look",
    status: "completed",
  };
}

function writeChild(root: string, id: string, seconds: number): string {
  return writeSession(root, id, {
    summary: summary(id, { session_kind: "subagent" }),
    usage: usage(100, 10),
    updates: [
      update(seconds, chunk("user_message_chunk", "go")),
      childToolCall(seconds, `${id}-read`),
    ],
  });
}

function seedLinkedTree(): { root: string; parent: string; childA: string } {
  const root = makeTempDir("grok-subagents-");
  process.env.GROK_HOME = root;
  const parent = writeSession(root, PARENT_ID, {
    summary: summary(PARENT_ID),
    usage: usage(1000, 50),
    updates: [
      update(0, chunk("user_message_chunk", "fan out")),
      ...spawnCall(1, "call-spawn-1", CHILD_B),
      ...spawnCall(1, "call-spawn-2", CHILD_A),
    ],
  });
  const childA = writeChild(root, CHILD_A, 1);
  writeChild(root, CHILD_B, 1);
  writeSubagentMeta(root, PARENT_ID, CHILD_A, meta(CHILD_A));
  writeSubagentMeta(root, PARENT_ID, CHILD_B, meta(CHILD_B));
  return { root, parent, childA };
}

async function parseAll(): Promise<NormalizedSession[]> {
  const collector = createGrokCollector();
  const out: NormalizedSession[] = [];
  for (const source of listGrokUpdateFiles().sort()) {
    out.push(...(await collector.parse(source)));
  }
  return out;
}

function totalTokens(sessions: readonly NormalizedSession[]): number {
  let total = 0;
  for (const session of sessions) {
    for (const counts of Object.values(session.tokensByModel)) {
      total += counts.input + counts.output;
    }
  }
  return total;
}

describe("Grok subagent fold", () => {
  test("folds each child into its parent with linkage, owned tool uses and summed tokens", async () => {
    const { parent } = seedLinkedTree();
    const [session] = await createGrokCollector().parse(parent);

    assert.ok(session);
    const subagents = [...(session.subagents ?? [])].sort((a, b) =>
      a.id.localeCompare(b.id)
    );
    assert.deepEqual(
      subagents.map((s) => ({
        id: s.id,
        parentId: s.parentId,
        childSessionId: s.childSessionId,
        nativeSubagentId: s.nativeSubagentId,
        type: s.type,
        task: s.task,
        spawnedBy: s.metadata?.spawnedByToolUseId,
      })),
      [
        {
          id: CHILD_A,
          parentId: null,
          childSessionId: CHILD_A,
          nativeSubagentId: CHILD_A,
          type: SUBAGENT_TYPE,
          task: "look",
          spawnedBy: "call-spawn-2",
        },
        {
          id: CHILD_B,
          parentId: null,
          childSessionId: CHILD_B,
          nativeSubagentId: CHILD_B,
          type: SUBAGENT_TYPE,
          task: "look",
          spawnedBy: "call-spawn-1",
        },
      ]
    );
    const childToolOwners = session.toolUses
      .filter((t) => t.name === "read_file")
      .map((t) => [t.providerToolUseId, t.subagentId])
      .sort();
    assert.deepEqual(childToolOwners, [
      [`${CHILD_A}-read`, CHILD_A],
      [`${CHILD_B}-read`, CHILD_B],
    ]);
    assert.equal(
      totalTokens([session]),
      1000 + 50 + 2 * (100 + 10),
      "the root carries its own and both children's tokens"
    );
  });

  test("a folded child's own source yields nothing and is retired as a burst artifact, so nothing counts twice", async () => {
    const { parent, childA } = seedLinkedTree();
    const collector = createGrokCollector();

    assert.deepEqual(await collector.parse(childA), []);
    assert.equal(collector.isBurstArtifactSource?.(childA), true);
    assert.equal(collector.isBurstArtifactSource?.(parent), false);
    const all = await parseAll();
    assert.deepEqual(
      all.map((s) => s.sessionId),
      [PARENT_ID]
    );
    assert.equal(totalTokens(all), 1000 + 50 + 2 * (100 + 10));
  });

  test("the spawn join pairs each spawn_subagent call with the child it named, not by order", async () => {
    const { parent } = seedLinkedTree();
    const [session] = await createGrokCollector().parse(parent);
    assert.ok(session);
    const subagents = session.subagents ?? [];
    const agentIds = new Map(subagents.map((s) => [s.id, `agent-${s.id}`]));

    const dedup = buildSubagentDedupIndex(session, subagents, agentIds);
    assert.equal(
      dedup.parserSubagentIdBySpawnToolUseId.get("call-spawn-1"),
      CHILD_B
    );
    assert.equal(
      dedup.parserSubagentIdBySpawnToolUseId.get("call-spawn-2"),
      CHILD_A
    );
    const { pairs } = pairDelegationsWithSubagents(session, agentIds);
    assert.deepEqual(
      pairs.map((p) => [p.toolUse.providerToolUseId, p.parserSubagent?.id]),
      [
        ["call-spawn-1", CHILD_B],
        ["call-spawn-2", CHILD_A],
      ]
    );
  });

  test("a nested subagent folds into the root under its spawning subagent", async () => {
    const { root, parent } = seedLinkedTree();
    writeChild(root, GRANDCHILD, 2);
    writeSubagentMeta(root, CHILD_A, GRANDCHILD, {
      ...meta(GRANDCHILD),
      parent_session_id: CHILD_A,
    });

    const [session] = await createGrokCollector().parse(parent);

    const nested = session?.subagents?.find((s) => s.id === GRANDCHILD);
    assert.equal(nested?.parentId, CHILD_A);
    assert.deepEqual(
      (await parseAll()).map((s) => s.sessionId),
      [PARENT_ID]
    );
  });

  test("a malformed or incomplete meta is skipped and reported; its child stays its own session", async () => {
    const root = makeTempDir("grok-subagents-bad-");
    process.env.GROK_HOME = root;
    const parent = writeSession(root, PARENT_ID, {
      summary: summary(PARENT_ID),
      usage: usage(1000, 50),
      updates: [update(0, chunk("user_message_chunk", "fan out"))],
    });
    writeChild(root, CHILD_A, 1);
    writeChild(root, CHILD_B, 1);
    const badJson = writeSubagentMeta(root, PARENT_ID, CHILD_A, "{not json");
    const noChild = writeSubagentMeta(root, PARENT_ID, CHILD_B, {
      subagent_id: CHILD_B,
    });
    const lines: string[] = [];
    const collector = createGrokCollector({ log: (l) => lines.push(l) });

    const [session] = await collector.parse(parent);

    assert.ok(session);
    assert.equal(session.subagents, undefined);
    assert.deepEqual(
      lines
        .filter((l) => l.startsWith(IMPORT_FAILED_PREFIX))
        .map((l) => [badJson, noChild].find((p) => l.includes(p)))
        .sort(),
      [badJson, noChild].sort()
    );
    const all = await parseAll();
    assert.deepEqual(
      all.map((s) => s.sessionId).sort(),
      [PARENT_ID, CHILD_A, CHILD_B].sort()
    );
    assert.equal(totalTokens(all), 1000 + 50 + 2 * (100 + 10));
  });

  test("a child whose parent is absent imports on its own and keeps its parent linkage", async () => {
    const root = makeTempDir("grok-subagents-orphan-");
    process.env.GROK_HOME = root;
    const child = writeSession(root, CHILD_A, {
      summary: summary(CHILD_A, {
        session_kind: "subagent",
        parent_session_id: PARENT_ID,
      }),
      usage: usage(100, 10),
      updates: [update(1, chunk("user_message_chunk", "go"))],
    });
    const collector = createGrokCollector();

    const [session] = await collector.parse(child);

    assert.equal(session?.sessionId, CHILD_A);
    assert.deepEqual(session?.harnessLaunchAttribution, {
      threadSource: LaunchThreadSource.Subagent,
      parentThreadId: PARENT_ID,
    });
    assert.equal(collector.isBurstArtifactSource?.(child), false);
  });

  test("a root session states no spawn", async () => {
    const { parent } = seedLinkedTree();
    const [session] = await createGrokCollector().parse(parent);
    assert.equal(session?.harnessLaunchAttribution, undefined);
  });
});

describe("Grok subagent watch and catch-up", () => {
  test("watches a subagent meta, and maps it and a child's files to the root's source", () => {
    const { parent } = seedLinkedTree();
    const collector = createGrokCollector();
    const sessionsRoot = getGrokSessionsDir();
    const metaRel = path.join(
      GROUP,
      PARENT_ID,
      "subagents",
      CHILD_A,
      "meta.json"
    );

    assert.equal(isGrokWatchedFile(metaRel), true);
    assert.equal(isGrokWatchedFile(path.join(GROUP, "x", "meta.json")), false);
    for (const rel of [
      metaRel,
      path.join(GROUP, CHILD_A, "updates.jsonl"),
      path.join(GROUP, CHILD_B, "usage.json"),
      path.join(GROUP, PARENT_ID, "summary.json"),
    ]) {
      assert.deepEqual(
        collector.sourcePathsForWatchEvent?.(sessionsRoot, rel),
        [path.resolve(parent)]
      );
    }
  });

  test("the root's catch-up mtime moves when a child's file or a meta is rewritten", () => {
    const { root, parent } = seedLinkedTree();
    const collector = createGrokCollector();
    const childUsage = path.join(
      root,
      "sessions",
      GROUP,
      CHILD_B,
      "usage.json"
    );
    const before = collector.extraMtime?.(parent) ?? 0;
    const later = new Date(before + 60_000);

    utimesSync(childUsage, later, later);

    assert.equal(
      Math.round(collector.extraMtime?.(parent) ?? 0),
      later.getTime()
    );
    const metaPath = path.join(
      root,
      "sessions",
      GROUP,
      PARENT_ID,
      "subagents",
      CHILD_A,
      "meta.json"
    );
    const latest = new Date(later.getTime() + 60_000);
    utimesSync(metaPath, latest, latest);
    assert.equal(
      Math.round(collector.extraMtime?.(parent) ?? 0),
      latest.getTime()
    );
  });

  test("a meta written after the child was listed is picked up once the meta event invalidates the graph", async () => {
    const root = makeTempDir("grok-subagents-late-");
    process.env.GROK_HOME = root;
    const parent = writeSession(root, PARENT_ID, {
      summary: summary(PARENT_ID),
      updates: [update(0, chunk("user_message_chunk", "fan out"))],
    });
    const child = writeChild(root, CHILD_A, 1);
    const collector = createGrokCollector();
    assert.equal((await collector.parse(child)).length, 1);

    writeSubagentMeta(root, PARENT_ID, CHILD_A, meta(CHILD_A));
    const mapped = collector.sourcePathsForWatchEvent?.(
      getGrokSessionsDir(),
      path.join(GROUP, PARENT_ID, "subagents", CHILD_A, "meta.json")
    );

    assert.deepEqual(mapped, [path.resolve(parent)]);
    assert.deepEqual(await collector.parse(child), []);
    assert.equal(collector.isBurstArtifactSource?.(child), true);
  });
});
