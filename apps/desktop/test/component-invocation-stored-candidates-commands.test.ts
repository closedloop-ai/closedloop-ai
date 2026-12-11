import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  AgentComponentInvocationAnchorKind,
  AgentComponentInvocationKind,
} from "@repo/api/src/types/agent-component-invocation";
import { describe, expect, it } from "vitest";
import {
  applyStoredSpawnClaimKeys,
  priorResolvedCommandKeys,
  storedBaseCandidate,
  storedCommandCandidates,
} from "../src/main/database/component-invocation-stored-candidates.js";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { DELEGATION_TOOL_NAMES } from "../src/main/database/subagent-dedup.js";

type TestDb = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

const NOW = "2026-09-21T12:00:00.000Z";
const T1 = "2026-09-21T11:00:00.000Z";
const FULL_SNAPSHOT = {
  kind: "command",
  rawName: "foo",
  normalizedName: "foo",
  content: "# foo",
};

describe("storedCommandCandidates slash-command parsing", () => {
  it("drops entries missing a name or a timestamp", async () => {
    await withDatabase("drop-incomplete", async (db) => {
      const candidates = await commandCandidates(db, [
        { name: "/foo", timestamp: T1 },
        { name: "/bar" },
        { timestamp: T1 },
        "not-a-record",
      ]);
      expect(candidates.map((c) => c.rawName)).toEqual(["/foo"]);
      expect(candidates[0]?.componentKind).toBe(
        AgentComponentInvocationKind.Command
      );
      expect(candidates[0]?.anchorKind).toBe(
        AgentComponentInvocationAnchorKind.UserTurn
      );
    });
  });

  it("returns nothing when metadata carries no slashCommands array", async () => {
    await withDatabase("no-array", async (db) => {
      const candidates = await db.prisma.read((reader) =>
        storedCommandCandidates({
          tx: reader,
          sessionId: "s",
          metadata: JSON.stringify({ slashCommands: "nope" }),
          gitBranch: null,
          repositoryFullName: null,
          now: NOW,
          skillOccurrences: [],
          priorResolvedCommandKeys: new Set(),
        })
      );
      expect(candidates).toEqual([]);
    });
  });
});

describe("storedCommandCandidates definition-snapshot witness", () => {
  it("marks a complete snapshot as a definition witness", async () => {
    await withDatabase("snap-full", async (db) => {
      const [candidate] = await commandCandidates(db, [
        { name: "/foo", timestamp: T1, definitionSnapshot: FULL_SNAPSHOT },
      ]);
      expect(candidate?.commandDefinitionWitness).toBe(true);
    });
  });

  it("rejects a snapshot that is not an object, lacks a field, or has empty content", async () => {
    await withDatabase("snap-bad", async (db) => {
      const shapes: unknown[] = [
        "a-string",
        { ...FULL_SNAPSHOT, kind: undefined },
        { ...FULL_SNAPSHOT, rawName: 1 },
        { ...FULL_SNAPSHOT, normalizedName: null },
        { ...FULL_SNAPSHOT, content: undefined },
        { ...FULL_SNAPSHOT, content: "" },
      ];
      for (const definitionSnapshot of shapes) {
        const [candidate] = await commandCandidates(db, [
          { name: "/foo", timestamp: T1, definitionSnapshot },
        ]);
        expect(candidate?.commandDefinitionWitness).toBe(false);
      }
    });
  });

  it("counts a prior resolved command key as a witness", async () => {
    await withDatabase("prior-key", async (db) => {
      const [unwitnessed] = await commandCandidates(db, [
        { name: "/foo", timestamp: T1 },
      ]);
      const key = unwitnessed?.componentKey ?? "";
      const [witnessed] = await commandCandidates(
        db,
        [{ name: "/foo", timestamp: T1 }],
        new Set([key])
      );
      expect(unwitnessed?.commandDefinitionWitness).toBe(false);
      expect(witnessed?.commandDefinitionWitness).toBe(true);
    });
  });
});

