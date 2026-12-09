import assert from "node:assert/strict";
import {
  ArtifactRefMethod,
  ArtifactRefRelation,
  ArtifactRefTargetKind,
  SessionPrRelationType,
  type SyncedArtifactRef,
  type SyncedSessionPrRef,
} from "@repo/api/src/types/session-artifact-link";
import { AGENT_TURN_TIMESTAMPS_METADATA_KEY } from "@repo/lib/agent-sessions/agent-turn-timestamps.js";
import {
  HUMAN_TURN_TIMESTAMPS_METADATA_KEY,
  MAX_METADATA_HUMAN_TURN_TIMESTAMPS,
} from "@repo/lib/agent-sessions/human-turn-timestamps.js";
import {
  compactMetadataForPreview,
  MetadataContentPolicy,
} from "@repo/lib/agent-sessions/metadata-preview.js";
import { METADATA_MESSAGES_TRUNCATED_KEY } from "@repo/lib/session-trace/transcript.js";
import { projectAgentSessionTimelineEvents } from "@repo/lib/sessions/agent-session-detail-projection.js";
import { test } from "vitest";
import type {
  AgentSessionSyncBatch,
  SyncedAgentSession,
} from "../src/main/agent-sync/agent-session-sync-contract.js";
import { sanitizeSessionForSync } from "../src/main/agent-sync/agent-session-sync-payload.js";
import { AgentSessionSyncService } from "../src/main/agent-sync/agent-session-sync-service.js";
import type { AgentSessionSyncSource } from "../src/main/agent-sync/agent-session-sync-source.js";

const SLIM_EVENT_KEYS = JSON.stringify(
  [
    "externalEventId",
    "agentExternalId",
    "eventType",
    "toolName",
    "createdAt",
  ].sort()
);

function isSlimSyncedEvent(event: Record<string, unknown>): boolean {
  return (
    Object.hasOwn(event, "summary") === false &&
    Object.hasOwn(event, "data") === false &&
    JSON.stringify(Object.keys(event).sort()) === SLIM_EVENT_KEYS
  );
}

test("agent-session sync sends all source sessions with turn-text-free events", async () => {
  const sourceSession = makeSyncedSession();
  const source: AgentSessionSyncSource = {
    listAllSessionCursorRows: () => [
      {
        id: sourceSession.externalSessionId,
        updated_at: sourceSession.updatedAt,
      },
    ],
    listUpdatedSessionCursorRows: () => [],
    loadSyncedSessions: () => [sourceSession],
  };
  const sent: AgentSessionSyncBatch[] = [];
  const service = new AgentSessionSyncService({
    isHttpReady: () => true,
    getSource: () => source,
    sendBatch: async (batch) => {
      sent.push(batch);
      return { accepted: true };
    },
  });

  service.start();
  await flushAgentSessionSync();
  service.stop();

  assert.equal(sent.length, 1);
  const syncedSession = sent[0].sessions[0];
  assert.equal(syncedSession.externalSessionId, "outside-sandbox");
  assert.equal(syncedSession.cwd, "/outside/sandbox/project");
  assert.equal(syncedSession.events.length, 2);
  assert.equal(
    syncedSession.events.every((event) =>
      isSlimSyncedEvent(event as unknown as Record<string, unknown>)
    ),
    true
  );
});

test("sanitizeSessionForSync preserves prRefs and artifactRefs through the spread (ISS-8986 AC 43)", () => {
  const prRefs: SyncedSessionPrRef[] = [
    {
      repositoryFullName: "closedloop-ai/closedloop-ai",
      prNumber: 7,
      prUrl: "https://github.com/closedloop-ai/closedloop-ai/pull/7",
      relationType: SessionPrRelationType.Referenced,
    },
  ];
  const artifactRefs: SyncedArtifactRef[] = [
    {
      kind: ArtifactRefTargetKind.Branch,
      repositoryFullName: "closedloop-ai/closedloop-ai",
      branchName: "feat/iss-8986",
      method: ArtifactRefMethod.McpToolCall,
      relation: ArtifactRefRelation.Created,
    },
  ];
  const session: SyncedAgentSession = {
    ...makeSyncedSession(),
    prRefs,
    artifactRefs,
  };

  const sanitized = sanitizeSessionForSync(
    session,
    MetadataContentPolicy.Retain
  );

  assert.deepEqual(sanitized.prRefs, prRefs);
  assert.deepEqual(sanitized.artifactRefs, artifactRefs);
});

