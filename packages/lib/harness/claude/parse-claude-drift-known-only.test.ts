import { describe, expect, it } from "vitest";
import type { NormalizedSession } from "../types";
import { parseClaudeTranscript, scanTranscriptLines } from "./parse-claude";
import { createSessionAccumulator } from "./parse-claude-accumulator";
import { reportUnknownRecords } from "./parse-claude-drift";

const SESSION_ID = "sess-1";
const TS = "2026-07-09T12:00:01.000Z";
const UNSEEN_TYPE = "a-type-no-harness-emits";
const UNSEEN_ATTRIBUTE = "anAttributeNoHarnessEmits";

const BASELINE_USER_LINE = JSON.stringify({
  type: "user",
  timestamp: "2026-07-09T12:00:00.000Z",
  cwd: "/workspace/project",
  message: { role: "user", content: "go" },
});
const BASELINE_ASSISTANT_LINE = JSON.stringify({
  type: "assistant",
  timestamp: "2026-07-09T12:00:02.000Z",
  cwd: "/workspace/project",
  message: {
    id: "msg_1",
    role: "assistant",
    model: "claude-opus-4",
    content: [{ type: "text", text: "ok" }],
    usage: { input_tokens: 10, output_tokens: 5 },
  },
});
const BASELINE_LINES = [BASELINE_USER_LINE, BASELINE_ASSISTANT_LINE];

const KNOWN_ONLY_RECORDS: [string, Record<string, unknown>][] = [
  ["relocated", { sessionId: SESSION_ID, relocatedCwd: "/workspace/moved" }],
  ["agent-setting", { sessionId: SESSION_ID, agentSetting: "default" }],
  ["agent-name", { sessionId: SESSION_ID, agentName: "general-purpose" }],
  ["custom-title", { sessionId: SESSION_ID, customTitle: "A title" }],
  [
    "file-history-delta",
    {
      timestamp: TS,
      messageId: "m-1",
      snapshotMessageId: "m-0",
      trackingPath: "/workspace/project/a.ts",
      backup: { path: "/backups/a.ts" },
    },
  ],
  ["atis-latch", { sessionId: SESSION_ID, atis: true }],
  [
    "bridge-session",
    {
      sessionId: SESSION_ID,
      bridgeSessionId: "bridge-1",
      lastSequenceNum: 3,
      ownerAccountUuid: "00000000-0000-4000-8000-000000000001",
      ownerOrganizationUuid: "00000000-0000-4000-8000-000000000002",
    },
  ],
  [
    "frame-link",
    {
      sessionId: SESSION_ID,
      timestamp: TS,
      artifactCount: 2,
      frameUrl: "https://example.test/frame",
      path: "/workspace/project",
      title: "Frame",
    },
  ],
  ["artifact-comment-monitor", { sessionId: SESSION_ID, artifacts: [], v: 1 }],
  [
    "artifact-autoreact-ledger",
    {
      sessionId: SESSION_ID,
      v: 1,
      accountUuid: "00000000-0000-4000-8000-000000000003",
      artifacts: {
        "00000000-0000-4000-8000-000000000004": {
          savedAt: 1_789_579_124_513,
          stampHighWater: null,
          everBaselined: true,
          everHadThreads: false,
          turnTimestamps: [],
          threads: [],
        },
      },
    },
  ],
];

const CARRIER_PAYLOADS: Record<string, Record<string, unknown>> = {
  user: { message: { role: "user", content: "hi" } },
  assistant: {
    message: { role: "assistant", model: "claude-opus-4", content: [] },
  },
  system: { subtype: "info", content: "text", level: "info" },
  "last-prompt": { lastPrompt: "do the thing", leafUuid: "leaf-1" },
  attachment: { attachment: { type: "hook_success" } },
  "queue-operation": { operation: "remove", content: "queued" },
};

const FOIL_TYPE = "mode";
const FOIL_PAYLOAD: Record<string, unknown> = { mode: "default" };

