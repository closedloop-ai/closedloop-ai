import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zstdCompressSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import {
  DiagnosticReason,
  Harness,
  RecordKind,
  TokenKind,
  UsageSource,
} from "./model.ts";
import { readLines, readTranscript } from "./reader.ts";

describe("transcript readers", () => {
  it("streams Claude snapshots, advisor usage and tool results without trusting gitBranch", async () => {
    const records = await Array.fromAsync(
      readLines(
        asJson([
          {
            type: "user",
            sessionId: "session-a",
            cwd: "/example/main",
            message: { content: "go" },
          },
          {
            type: "assistant",
            gitBranch: "ignored",
            cwd: "/example/linked",
            message: {
              id: "request-a",
              model: "example-1",
              usage: {
                input_tokens: 10,
                output_tokens: 3,
                cache_creation_input_tokens: 9,
                cache_creation: {
                  ephemeral_5m_input_tokens: 2,
                  ephemeral_1h_input_tokens: 7,
                },
                iterations: [
                  {
                    model: "example-advisor",
                    input_tokens: 4,
                    output_tokens: 2,
                  },
                ],
              },
              content: [
                {
                  type: "tool_use",
                  name: "Read",
                  id: "call-a",
                  input: { file_path: "example.txt" },
                },
              ],
            },
          },
          {
            type: "user",
            message: {
              content: [
                {
                  type: "tool_result",
                  tool_use_id: "call-a",
                  content: "file text",
                },
              ],
            },
          },
          {
            type: "assistant",
            forkedFrom: {
              sessionId: "session-old",
              messageUuid: "message-old",
            },
            message: { id: "request-old", usage: { output_tokens: 100 } },
          },
        ])
      )
    );
    expect(records).toMatchObject([
      { kind: RecordKind.Thread, sessionId: "session-a" },
      { kind: RecordKind.Context, text: "go" },
      {
        kind: RecordKind.Usage,
        id: "request-a",
        cwd: "/example/linked",
        units: {
          [TokenKind.Input]: 10,
          [TokenKind.Output]: 3,
          [TokenKind.CacheWrite5m]: 2,
          [TokenKind.CacheWrite1h]: 7,
        },
      },
      {
        kind: RecordKind.Usage,
        id: "request-a:advisor:0",
        ownerId: "request-a",
        source: UsageSource.Advisor,
        model: "example-advisor",
      },
      { kind: RecordKind.Call, id: "call-a", requestId: "request-a" },
      { kind: RecordKind.Result, id: "call-a", text: "file text" },
    ]);
    expect(records[2]).not.toHaveProperty("gitBranch");
  });

  it("retains Codex child metadata, native usage, nested work and legacy counters", async () => {
    const records = await Array.fromAsync(
      readLines(
        asJson([
          {
            type: "session_meta",
            ordinal: 0,
            payload: {
              id: "child",
              parent_thread_id: "root",
              forked_from_id: "root",
              subagent_history_start_ordinal: 5,
            },
          },
          {
            type: "response_item",
            ordinal: 4,
            payload: { type: "message", role: "user", content: "inherited" },
          },
          {
            type: "turn_context",
            ordinal: 5,
            payload: { model: "example-model", cwd: "/example/child" },
          },
          {
            type: "event_msg",
            payload: {
              type: "item_completed",
              call_id: "outer",
              item: {
                type: "CommandExecution",
                id: "item",
                cwd: "/example/worktree",
                exit_code: 1,
                output: "failed",
              },
            },
          },
          {
            type: "token_usage_record",
            payload: {
              response_id: "native",
              usage: {
                input_tokens: 17,
                cached_input_tokens: 8,
                output_tokens: 2,
              },
            },
          },
          {
            type: "compacted",
            payload: { replacement_history: [{ id: "retained" }] },
          },
          {
            type: "session_meta",
            payload: { id: "child", cwd: "/example/resumed" },
          },
          {
            type: "event_msg",
            payload: {
              type: "token_count",
              info: {
                last_token_usage: { input_tokens: 12, output_tokens: 7 },
              },
            },
          },
        ])
      )
    );
    expect(records).toMatchObject([
      { kind: RecordKind.Thread, parentId: "root", historyStart: 5 },
      {
        kind: RecordKind.Call,
        id: "item",
        nestedIn: "outer",
        cwd: "/example/worktree",
      },
      { kind: RecordKind.Result, id: "item", failed: true },
      {
        kind: RecordKind.Usage,
        id: "native",
        model: "example-model",
        units: { input: 9, cache_read: 8, output: 2 },
      },
      {
        kind: RecordKind.Compact,
        retainedKnown: true,
        retainedIds: ["retained"],
      },
      { kind: RecordKind.Thread, resumed: true, cwd: "/example/resumed" },
      {
        kind: RecordKind.Usage,
        source: UsageSource.Counter,
        cwd: "/example/resumed",
      },
    ]);
  });

  it("keeps an owned Codex request below an ordinal hint without fork lineage", async () => {
    const records = await Array.fromAsync(
      readLines(
        asJson([
          {
            type: "session_meta",
            ordinal: 0,
            payload: {
              id: "child",
              parent_thread_id: "root",
              subagent_history_start_ordinal: 10,
            },
          },
          {
            type: "token_usage_record",
            ordinal: 5,
            payload: { response_id: "owned", usage: { output_tokens: 7 } },
          },
        ])
      )
    );
    expect(records).toMatchObject([
      { kind: RecordKind.Thread },
      { kind: RecordKind.Usage, id: "owned", units: { output: 7 } },
    ]);
  });

  it("excludes matching stamped-time UUIDs in an unstamped Claude sibling fork", async () => {
    const folder = await mkdtemp(join(tmpdir(), "attribution-fork-"));
    try {
      const parent = join(folder, "parent.jsonl");
      const fork = join(folder, "fork.jsonl");
      const copied = {
        type: "assistant",
        uuid: "copied-entry",
        timestamp: "2026-01-01T00:00:02Z",
        message: { id: "old-usage", usage: { output_tokens: 71 } },
      };
      const own = {
        type: "assistant",
        uuid: "fresh-entry",
        sessionId: "fork",
        timestamp: "2026-01-01T00:00:04Z",
        message: { id: "own-usage", usage: { output_tokens: 19 } },
      };
      await writeFile(
        parent,
        asJson([
          {
            type: "system",
            sessionId: "parent",
            timestamp: "2026-01-01T00:00:01Z",
          },
          { ...copied, sessionId: "parent" },
        ]).join("\n")
      );
      await writeFile(
        fork,
        asJson([
          {
            type: "system",
            sessionId: "fork",
            timestamp: "2026-01-01T00:00:03Z",
          },
          { ...copied, sessionId: "fork" },
          own,
        ]).join("\n")
      );
      const original = await Array.fromAsync(readTranscript(parent));
      const child = await Array.fromAsync(readTranscript(fork));
      expect(
        original
          .filter((row) => row.kind === RecordKind.Usage)
          .map(({ id }) => id)
      ).toEqual(["old-usage"]);
      expect(
        child.filter((row) => row.kind === RecordKind.Usage).map(({ id }) => id)
      ).toEqual(["own-usage"]);
      expect(child[0]).toMatchObject({
        kind: RecordKind.Thread,
        forkedFromId: "parent",
      });
    } finally {
      await rm(folder, { recursive: true });
    }
  });

  it("reads a Claude child's immediate parent and launch call from its adjacent sidecar", async () => {
    const dir = await mkdtemp(join(tmpdir(), "attribution-agent-sidecar-"));
    try {
      const folder = join(dir, "root-session", "subagents");
      await mkdir(folder, { recursive: true });
      const path = join(folder, "agent-def01234.jsonl");
      await writeFile(
        path,
        '{"type":"user","sessionId":"root-session","message":{"content":"phase"}}'
      );
      await writeFile(
        join(folder, "agent-def01234.meta.json"),
        '{"parentAgentId":"abc01234","toolUseId":"launch-use"}'
      );
      const records = await Array.fromAsync(readTranscript(path));
      expect(records[0]).toMatchObject({
        kind: RecordKind.Thread,
        id: "def01234",
        sessionId: "root-session",
        parentId: "abc01234",
        launchId: "launch-use",
      });
    } finally {
      await rm(dir, { recursive: true });
    }
  });

  it("allows a future header before the first recognizable Codex record", async () => {
    const rows = await Array.fromAsync(
      readLines(
        asJson([
          { type: "future_metadata" },
          {
            type: "token_usage_record",
            payload: {
              response: {
                id: "native",
                model: "example",
                usage: { input_tokens: 8 },
              },
            },
          },
        ])
      )
    );
    expect(rows).toMatchObject([
      { reason: DiagnosticReason.UnknownRecord },
      {
        kind: RecordKind.Usage,
        id: "native",
        model: "example",
        units: { input: 8 },
      },
    ]);
  });

  it("reports malformed, unknown and truncated records while retaining valid zero", async () => {
    const records = await Array.fromAsync(
      readLines(
        [
          '{"type":"future"}',
          '{"type":false}',
          '{"type":"assistant","message":{"usage":{"output_tokens":0}}}',
          '{"type":"assistant","message":{"usage":{"output_tokens":-1}}}',
          '{"type":"assistant"',
        ],
        { harness: Harness.Claude }
      )
    );
    expect(records).toMatchObject([
      { reason: DiagnosticReason.UnknownRecord, line: 1 },
      { reason: DiagnosticReason.MalformedRecord, line: 2 },
      { units: { output: 0 }, line: 3 },
      { reason: DiagnosticReason.InvalidUsage, line: 4 },
      { reason: DiagnosticReason.MalformedJson, line: 5 },
    ]);
  });

  it("yields records before pulling more lines", async () => {
    let exhausted = false;
    function* stream() {
      yield '{"type":"user","sessionId":"session-a","message":{"content":"hello"}}';
      exhausted = true;
    }
    const reader = readLines(stream());
    expect((await reader.next()).value).toMatchObject({
      kind: RecordKind.Thread,
    });
    expect(exhausted).toBe(false);
    expect((await reader.next()).value).toMatchObject({
      kind: RecordKind.Context,
    });
    expect((await reader.next()).done).toBe(true);
    expect(exhausted).toBe(true);
  });

  it("retains good Zstandard frames before an incomplete frame", async () => {
    const dir = await mkdtemp(join(tmpdir(), "attribution-zstd-tail-"));
    try {
      const path = join(dir, "rollout-incomplete.jsonl.zst");
      const complete = zstdCompressSync(
        `${asJson([
          { type: "session_meta", payload: { id: "complete-capture" } },
          {
            type: "token_usage_record",
            payload: { response_id: "first", usage: { output_tokens: 17 } },
          },
        ]).join("\n")}\n`
      );
      const partial = zstdCompressSync(
        `{"type":"unused","data":"${"data".repeat(200)}"}\n`
      );
      await writeFile(
        path,
        Buffer.concat([complete, partial.subarray(0, partial.length - 6)])
      );
      const records = await Array.fromAsync(readTranscript(path));
      expect(records).toMatchObject([
        { kind: RecordKind.Thread, id: "complete-capture" },
        { kind: RecordKind.Usage, id: "first", units: { output: 17 } },
        {
          kind: RecordKind.Diagnostic,
          reason: DiagnosticReason.TruncatedCompression,
          line: 3,
        },
      ]);
    } finally {
      await rm(dir, { recursive: true });
    }
  });

  it("reads Zstandard and plain rollouts to the same coordinates including multibyte text", async () => {
    const dir = await mkdtemp(join(tmpdir(), "attribution-reader-"));
    try {
      const path = join(dir, "rollout-synthetic.jsonl");
      const data = asJson([
        { type: "session_meta", payload: { id: "test-session" } },
        {
          type: "response_item",
          payload: {
            type: "message",
            role: "user",
            content: "é".repeat(70_000),
          },
        },
      ]).join("\n");
      await writeFile(path, data);
      await writeFile(`${path}.zst`, zstdCompressSync(data));
      const plain = await Array.fromAsync(readTranscript(path));
      expect(plain[1]).toMatchObject({
        kind: RecordKind.Context,
        line: 2,
        text: "é".repeat(70_000),
      });
      expect(await Array.fromAsync(readTranscript(`${path}.zst`))).toEqual(
        plain
      );
    } finally {
      await rm(dir, { recursive: true });
    }
  });
});

function asJson(rows: readonly unknown[]): string[] {
  return rows.map((row) => JSON.stringify(row));
}