test("sanitizeSessionForSync drops turn text but the desktop-local projection keeps detail", () => {
  const local = makeSyncedSession();
  const sanitized = sanitizeSessionForSync(local, MetadataContentPolicy.Retain);

  assert.equal(
    sanitized.events.every((event) =>
      isSlimSyncedEvent(event as unknown as Record<string, unknown>)
    ),
    true
  );

  const localTimeline = projectAgentSessionTimelineEvents(local.events);
  assert.ok(localTimeline.length > 0);
  assert.equal(
    localTimeline.every((event) => event.detail),
    true
  );
  assert.equal(
    projectAgentSessionTimelineEvents(sanitized.events).every(
      (event) => event.detail === undefined
    ),
    true
  );
});

test("sanitizeSessionForSync redacts secrets in the metadata.messages mirror", () => {
  const A32 = "A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6";
  const session: SyncedAgentSession = {
    ...makeSyncedSession(),
    metadata: {
      messages: [
        {
          role: "user",
          text: `here is my key sk_live_${A32} and token ghp_${A32}0000`,
        },
      ],
    },
  };

  const sanitized = sanitizeSessionForSync(
    session,
    MetadataContentPolicy.Retain
  );
  const mirror = JSON.stringify(sanitized.metadata);

  assert.equal(mirror.includes(A32), false);
  assert.equal(mirror.includes("sk_live_"), false);
  assert.equal(mirror.includes("[REDACTED:sk_live]"), true);
  assert.equal(mirror.includes("[REDACTED:ghp]"), true);
});

test("sanitizeSessionForSync metadata equals the shared FEA-3693 preview contract on every key except the ISS-7896 derived one (floor + truncation markers)", () => {
  const messages = [
    { role: "user", timestamp: "t0", text: "z".repeat(4096) },
    { role: "assistant", timestamp: "t1" },
    ...Array.from({ length: 100 }, () => ({
      role: "user",
      timestamp: "t2",
      text: "q".repeat(2500),
    })),
  ];
  const session: SyncedAgentSession = {
    ...makeSyncedSession(),
    metadata: { gitBranch: "main", messages } as SyncedAgentSession["metadata"],
  };

  const sanitized = sanitizeSessionForSync(
    session,
    MetadataContentPolicy.Retain
  );
  const {
    [HUMAN_TURN_TIMESTAMPS_METADATA_KEY]: derived,
    [AGENT_TURN_TIMESTAMPS_METADATA_KEY]: derivedAgent,
    ...sharedKeys
  } = sanitized.metadata as Record<string, unknown>;
  assert.deepEqual(
    sharedKeys,
    compactMetadataForPreview(session.metadata, MetadataContentPolicy.Retain)
  );
  assert.deepEqual(derived, []);
  assert.equal(derivedAgent, undefined);

  const out = (sanitized.metadata as { messages: Record<string, unknown>[] })
    .messages;
  const last = out.at(-1) as Record<string, unknown>;
  assert.equal(typeof last.text, "string");
  assert.equal((last.text as string).length, 160);
  assert.equal(last.textTruncation, "previewed");
});

function makeSyncedSession(): SyncedAgentSession {
  return {
    externalSessionId: "outside-sandbox",
    status: "completed",
    harness: "codex",
    cwd: "/outside/sandbox/project",
    startedAt: "2026-06-08T12:00:00.000Z",
    updatedAt: "2026-06-08T12:05:00.000Z",
    agents: [],
    events: [
      {
        externalEventId: "event-1",
        eventType: "PostToolUse",
        toolName: "exec_command",
        summary: "raw tool error text",
        createdAt: "2026-06-08T12:01:00.000Z",
        data: {
          arguments: ["-C", "packages/api", "test"],
          command: "pnpm",
          prompt: "run private command",
          content: "file contents",
          new_string: "replacement text",
          old_string: "original text",
          stdout: "command output",
          stderr: "command errors",
          text: "assistant text",
          output: "tool output",
          patch: "diff content",
          reasoning: "hidden reasoning",
          exitCode: 0,
          nested: {
            arguments: ["status", "--short"],
            command: "git",
            prompt: "nested prompt",
            content: "nested content",
            new_string: "nested replacement",
            old_string: "nested original",
            stdout: "nested stdout",
            stderr: "nested stderr",
            text: "nested text",
            output: "nested output",
            patch: "nested diff",
            reasoning: "nested reasoning",
            safe: "preserved",
          },
        },
      },
      {
        externalEventId: "event-2",
        eventType: "PostToolUse",
        toolName: "exec_command",
        summary: "raw command output",
        createdAt: "2026-06-08T12:02:00.000Z",
        data: {
          tool_input: {
            arguments: ["diff", "--stat"],
            executable: "git",
            prompt: "private tool input",
          },
          tool_response: {
            exitCode: 0,
            stdout: "diff output",
          },
        },
      },
    ],
    tokenUsageByModel: [],
  };
}

