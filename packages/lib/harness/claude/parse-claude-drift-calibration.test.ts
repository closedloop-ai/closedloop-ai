import { describe, expect, it } from "vitest";
import { scanTranscriptLines } from "./parse-claude";
import { createSessionAccumulator } from "./parse-claude-accumulator";
import { reportUnknownRecords } from "./parse-claude-drift";

const TS = "2026-07-09T12:00:01.000Z";

const USER_LINE = JSON.stringify({
  type: "user",
  timestamp: "2026-07-09T12:00:00.000Z",
  cwd: "/workspace/project",
  message: { role: "user", content: "go" },
});

const COMMON: Record<string, unknown> = {
  timestamp: TS,
  cwd: "/workspace/project",
  version: "1.4.2",
  slug: "a-slug",
  gitBranch: "feat/x",
  entrypoint: "claude",
  permissionMode: "acceptEdits",
  teamName: "platform-engineering",
  sessionId: "sess-1",
  session_id: "sess-1",
  uuid: "u-1",
  parentUuid: null,
  userType: "external",
  isSidechain: false,
  isCompactSummary: false,
  isApiErrorMessage: false,
};

const RECORDS: [string, Record<string, unknown>][] = [
  [
    "user",
    {
      message: { role: "user", content: "hi" },
      imagePasteIds: [],
      interruptedMessageId: null,
      isMeta: false,
      origin: { kind: "human" },
      promptId: "p-1",
      promptSource: "cli",
      sourceToolAssistantUUID: null,
      sourceToolUseID: null,
      toolDenialKind: null,
      toolUseResult: null,
    },
  ],
  [
    "assistant",
    {
      message: {
        role: "assistant",
        model: "claude-opus-4",
        content: [{ type: "text", text: "ok" }],
      },
      requestId: "req-1",
      apiErrorStatus: null,
      error: null,
      isApiErrorMessage: false,
      agentId: "ad00546980b4b4701",
      attributionAgent: "general-purpose",
      attributionMcpServer: null,
      attributionMcpTool: null,
      attributionPlugin: null,
      attributionSkill: null,
    },
  ],
  ["attachment", { attachment: { type: "hook_success" } }],
  ["ai-title", { aiTitle: "A title" }],
  ["last-prompt", { lastPrompt: "do the thing", leafUuid: "leaf-1" }],
  ["mode", { mode: "default" }],
  ["permission-mode", {}],
  [
    "pr-link",
    { prNumber: 1, prRepository: "owner/repo", prUrl: "https://example/pr/1" },
  ],
  [
    "file-history-snapshot",
    { isSnapshotUpdate: false, messageId: "m-1", snapshot: {} },
  ],
  [
    "system",
    {
      subtype: "turn_duration",
      content: "text",
      level: "info",
      durationMs: 10,
      isMeta: false,
      toolUseID: "toolu_1",
      stopReason: null,
      hasOutput: false,
      messageCount: 1,
      preventedContinuation: false,
      hookAdditionalContext: null,
      hookCount: 0,
      hookErrors: [],
      hookInfos: [],
    },
  ],
  ["queue-operation", { operation: "enqueue", content: "queued" }],
];

async function reportFor(record: Record<string, unknown>): Promise<string[]> {
  const messages: string[] = [];
  const accumulator = createSessionAccumulator({ collectDiagnostics: true });
  await scanTranscriptLines([USER_LINE, JSON.stringify(record)], accumulator);
  reportUnknownRecords(accumulator, (message) => messages.push(message));
  return messages;
}

describe("the drift detector stays silent on the schema it knows", () => {
  for (const [type, payload] of RECORDS) {
    it(`reports nothing for a fully-populated \`${type}\` record`, async () => {
      const messages = await reportFor({ type, ...COMMON, ...payload });
      expect(messages).toEqual([]);
    });
  }
});

describe("the drift detector speaks up for every record type it decodes", () => {
  for (const [type, payload] of RECORDS) {
    it(`reports a novel attribute on a \`${type}\` record`, async () => {
      const messages = await reportFor({
        type,
        ...COMMON,
        ...payload,
        unexpectedNewField: 1,
      });
      expect(messages).toEqual([
        `Unknown attributes for record type "${type}": "unexpectedNewField"`,
      ]);
    });
  }
});