const KNOWN_ONLY_ATTRIBUTES: {
  type: string;
  attribute: string;
  value: unknown;
}[] = [
  { type: "user", attribute: "mcpMeta", value: { structuredContent: {} } },
  { type: "user", attribute: "classifierMetaLines", value: '{"meta":{}}\n' },
  { type: "user", attribute: "isVisibleInTranscriptOnly", value: true },
  { type: "user", attribute: "turnCompanion", value: true },
  { type: "user", attribute: "queuePriority", value: "later" },
  {
    type: "user",
    attribute: "queueOrigin",
    value: { kind: "task-notification", source: "artifact-watch-lifecycle" },
  },
  { type: "user", attribute: "userFeedback", value: "the user replied" },
  {
    type: "system",
    attribute: "logicalParentUuid",
    value: "f1bfb369-b56a-4d75-b276-baadf216294a",
  },
  { type: "system", attribute: "cronKind", value: "loop" },
  { type: "assistant", attribute: "isAbortedMidStream", value: true },
  { type: "last-prompt", attribute: "explicit", value: true },
  { type: "user", attribute: "queueSkipAttachments", value: true },
  { type: "assistant", attribute: "apiBlockIndex", value: 2 },
  { type: "assistant", attribute: "perTurnEffort", value: null },
  {
    type: "assistant",
    attribute: "wireToolInputs",
    value: {
      toolu_1: { command: "cd /workspace/project && ls", description: "list" },
    },
  },
  {
    type: "assistant",
    attribute: "wireIngestContext",
    value: { toolu_1: { cwd: "/workspace/project" } },
  },
  { type: "attachment", attribute: "rendered", value: [{ content: "text" }] },
  {
    type: "attachment",
    attribute: "renderedInHumanTurn",
    value: [{ content: "text" }],
  },
  {
    type: "queue-operation",
    attribute: "reason",
    value: "absorbed_mid_turn",
  },
];

async function reportFor(lines: string[]): Promise<string[]> {
  const messages: string[] = [];
  const accumulator = createSessionAccumulator({ collectDiagnostics: true });
  await scanTranscriptLines(lines, accumulator);
  reportUnknownRecords(accumulator, (message) => messages.push(message));
  return messages;
}

describe("a known-only record type is decoded-as-ignored, not reported as drift", () => {
  for (const [type, payload] of KNOWN_ONLY_RECORDS) {
    it(`reports nothing for a \`${type}\` record`, async () => {
      const messages = await reportFor([
        ...BASELINE_LINES,
        JSON.stringify({ type, ...payload }),
      ]);
      expect(messages).toEqual([]);
    });
  }

  it("still reports a record type nothing has ever seen", async () => {
    const messages = await reportFor([
      ...BASELINE_LINES,
      JSON.stringify({ type: UNSEEN_TYPE, timestamp: TS }),
    ]);
    expect(messages).toEqual([`Unknown record types: "${UNSEEN_TYPE}" (1)`]);
  });
});

describe("a known-only attribute is silent on the type measured to carry it", () => {
  for (const { type, attribute, value } of KNOWN_ONLY_ATTRIBUTES) {
    it(`reports nothing for \`${attribute}\` on a \`${type}\` record`, async () => {
      const messages = await reportFor([
        ...BASELINE_LINES,
        JSON.stringify({
          type,
          timestamp: TS,
          ...CARRIER_PAYLOADS[type],
          [attribute]: value,
        }),
      ]);
      expect(messages).toEqual([]);
    });

    it(`still reports an unseen attribute beside \`${attribute}\` on a \`${type}\` record`, async () => {
      const messages = await reportFor([
        ...BASELINE_LINES,
        JSON.stringify({
          type,
          timestamp: TS,
          ...CARRIER_PAYLOADS[type],
          [attribute]: value,
          [UNSEEN_ATTRIBUTE]: 1,
        }),
      ]);
      expect(messages).toEqual([
        `Unknown attributes for record type "${type}": "${UNSEEN_ATTRIBUTE}"`,
      ]);
    });

    it(`still reports \`${attribute}\` on a \`${FOIL_TYPE}\` record, which does not carry it`, async () => {
      const messages = await reportFor([
        ...BASELINE_LINES,
        JSON.stringify({
          type: FOIL_TYPE,
          timestamp: TS,
          ...FOIL_PAYLOAD,
          [attribute]: value,
        }),
      ]);
      expect(messages).toEqual([
        `Unknown attributes for record type "${FOIL_TYPE}": "${attribute}"`,
      ]);
    });
  }
});

