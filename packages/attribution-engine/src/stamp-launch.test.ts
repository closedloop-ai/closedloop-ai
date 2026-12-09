import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { command } from "./cli-commands.ts";
import { Remainder } from "./recipient.ts";
import { decode } from "./transcript-fields.ts";

describe("inherited Claude launch stamps", () => {
  it("keeps the paying capture identical with missing, matched, or competing external roots", async () => {
    const root = await mkdtemp(join(tmpdir(), "attribution-paying-isolation-"));
    try {
      const payer = join(root, "payer");
      const peers = join(root, "peers");
      const starts = join(root, "starts");
      await Promise.all([mkdir(payer), mkdir(peers), mkdir(starts)]);
      await Promise.all([
        writeFile(
          join(payer, "child.jsonl"),
          childCapture("child", "Use OrchidClock.")
        ),
        writeFile(
          join(starts, "child.json"),
          childHook("child", 20, "overlap")
        ),
      ]);
      const independent = await childRows([payer], starts);
      await Promise.all([
        writeFile(join(peers, "parent.jsonl"), parentCapture("overlap")),
        writeFile(join(starts, "parent.json"), hook("parent", 10, 0, [], {})),
      ]);
      expect(await childRows([payer, peers], starts)).toEqual(independent);
      await Promise.all([
        writeFile(
          join(peers, "sibling.jsonl"),
          childCapture("sibling", "Use CloudCedar.")
        ),
        writeFile(
          join(starts, "sibling.json"),
          childHook("sibling", 30, "overlap")
        ),
      ]);
      expect(await childRows([payer, peers], starts)).toEqual(independent);
      expect(independent).toMatchObject({
        status: 0,
        errors: [],
        rows: [
          { predicted_destination: [Remainder.Unknown], units: { output: 20 } },
        ],
      });
    } finally {
      await rm(root, { recursive: true });
    }
  });

  it.each([
    { mode: "overlap", predicted: [Remainder.Unknown], amounts: [20] },
    { mode: "terminal", predicted: [Remainder.Unknown], amounts: [20] },
    { mode: "parent mismatch", predicted: [Remainder.Unknown], amounts: [20] },
    { mode: "already returned", predicted: [Remainder.Unknown], amounts: [20] },
    { mode: "no result", predicted: [Remainder.Unknown], amounts: [20] },
  ])(
    "routes the paying child with $mode",
    async ({ mode, predicted, amounts }) => {
      const root = await mkdtemp(join(tmpdir(), "attribution-stamp-"));
      try {
        const starts = join(root, "starts");
        await mkdir(starts);
        await Promise.all([
          writeFile(join(root, "parent.jsonl"), parentCapture(mode)),
          writeFile(
            join(root, "child.jsonl"),
            childCapture("child", "Use OrchidClock.")
          ),
          writeFile(
            join(root, "sibling.jsonl"),
            childCapture("sibling", "Use CloudCedar.")
          ),
          writeFile(join(starts, "parent.json"), hook("parent", 10, 0, [], {})),
          writeFile(join(starts, "child.json"), childHook("child", 20, mode)),
          writeFile(
            join(starts, "sibling.json"),
            childHook("sibling", 30, "overlap")
          ),
        ]);
        const output: string[] = [];
        const errors: string[] = [];
        const status = await command(
          ["explain", "child", root, "--starts", starts, "--json"],
          {
            write: (line) => output.push(line),
            error: (line) => errors.push(line),
          }
        );
        expect(status).toBe(0);
        expect(errors).toEqual([]);
        expect(output.map(decode)).toMatchObject([
          {
            session_id: "child",
            predicted_destination: predicted,
            allocations: amounts.map((amount) => ({
              units: { output: amount },
            })),
          },
        ]);
      } finally {
        await rm(root, { recursive: true });
      }
    }
  );
});

async function childRows(roots: string[], starts: string) {
  const output: string[] = [];
  const errors: string[] = [];
  const status = await command(
    ["explain", "child", ...roots, "--starts", starts, "--json"],
    { write: (line) => output.push(line), error: (line) => errors.push(line) }
  );
  return { status, errors, rows: output.map(decode) };
}