async function flushAgentSessionSync(): Promise<void> {
  await Promise.resolve();
  await new Promise<void>((resolve) => {
    setImmediate(resolve);
  });
}

function sessionWithHumanTurns(
  humanCount: number,
  extra: Record<string, unknown> = {}
): SyncedAgentSession {
  const messages = [
    ...Array.from({ length: humanCount }, (_, i) => ({
      role: "human",
      timestamp: `2026-06-15T${String(i % 24).padStart(2, "0")}:00:00.000Z`,
    })),
    ...Array.from({ length: 150 }, () => ({
      role: "assistant",
      timestamp: "2026-06-15T23:00:00.000Z",
    })),
  ];
  return {
    ...makeSyncedSession(),
    metadata: {
      gitBranch: "main",
      messages,
      ...extra,
    } as SyncedAgentSession["metadata"],
  };
}

function cappedSessionWithHumanTurns(humanCount: number): SyncedAgentSession {
  return sessionWithHumanTurns(humanCount);
}

function uncappedSessionWithHumanTurns(humanCount: number): SyncedAgentSession {
  return {
    ...makeSyncedSession(),
    metadata: {
      gitBranch: "main",
      messages: Array.from({ length: humanCount }, (_, i) => ({
        role: "human",
        timestamp: `2026-06-15T${String(i % 24).padStart(2, "0")}:00:00.000Z`,
      })),
    } as SyncedAgentSession["metadata"],
  };
}

function withExistingKey(
  session: SyncedAgentSession,
  existing: unknown
): SyncedAgentSession {
  return {
    ...session,
    metadata: {
      ...(session.metadata as Record<string, unknown>),
      [HUMAN_TURN_TIMESTAMPS_METADATA_KEY]: existing,
    } as SyncedAgentSession["metadata"],
  };
}

function derivedTimestamps(session: SyncedAgentSession): unknown {
  const sanitized = sanitizeSessionForSync(
    session,
    MetadataContentPolicy.Retain
  );
  return (sanitized.metadata as Record<string, unknown>)[
    HUMAN_TURN_TIMESTAMPS_METADATA_KEY
  ];
}

test("ISS-7896: derived human timestamps survive past the 100-message compaction cap", () => {
  const humanCount = 250;
  const session = sessionWithHumanTurns(humanCount);

  const sanitized = sanitizeSessionForSync(
    session,
    MetadataContentPolicy.Retain
  );
  const derived = (sanitized.metadata as Record<string, unknown>)[
    HUMAN_TURN_TIMESTAMPS_METADATA_KEY
  ] as string[];

  const compactedMessages = (
    sanitized.metadata as { messages: Record<string, unknown>[] }
  ).messages;
  assert.equal(compactedMessages.length, 100);
  assert.equal(derived.length, humanCount);
  assert.equal(derived[0], "2026-06-15T00:00:00.000Z");
  assert.equal(derived.at(-1), "2026-06-15T09:00:00.000Z");
});

test("ISS-7896: a headless session derives no human turns", () => {
  const derived = derivedTimestamps(
    sessionWithHumanTurns(5, { entrypoint: "sdk-python" })
  );
  assert.deepEqual(derived, []);
});

test("ISS-7896: re-sanitizing DROPS the key rather than trusting the prior array", () => {
  const once = sanitizeSessionForSync(
    sessionWithHumanTurns(250),
    MetadataContentPolicy.Retain
  );
  const twice = sanitizeSessionForSync(once, MetadataContentPolicy.Retain);

  assert.equal(
    (twice.metadata as Record<string, unknown>)[
      HUMAN_TURN_TIMESTAMPS_METADATA_KEY
    ],
    undefined
  );
});

test("ISS-7896: a foreign array sharing the real HEAD but not the tail is refused", () => {
  const session = cappedSessionWithHumanTurns(5);
  const real = derivedTimestamps(session) as string[] | undefined as string[];
  assert.equal(real.length, 5);

  const derived = derivedTimestamps(
    withExistingKey(session, [
      ...real,
      ...Array.from(
        { length: 45 },
        (_, i) => `2027-03-0${(i % 9) + 1}T08:00:00.000Z`
      ),
    ])
  );

  assert.equal(derived, undefined);
});

