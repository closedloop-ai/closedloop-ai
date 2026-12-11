import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  at,
  hook,
  type SwapCase,
  Transcript,
} from "../test-fixtures/claude-launch.ts";
import { type IncomingLaunchObservation, runCorpus } from "./corpus.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { Remainder } from "./recipient.ts";

describe("captured CLI handbacks", () => {
  it.each([
    { title: "new saved material", expected: ["PRD-92"] },
    {
      title: "two distinct uses in appearance order",
      second: "CloudCedar",
      expected: ["PRD-92", "PRD-12"],
    },
    {
      title: "one shared name in two writes",
      second: "OrchidClock",
      expected: [],
    },
    {
      title: "the same name appears first in an unrelated statement",
      incidental: "first",
      expected: ["PRD-92"],
    },
    {
      title: "the same name appears last in an unrelated statement",
      incidental: "last",
      expected: ["PRD-92"],
    },
    {
      title: "the reply itself contains an incidental name, not a proposal",
      incidental: "last",
      narrativeReply: true,
      expected: [],
    },
    {
      title: "the submitted material is absent from saved content",
      saved: "A replacement body.",
      expected: [Remainder.Other],
    },
    {
      title:
        "the saved result rejects the submitted material and the child has a local effect",
      saved: "A replacement body.",
      childDocument: "PRD-80",
      expected: ["PRD-80"],
    },
    {
      title: "the saved result changes the name's formatting only",
      saved: "Use orchid clock on the sign.",
      childDocument: "PRD-80",
      expected: [],
    },
    {
      title: "a reordered write result names its own pending call",
      swapped: "matched",
      expected: ["PRD-92"],
    },
    {
      title: "a reordered result names a different call owner",
      swapped: "foreign owner",
      expected: [],
    },
    {
      title: "a delayed result predates the claimed call",
      swapped: "earlier time",
      expected: [],
    },
    {
      title: "the name was independently visible before the launch",
      prior: "OrchidClock",
      expected: [],
    },
    {
      title: "the delivered suggestion is applied to a different artifact",
      earlierArtifact: "PRD-12",
      expected: ["PRD-92"],
    },
    {
      title: "the name had already been applied to the same artifact",
      earlierArtifact: "PRD-92",
      expected: [],
    },
    {
      title: "an independent input also names the earlier application",
      prior: "OrchidClock",
      earlierArtifact: "PRD-12",
      expected: [],
    },
    {
      title: "the name is read from an independent file after delivery",
      competing: true,
      expected: [],
    },
    {
      title: "the write occurs on another Claude branch",
      disconnected: true,
      expected: [],
    },
    {
      title: "stdout does not match the worker's reply",
      differentReply: true,
      expected: [],
    },
    {
      title: "the command mixes stdout from multiple programs",
      mixed: true,
      expected: [],
    },
    {
      title: "redirected stdout is read from the same path",
      file: "matching",
      expected: ["PRD-92"],
    },
    { title: "a read from a different path", file: "unrelated", expected: [] },
    {
      title: "an intervening overwrite of the reply path",
      file: "overwritten",
      expected: [],
    },
    {
      title: "a descriptor other than stdout is redirected",
      file: "stderr",
      expected: [],
    },
    {
      title: "a background completion extends the launch window",
      file: "background",
      expected: ["PRD-92"],
    },
    {
      title: "an unrelated completion leaves the background call ambiguous",
      file: "wrong task",
      expected: [],
    },
    {
      title: "a completion for another output file leaves the call ambiguous",
      file: "wrong task path",
      expected: [],
    },
  ] satisfies Case[])(
    "compares $title",
    async ({
      competing,
      childDocument,
      disconnected,
      expected,
      differentReply,
      earlierArtifact,
      file,
      incidental,
      mixed,
      narrativeReply,
      prior,
      saved,
      second,
      swapped,
    }: Case) => {
      const dir = await mkdtemp(join(tmpdir(), "attribution-handback-test-"));
      const starts = join(dir, "starts");
      try {
        await mkdir(starts);
        const parent = new Transcript("parent");
        const delivered = narrativeReply
          ? "OrchidClock appears in the notes."
          : reply;
        parent.user(prior ?? "Give the exhibit a label.");
        if (earlierArtifact) {
          parent.create(earlierArtifact, "Use OrchidClock on the older sign.");
        }
        const launchStart = parent.time;
        if (file) {
          fileDelivery(parent, file);
        } else {
          parent.call(
            "Bash",
            {
              command: mixed
                ? "claude -p 'label'; cat labels.txt"
                : "claude -p 'label'",
            },
            delivered,
            5
          );
        }
        if (competing) {
          parent.call(
            "Read",
            { file_path: "/synthetic/label.txt" },
            "OrchidClock"
          );
        }
        if (disconnected) {
          parent.previous = "another-branch";
        }
        if (incidental === "first") {
          parent.create("PRD-12", "The invoice memo is OrchidClock.");
        }
        parent.create("PRD-92", "Use OrchidClock on the sign.", saved);
        if (swapped) {
          parent.moveResultFirst(swapped);
        }
        if (second) {
          parent.create("PRD-12", `Use ${second} on the invitation.`);
        }
        if (incidental === "last") {
          parent.create("PRD-12", "The invoice memo is OrchidClock.");
        }
        const child = new Transcript("child");
        const childStart =
          launchStart + (file && backgroundCases.has(file) ? 2 : 1);
        child.time = childStart;
        child.user("Suggest labels.");
        if (childDocument) {
          child.create(childDocument, "Independent child work.");
        }
        child.answer(differentReply ? "Choose FernLedger." : delivered);
        await Promise.all([
          writeFile(join(dir, "parent.jsonl"), parent.jsonl()),
          writeFile(join(dir, "child.jsonl"), child.jsonl()),
          writeFile(
            join(starts, "parent.json"),
            JSON.stringify(hook("parent", 0, 10, []))
          ),
          writeFile(
            join(starts, "child.json"),
            JSON.stringify(
              hook("child", childStart, 20, [{ pid: 10, start: 100 }])
            )
          ),
        ]);
        const observations: IncomingLaunchObservation[] = [];
        const output = await Array.fromAsync(
          runCorpus([dir], {
            onIncomingLaunch: (observation) => observations.push(observation),
            startDirectory: starts,
          })
        );
        expect(output.some((row) => row.session_id === "child")).toBe(true);
        expect(observations).toHaveLength(1);
        expect(
          observations[0]?.decisions.map(({ recipient }) => recipient)
        ).toEqual(
          expected.length
            ? expected.map((id) =>
                id === Remainder.Other
                  ? { kind: Remainder.Other }
                  : { kind: ArtifactKind.Document, id }
              )
            : [{ kind: Remainder.Unknown }]
        );
      } finally {
        await rm(dir, { recursive: true });
      }
    }
  );

  it.each([
    { ancestry: "sibling", expected: "PRD-12" },
    { ancestry: "same path", expected: Remainder.Unknown },
    { ancestry: "missing path", expected: Remainder.Unknown },
    { ancestry: "sibling with another read", expected: Remainder.Unknown },
  ])(
    "isolates repeated replies along $ancestry",
    async ({ ancestry, expected }) => {
      const dir = await mkdtemp(join(tmpdir(), "attribution-reply-branches-"));
      const starts = join(dir, "starts");
      try {
        await mkdir(starts);
        const parent = new Transcript("parent");
        parent.user("Give each separate exhibit a label.");
        const common = parent.previous;
        const firstAt = parent.time + 1;
        parent.call(
          "Bash",
          { command: "claude -p 'Label the sign'" },
          reply,
          5
        );
        parent.create("PRD-92", "Use OrchidClock on the sign.");
        if (ancestry.startsWith("sibling")) {
          parent.previous = common;
        } else if (ancestry === "missing path") {
          parent.previous = "unobserved-record";
        }
        const secondAt = parent.time + 1;
        parent.call(
          "Bash",
          { command: "claude -p 'Label the invitation'" },
          reply,
          5
        );
        if (ancestry === "sibling with another read") {
          parent.call(
            "Read",
            { file_path: "/synthetic/invoice.txt" },
            "OrchidClock"
          );
        }
        parent.create("PRD-12", "Use OrchidClock on the invitation.");
        const first = worker("first", firstAt);
        const second = worker("second", secondAt);
        await Promise.all([
          writeFile(join(dir, "parent.jsonl"), parent.jsonl()),
          writeFile(join(dir, "first.jsonl"), first.jsonl()),
          writeFile(join(dir, "second.jsonl"), second.jsonl()),
          writeFile(
            join(starts, "parent.json"),
            JSON.stringify(hook("parent", 0, 10, []))
          ),
          writeFile(
            join(starts, "first.json"),
            JSON.stringify(
              hook("first", firstAt, 20, [{ pid: 10, start: 100 }])
            )
          ),
          writeFile(
            join(starts, "second.json"),
            JSON.stringify(
              hook("second", secondAt, 30, [{ pid: 10, start: 100 }])
            )
          ),
        ]);
        const observed: IncomingLaunchObservation[] = [];
        await Array.fromAsync(
          runCorpus([dir], {
            startDirectory: starts,
            onIncomingLaunch: (result) => observed.push(result),
          })
        );
        expect(observed).toHaveLength(2);
        expect(
          observed.find((row) => row.sessionId === "first")?.decisions[0]
            ?.recipient
        ).toEqual(
          ancestry === "same path"
            ? { kind: Remainder.Unknown }
            : { kind: ArtifactKind.Document, id: "PRD-92" }
        );
        expect(
          observed.find((row) => row.sessionId === "second")?.decisions[0]
            ?.recipient
        ).toEqual(
          expected === Remainder.Unknown
            ? { kind: expected }
            : { kind: ArtifactKind.Document, id: expected }
        );
      } finally {
        await rm(dir, { recursive: true });
      }
    }
  );

  it.each([
    { mode: "matched", expected: true },
    { mode: "unrelated item", expected: false },
    { mode: "different invocation", expected: false },
    { mode: "conflicting thread", expected: false },
  ])(
    "binds a stamped Codex launcher with $mode",
    async ({ mode, expected }) => {
      const dir = await mkdtemp(join(tmpdir(), "attribution-command-test-"));
      const starts = join(dir, "starts");
      try {
        await mkdir(starts);
        const child = new Transcript("child");
        child.time = 3;
        child.user("Suggest labels.");
        child.answer(reply);
        const stamp = {
          ...hook("child", 3, 20, []),
          env: {
            CODEX_SESSION_ID: "parent",
            CODEX_THREAD_ID: mode === "conflicting thread" ? "other" : "parent",
            CODEX_TOOL_CALL_ID:
              mode === "unrelated item" ? "exec-other" : "exec-right",
          },
        };
        await Promise.all([
          writeFile(
            join(dir, "parent.jsonl"),
            codexLaunch(mode === "different invocation")
          ),
          writeFile(join(dir, "child.jsonl"), child.jsonl()),
          writeFile(join(starts, "child.json"), JSON.stringify(stamp)),
        ]);
        const observations: IncomingLaunchObservation[] = [];
        await Array.fromAsync(
          runCorpus([dir], {
            onIncomingLaunch: (observation) => observations.push(observation),
            startDirectory: starts,
          })
        );
        expect(
          observations.flatMap(({ decisions }) =>
            decisions.map(({ recipient }) => recipient)
          )
        ).toEqual(
          expected ? [{ kind: ArtifactKind.Document, id: "PRD-92" }] : []
        );
      } finally {
        await rm(dir, { recursive: true });
      }
    }
  );
});