describe("a known-only record contributes nothing to the parsed session", () => {
  it("parses to the same session with every known-only record interleaved", async () => {
    const withKnownOnly = [
      BASELINE_USER_LINE,
      ...KNOWN_ONLY_RECORDS.map(([type, payload]) =>
        JSON.stringify({ type, ...payload })
      ),
      BASELINE_ASSISTANT_LINE,
    ];
    const baseline = await parseClaudeTranscript(BASELINE_LINES, {
      sessionId: SESSION_ID,
    });
    const augmented = await parseClaudeTranscript(withKnownOnly, {
      sessionId: SESSION_ID,
    });
    if (baseline === null || augmented === null) {
      throw new Error("both fixtures must parse to a session");
    }

    const { parseQuality: baselineQuality, ...baselineSession } = baseline;
    const { parseQuality: augmentedQuality, ...augmentedSession } = augmented;
    expect(augmentedSession).toEqual(baselineSession);
    expect(augmentedQuality).toEqual({
      ...baselineQuality,
      totalLines:
        (baselineQuality?.totalLines ?? 0) + KNOWN_ONLY_RECORDS.length,
    });
  });
});

describe("an unrecognised field degrades to a report, never to lost data", () => {
  it("names an attribute nothing has seen and keeps every field of its record", async () => {
    const messages: string[] = [];
    const baseline = await parseWithLogger(BASELINE_LINES, []);
    const augmented = await parseWithLogger(
      [
        BASELINE_USER_LINE,
        JSON.stringify({
          ...(JSON.parse(BASELINE_ASSISTANT_LINE) as Record<string, unknown>),
          [UNSEEN_ATTRIBUTE]: { nested: ["whatever the harness adds next"] },
        }),
      ],
      messages
    );
    expect(messages).toEqual([
      `Unknown attributes for record type "assistant": "${UNSEEN_ATTRIBUTE}"`,
    ]);
    expect(augmented).toEqual(baseline);
  });

  it("names a record type nothing has seen and keeps the surrounding session", async () => {
    const messages: string[] = [];
    const baseline = await parseWithLogger(BASELINE_LINES, []);
    const augmented = await parseWithLogger(
      [
        BASELINE_USER_LINE,
        JSON.stringify({ type: UNSEEN_TYPE, timestamp: TS, payload: { a: 1 } }),
        BASELINE_ASSISTANT_LINE,
      ],
      messages
    );
    expect(messages).toEqual([`Unknown record types: "${UNSEEN_TYPE}" (1)`]);
    const { parseQuality: baselineQuality, ...baselineSession } = baseline;
    const { parseQuality: augmentedQuality, ...augmentedSession } = augmented;
    expect(augmentedSession).toEqual(baselineSession);
    expect(augmentedQuality).toEqual({
      ...baselineQuality,
      totalLines: (baselineQuality?.totalLines ?? 0) + 1,
    });
  });
});

async function parseWithLogger(
  lines: string[],
  messages: string[]
): Promise<NormalizedSession> {
  const session = await parseClaudeTranscript(lines, {
    sessionId: SESSION_ID,
    logger: (message) => messages.push(message),
  });
  if (session === null) {
    throw new Error("fixture must parse to a session");
  }
  return session;
}