function parentCapture(mode: string): string {
  const rows = [
    human("parent", "ask", undefined, 1, "Prepare signs."),
    access("parent", "launches", "ask", 2, [
      {
        type: "tool_use",
        name: "Bash",
        id: "first",
        input: { command: "claude -p 'suggest a name'" },
      },
      {
        type: "tool_use",
        name: "Bash",
        id: "second",
        input: { command: "claude -p 'suggest another name'" },
      },
    ]),
  ];
  if (mode !== "no result") {
    rows.push(
      human(
        "parent",
        "answer-first",
        "launches",
        mode === "already returned" ? 4 : 8,
        [
          {
            type: "tool_result",
            tool_use_id: "first",
            content: "Use OrchidClock.",
          },
        ]
      )
    );
  }
  rows.push(
    human(
      "parent",
      "answer-second",
      mode === "no result" ? "launches" : "answer-first",
      9,
      [
        {
          type: "tool_result",
          tool_use_id: "second",
          content: "Use CloudCedar.",
        },
      ]
    ),
    write(
      "PRD-90",
      "Use OrchidClock on one sign.",
      "save-first",
      "answer-second",
      10
    ),
    writeResult("PRD-90", "save-first", 11),
    write(
      "PRD-10",
      "Use CloudCedar on the other sign.",
      "save-second",
      "return-save-first",
      12
    ),
    writeResult("PRD-10", "save-second", 13)
  );
  return jsonLines(rows);
}

function childCapture(sessionId: string, text: string): string {
  return jsonLines([
    human(sessionId, "ask", undefined, 5, "Suggest a name."),
    access(sessionId, "answer", "ask", 7, [{ type: "text", text }]),
  ]);
}

function childHook(sessionId: string, pid: number, mode: string): string {
  return hook(
    sessionId,
    pid,
    5,
    [{ pid, start: epoch + 5, tty: mode === "terminal" ? "ttys001" : "??" }],
    {
      CLAUDE_CODE_SESSION_ID:
        mode === "parent mismatch" ? "another-parent" : "parent",
      CLAUDE_PID: "10",
      CLOSEDLOOP_ATTR_PARENT: `claude:parent:10:${epoch}`,
      CLOSEDLOOP_ATTR_CMD: `${pid + 1}:${epoch + 3}`,
    }
  );
}

function hook(
  sessionId: string,
  pid: number,
  second: number,
  chain: { pid: number; start: number; tty: string }[],
  env: Record<string, string>
): string {
  return JSON.stringify({
    t: at(second),
    harness: "claude",
    payload: { session_id: sessionId, source: "startup" },
    harness_process: { pid, start: epoch + second },
    chain,
    env,
  });
}

function human(
  sessionId: string,
  uuid: string,
  parentUuid: string | undefined,
  second: number,
  content: unknown
) {
  return {
    type: "user",
    sessionId,
    uuid,
    parentUuid,
    timestamp: at(second),
    message: { content },
  };
}

function access(
  sessionId: string,
  uuid: string,
  parentUuid: string,
  second: number,
  content: unknown
) {
  return {
    type: "assistant",
    sessionId,
    uuid,
    parentUuid,
    timestamp: at(second),
    message: {
      id: `msg_${sessionId}:${uuid}`,
      usage: { output_tokens: 20 },
      content,
    },
  };
}

function write(
  slug: string,
  content: string,
  id: string,
  parent: string,
  second: number
) {
  return access("parent", id, parent, second, [
    {
      type: "tool_use",
      name: "mcp__closedloop__create-document",
      id,
      input: { slug, content },
    },
  ]);
}

function writeResult(slug: string, id: string, second: number) {
  return human("parent", `return-${id}`, id, second, [
    {
      type: "tool_result",
      tool_use_id: id,
      content: JSON.stringify({
        slug,
        id: `aaaaaaaa-0000-4000-8000-0000000000${slug.slice(-2)}`,
        latestVersion: 1,
        operationReceipt: { operationId: `clop_${id}`, outcome: "committed" },
      }),
    },
  ]);
}

function at(second: number): string {
  return new Date((epoch + second) * 1000).toISOString();
}

function jsonLines(rows: readonly unknown[]): string {
  return `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`;
}

const epoch = Date.UTC(2026, 0, 1) / 1000;