function worker(id: string, start: number): Transcript {
  const trace = new Transcript(id);
  trace.time = start;
  trace.user("Suggest a label.");
  trace.answer(reply);
  return trace;
}

type Case = {
  title: string;
  childDocument?: string;
  competing?: boolean;
  disconnected?: boolean;
  expected: string[];
  earlierArtifact?: string;
  differentReply?: boolean;
  file?: FileCase;
  incidental?: "first" | "last";
  mixed?: boolean;
  narrativeReply?: boolean;
  prior?: string;
  saved?: string;
  second?: string;
  swapped?: SwapCase;
};

type FileCase =
  | "matching"
  | "unrelated"
  | "overwritten"
  | "stderr"
  | "background"
  | "wrong task"
  | "wrong task path";
function fileDelivery(parent: Transcript, mode: FileCase): void {
  const path = "/synthetic/replies/reply.txt";
  const operator = mode === "stderr" ? "2>" : ">";
  const background = backgroundCases.has(mode);
  parent.call(
    "Bash",
    {
      command: `claude -p 'label' ${operator} ${path}`,
      run_in_background: background,
    },
    "",
    background ? 0 : 5,
    background ? { taskId: "task-1" } : undefined
  );
  if (background) {
    parent.completed(
      mode === "wrong task" ? "task-2" : "task-1",
      mode === "wrong task path" ? "/elsewhere/reply.txt" : path
    );
  }
  if (mode === "overwritten") {
    parent.call("Write", { file_path: path, content: reply }, "Saved");
  }
  const read =
    mode === "unrelated"
      ? "/elsewhere/reply.txt"
      : "/synthetic/replies/../replies/reply.txt";
  parent.call("Bash", { command: `cat ${read}` }, reply);
}