describe("priorResolvedCommandKeys", () => {
  it("keeps only command rows that carry a definition hash", () => {
    const keys = priorResolvedCommandKeys([
      {
        component_kind: AgentComponentInvocationKind.Command,
        component_key: "cmd-hashed",
        definition_hash: "h1",
      },
      {
        component_kind: AgentComponentInvocationKind.Command,
        component_key: "cmd-unhashed",
        definition_hash: null,
      },
      {
        component_kind: AgentComponentInvocationKind.Skill,
        component_key: "skill-hashed",
        definition_hash: "h2",
      },
    ]);
    expect([...keys]).toEqual(["cmd-hashed"]);
  });
});

describe("applyStoredSpawnClaimKeys ambiguity", () => {
  it("withholds the claim key when one agent has two distinct delegation ids", () => {
    const first = eventCandidate("toolu_a");
    const second = eventCandidate("toolu_b");
    const subagent = subagentCandidate("agent-1");
    applyStoredSpawnClaimKeys(
      [subagent],
      [first, second],
      DELEGATION_TOOL_NAMES
    );
    expect(subagent.providerToolUseId).toBeNull();
  });

  it("accepts a repeated identical delegation id for one agent", () => {
    const subagent = subagentCandidate("agent-1");
    applyStoredSpawnClaimKeys(
      [subagent],
      [eventCandidate("toolu_a"), eventCandidate("toolu_a")],
      DELEGATION_TOOL_NAMES
    );
    expect(subagent.providerToolUseId).toBe("toolu_a");
  });

  it("skips a subagent candidate with no agent id", () => {
    const subagent = subagentCandidate(null);
    applyStoredSpawnClaimKeys(
      [subagent],
      [eventCandidate("toolu_a")],
      DELEGATION_TOOL_NAMES
    );
    expect(subagent.providerToolUseId).toBeNull();
  });
});

function eventCandidate(providerToolUseId: string) {
  return storedBaseCandidate({
    sessionId: "s",
    externalInvocationId: `event-${providerToolUseId}`,
    externalSourceId: null,
    agentId: "agent-1",
    parentAgentId: null,
    componentKind: AgentComponentInvocationKind.Orchestration,
    componentKey: "task",
    rawName: "Task",
    normalizedName: "task",
    invokedAt: T1,
    sourceOrder: 1,
    anchorKind: AgentComponentInvocationAnchorKind.Event,
    anchorValue: `event-${providerToolUseId}`,
    providerToolUseId,
    gitBranch: null,
    repositoryFullName: null,
    now: NOW,
  });
}

function subagentCandidate(agentId: string | null) {
  return storedBaseCandidate({
    sessionId: "s",
    externalInvocationId: `agent-row-${agentId ?? "none"}`,
    externalSourceId: null,
    agentId,
    parentAgentId: null,
    componentKind: AgentComponentInvocationKind.Subagent,
    componentKey: "worker",
    rawName: "worker",
    normalizedName: "worker",
    invokedAt: T1,
    sourceOrder: 2,
    anchorKind: AgentComponentInvocationAnchorKind.Agent,
    anchorValue: agentId ?? "none",
    gitBranch: null,
    repositoryFullName: null,
    now: NOW,
  });
}

function commandCandidates(
  db: TestDb,
  slashCommands: unknown[],
  prior: ReadonlySet<string> = new Set()
) {
  return db.prisma.read((reader) =>
    storedCommandCandidates({
      tx: reader,
      sessionId: "s",
      metadata: JSON.stringify({ slashCommands }),
      gitBranch: null,
      repositoryFullName: null,
      now: NOW,
      skillOccurrences: [],
      priorResolvedCommandKeys: prior,
    })
  );
}

async function withDatabase(
  slug: string,
  run: (db: TestDb) => Promise<void>
): Promise<void> {
  const dir = await mkdtemp(path.join(os.tmpdir(), `iss-14203-${slug}-`));
  const db = await openSqliteAgentDatabase({
    dataDir: path.join(dir, "store"),
    detectBillingMode: () => "api",
  });
  try {
    await run(db);
  } finally {
    await db.close();
    await rm(dir, { recursive: true, force: true });
  }
}