test("ISS-7896: any unattributable array over a capped messages drops the key", () => {
  const session = cappedSessionWithHumanTurns(5);
  for (const existing of [
    Array.from(
      { length: 50 },
      (_, i) => `2026-01-0${(i % 9) + 1}T12:00:00.000Z`
    ),
    Array.from({ length: 50 }, () => "not-a-timestamp"),
    [],
  ]) {
    assert.equal(
      derivedTimestamps(withExistingKey(session, existing)),
      undefined,
      `existing=${JSON.stringify(existing).slice(0, 40)}`
    );
  }
});

test("ISS-7896: an UNCAPPED derivation replaces any existing array outright", () => {
  const session = uncappedSessionWithHumanTurns(5);
  const foreign = Array.from(
    { length: 50 },
    (_, i) => `2026-01-0${(i % 9) + 1}T12:00:00.000Z`
  );
  const derived = derivedTimestamps(
    withExistingKey(session, foreign)
  ) as string[];

  assert.equal(derived.length, 5);
  assert.equal(
    derived.some((t) => foreign.includes(t)),
    false
  );
});

test("ISS-7896: a first pass over a long session still carries every human turn", () => {
  const derived = derivedTimestamps(sessionWithHumanTurns(250)) as string[];
  assert.equal(derived.length, 250);
});

test("ISS-7896: a session past the entry cap omits the key entirely rather than truncating", () => {
  const derived = derivedTimestamps(
    sessionWithHumanTurns(MAX_METADATA_HUMAN_TURN_TIMESTAMPS + 1)
  );
  assert.equal(derived, undefined);
});

test("ISS-7896: an uncarriable unit ALSO strips a pre-existing key", () => {
  const stale = Array.from(
    { length: 5 },
    (_, i) => `2026-01-0${i + 1}T12:00:00.000Z`
  );
  const derived = derivedTimestamps({
    ...makeSyncedSession(),
    metadata: {
      gitBranch: "main",
      messages: [
        { role: "human", timestamp: "2026-06-15T10:00:00.000Z" },
        { role: "human", timestamp: "20260615" },
      ],
      [HUMAN_TURN_TIMESTAMPS_METADATA_KEY]: stale,
    } as SyncedAgentSession["metadata"],
  });
  assert.equal(derived, undefined);
});

test("ISS-7896: a numeric unit ALSO strips a pre-existing key", () => {
  const derived = derivedTimestamps({
    ...makeSyncedSession(),
    metadata: {
      gitBranch: "main",
      messages: [{ role: "human", timestamp: 1_781_000_000_000 }],
      [HUMAN_TURN_TIMESTAMPS_METADATA_KEY]: [
        "2026-01-01T12:00:00.000Z",
        "2026-01-02T12:00:00.000Z",
      ],
    } as SyncedAgentSession["metadata"],
  });
  assert.equal(derived, undefined);
});

test("ISS-7896: an over-cap derivation ALSO strips a pre-existing key", () => {
  const session = sessionWithHumanTurns(MAX_METADATA_HUMAN_TURN_TIMESTAMPS + 1);
  const derived = derivedTimestamps(
    withExistingKey(session, ["2026-01-01T12:00:00.000Z"])
  );
  assert.equal(derived, undefined);
});

test("ISS-7896: a timestamp the key cannot carry suppresses it for the whole session", () => {
  const session = makeSyncedSession();
  const derived = derivedTimestamps({
    ...session,
    metadata: {
      gitBranch: "main",
      messages: [
        { role: "human", timestamp: "2026-06-15T10:00:00.000Z" },
        { role: "human", timestamp: "20260615" },
      ],
    } as SyncedAgentSession["metadata"],
  });
  assert.equal(derived, undefined);
});

test("sanitizeSessionForSync marks a transcript cut at the message cap", () => {
  const cut = sanitizeSessionForSync(
    sessionWithHumanTurns(10),
    MetadataContentPolicy.Retain
  ).metadata as Record<string, unknown>;
  const whole = sanitizeSessionForSync(
    {
      ...makeSyncedSession(),
      metadata: {
        messages: [{ role: "human", timestamp: "2026-06-15T10:00:00.000Z" }],
      } as SyncedAgentSession["metadata"],
    },
    MetadataContentPolicy.Retain
  ).metadata as Record<string, unknown>;

  assert.equal((cut.messages as unknown[]).length, 100);
  assert.equal(cut[METADATA_MESSAGES_TRUNCATED_KEY], true);
  assert.equal(Object.hasOwn(whole, METADATA_MESSAGES_TRUNCATED_KEY), false);
});