const reply = "Suggest OrchidClock or CloudCedar for the exhibit.";
const backgroundCases = new Set<FileCase>([
  "background",
  "wrong task",
  "wrong task path",
]);

function codexLaunch(changedInvocation: boolean): string {
  const command = "claude -p 'label'";
  const content = (text: string) => [{ type: "input_text", text }];
  const lines = [
    { type: "session_meta", timestamp: at(0), payload: { id: "parent" } },
    response(1, {
      type: "message",
      role: "user",
      content: content("Label the exhibit."),
    }),
    response(2, {
      type: "function_call",
      name: "exec_command",
      call_id: "call-outer",
      arguments: JSON.stringify({ cmd: command }),
    }),
    {
      type: "event_msg",
      timestamp: at(8),
      payload: {
        type: "item_completed",
        item: {
          id: "exec-right",
          type: "CommandExecution",
          status: "completed",
          command: ["/bin/zsh", "-c", changedInvocation ? "ls" : command],
          aggregated_output: reply,
        },
      },
    },
    response(8, {
      type: "function_call_output",
      call_id: "call-outer",
      output: content(reply),
    }),
    response(9, {
      type: "function_call",
      name: "mcp__closedloop__create-document",
      call_id: "save",
      arguments: JSON.stringify({ content: "Print OrchidClock on the sign." }),
    }),
    response(10, {
      type: "function_call_output",
      call_id: "save",
      output: content(
        JSON.stringify({
          slug: "PRD-92",
          id: "aaaaaaaa-0000-4000-8000-000000000092",
          latestVersion: 1,
          operationReceipt: {
            operationId: "clop_example",
            outcome: "committed",
          },
        })
      ),
    }),
  ];
  return `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`;
}

function response(second: number, payload: Record<string, unknown>) {
  return { type: "response_item", timestamp: at(second), payload };
}
