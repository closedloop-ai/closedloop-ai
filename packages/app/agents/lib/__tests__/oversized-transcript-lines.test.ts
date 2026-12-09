import {
  buildOpencodeSessionRecord,
  OpencodeMaterializedRecordKind,
} from "@repo/lib/harness/opencode/opencode-materialized-record";
import { Harness } from "@repo/lib/harness/types";
import { REDACTED_JSONL_TRANSCRIPT_MAX_LINE_BYTES } from "@repo/lib/security/transcript-line-limits";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchAndParseTranscript,
  parseTranscriptText,
} from "../parse-transcript";

const limit = REDACTED_JSONL_TRANSCRIPT_MAX_LINE_BYTES;

describe("oversized transcript lines", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("retains the line one byte under the limit and skips the line one byte over", async () => {
    const kept = paddedLine("keep", limit - 1);
    const skipped = paddedLine("skip", limit + 1);
    const session = await parseTranscriptText({
      harness: "claude",
      sessionId: "session",
      text: [kept, skipped, record("after")].join("\n"),
    });

    expect(session?.messages.map((message) => message.text)).toEqual([
      "keep",
      "after",
    ]);
    expect(session?.skippedEntries).toEqual([{ lineNumber: 2 }]);
    expect(session?.sourceSections?.messages).toEqual([0, 1]);
  });

  it("streams the next-chunk newline and emits each skipped line, including an unterminated final line", async () => {
    const encoder = new TextEncoder();
    const oversized = paddedLine("skip", limit + 1);
    const pieces = [
      `${record("before")}\n${oversized.slice(0, limit - 2)}`,
      oversized.slice(limit - 2),
      `\n${oversized}\n${record("after")}\n${oversized}`,
    ];
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue({
        ok: true,
        headers: new Headers(),
        body: {
          getReader: () => ({
            releaseLock: () => undefined,
            read: () => {
              const part = pieces.shift();
              return Promise.resolve(
                part === undefined
                  ? { done: true }
                  : { done: false, value: encoder.encode(part) }
              );
            },
          }),
        },
      })
    );

    const session = await fetchAndParseTranscript({
      url: "https://example.test/transcript",
      harness: "claude",
      sessionId: "session",
      onProgress: () => undefined,
    });

    expect(session?.messages.map((message) => message.text)).toEqual([
      "before",
      "after",
    ]);
    expect(session?.sourceSections?.messages).toEqual([0, 2]);
    expect(session?.skippedEntries).toEqual([
      { lineNumber: 2 },
      { lineNumber: 3 },
      { lineNumber: 5 },
    ]);
  });

  it("keeps OpenCode messages when the preceding session header is oversized", async () => {
    const sessionId = "opencode-session";
    const timestamp = "2026-12-04T00:00:00.000Z";
    const header = JSON.stringify(
      buildOpencodeSessionRecord({
        sessionId,
        name: "a".repeat(limit),
        cwd: null,
        model: null,
        version: null,
        slug: null,
        startedAt: timestamp,
        endedAt: timestamp,
        userMessages: 1,
        assistantMessages: 0,
        thinkingBlockCount: 0,
        permissionMode: null,
        entrypoint: Harness.OpenCode,
        fileModifiedAt: null,
        tokensByModel: {},
        messageTimestamps: [timestamp],
        diffStats: null,
      })
    );
    const message = JSON.stringify({
      t: OpencodeMaterializedRecordKind.Message,
      role: "human",
      text: "after the skipped header",
      timestamp,
    });
    const session = await parseTranscriptText({
      harness: Harness.OpenCode,
      sessionId,
      text: `${header}\n${message}`,
    });

    expect(session?.messages.map(({ text }) => text)).toEqual([
      "after the skipped header",
    ]);
    expect(session?.sourceSections?.messages).toEqual([1]);
    expect(session?.skippedEntries).toEqual([{ lineNumber: 1 }]);
    await expect(
      parseTranscriptText({
        harness: Harness.OpenCode,
        sessionId,
        text: message,
      })
    ).resolves.toBeNull();
    const orphaned = await parseTranscriptText({
      harness: Harness.OpenCode,
      sessionId,
      text: `${message}\n${header}`,
    });
    expect(orphaned?.messages).toEqual([]);
    expect(orphaned?.skippedEntries).toEqual([{ lineNumber: 2 }]);
  });

  it("assigns each Claude subagent to the section where it first appears", async () => {
    const oversized = paddedLine("skip", limit + 1);
    const session = await parseTranscriptText({
      harness: Harness.Claude,
      sessionId: "session",
      text: [
        record("prompt"),
        sidechain("a1"),
        oversized,
        sidechain("a1"),
        sidechain("b2"),
        sidechain("c3"),
        oversized,
        sidechain("d4"),
      ].join("\n"),
    });
    expect(session?.sourceSections?.subagents).toEqual([0, 1, 1, 2]);
    expect(session?.skippedEntries).toEqual([
      { lineNumber: 3 },
      { lineNumber: 7 },
    ]);
  });
});

function record(text: string): string {
  return JSON.stringify({
    type: "user",
    timestamp: "2026-12-04T00:00:00.000Z",
    message: { role: "user", content: text },
  });
}

function paddedLine(text: string, byteLength: number): string {
  const line = record(text);
  return line + " ".repeat(byteLength - line.length);
}

function sidechain(agentId: string): string {
  return JSON.stringify({
    type: "assistant",
    timestamp: "2026-12-04T00:00:00.000Z",
    isSidechain: true,
    agentId,
    message: {
      role: "assistant",
      model: "claude-opus-4",
      usage: { input_tokens: 1, output_tokens: 1 },
      content: [{ type: "text", text: agentId }],
    },
  });
}
