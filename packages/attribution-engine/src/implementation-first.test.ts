import { describe, expect, it, vi } from "vitest";
import { Transcript } from "../test-fixtures/claude-launch.ts";
import { attribute } from "./attribution.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";
import { Reason } from "./recipient.ts";
import { SegmentTape } from "./segment-tape.ts";
import { callHandles } from "./shell-handles.ts";
import { decode, object } from "./transcript-fields.ts";

vi.mock(import("./ledger-scope.ts"), async (load) => {
  const actual = await load();
  const ledgerScope = actual.LedgerScope.M8E4;
  return {
    ...actual,
    ledgerScope,
    receiptFeatures: actual.featuresForScope(ledgerScope),
  };
});

describe("implementation work outranks a traced issue (E4)", () => {
  it("pays the branch, not the issue, for an implementation request that also read the ticket", async () => {
    const result = await implementation({ pushed: true });
    expect(paid(result, "combined")).toEqual([
      [branch, Reason.TaskPreparation, { output: 20 }],
    ]);
  });

  it("keeps the issue's own status write in the same request", async () => {
    const result = await implementation({ pushed: true, statusWrite: true });
    expect(paid(result, "combined")).toEqual([
      [branch, Reason.TaskPreparation, { output: 12 }],
      [issue, Reason.ConfirmedEffect, { output: 8 }],
    ]);
  });

  it("leaves a read-only request that traced the issue unchanged", async () => {
    const result = await implementation({ pushed: true });
    expect(paid(result, "read")).toEqual([
      [issue, Reason.TracedUse, { output: 20 }],
    ]);
  });

  it("leaves the issue paid when no pushed branch owns the directory", async () => {
    const result = await implementation({ pushed: false });
    expect(paid(result, "combined")).toEqual([
      [issue, Reason.TaskPreparation, { output: 20 }],
    ]);
  });
});

describe("what counts as implementation work", () => {
  it("does not count an edit of a document outside the directory that names repository files", async () => {
    const result = await implementation({ pushed: true, notes: true });
    expect(paid(result, "combined")).toEqual([
      [branch, Reason.TaskPreparation, { output: 19 }],
      [issue, Reason.TracedUse, { output: 1 }],
    ]);
  });
});

describe("test, build, lint and type-check runs", () => {
  it.each([
    "pnpm test",
    "pnpm --filter=api vitest run src/a.test.ts",
    "cd apps/api && pnpm exec tsc --noEmit",
    "pnpm turbo typecheck --filter=...api",
    "pytest -q tests",
    "go test ./...",
  ])("marks %s as a check run", (command) => {
    expect(callHandles("Bash", { command }).checkRun).toBe(true);
  });

  it.each(["git status", "cat test/fixture.json", "pnpm install"])(
    "leaves %s unmarked",
    (command) => {
      expect(callHandles("Bash", { command }).checkRun).toBeUndefined();
    }
  );
});

const cwd = "/synthetic/repo";
const displayBranch = "feature/display";
const branch = {
  kind: ArtifactKind.Branch,
  id: displayBranch,
  repo: "example/display",
};
const issue = { kind: ArtifactKind.Issue, id: "ISS-510" };
const readTicket = [
  "mcp__closedloop__get-feature",
  { slug: "ISS-510" },
  JSON.stringify({ slug: "ISS-510", status: "IN_PROGRESS" }),
] as const;

type Result = Awaited<ReturnType<typeof attribute>>;

async function implementation(options: {
  pushed: boolean;
  statusWrite?: boolean;
  notes?: boolean;
}) {
  const capture = new Transcript("implementation", 20, cwd);
  capture.user("Implement ISS-510.");
  capture.call(...readTicket);
  const edit = capture.begin(
    "Edit",
    options.notes
      ? {
          file_path: "/synthetic/notes/plan.md",
          old_string: "draft",
          new_string: `Change ${cwd}/display.ts and ${cwd}/size.ts.`,
        }
      : {
          file_path: `${cwd}/display.ts`,
          old_string: "small",
          new_string: "large",
        }
  );
  const read = capture.begin(readTicket[0], readTicket[1]);
  const status = options.statusWrite
    ? capture.begin("mcp__closedloop__update-feature", {
        slug: "ISS-510",
        status: "IN_REVIEW",
        expectedStatus: "IN_PROGRESS",
      })
    : undefined;
  capture.result(edit, `The file ${cwd}/display.ts has been updated.`);
  capture.result(read, readTicket[2]);
  if (status) {
    capture.result(
      status,
      JSON.stringify({
        slug: "ISS-510",
        status: "IN_REVIEW",
        operationReceipt: { operationId: "clop_status", outcome: "committed" },
      })
    );
  }
  capture.call("Bash", { command: "pnpm test" }, "All tests passed.");
  capture.call(
    "Bash",
    { command: "git add display.ts && git commit -m display" },
    "[feature/display 1234abc] Change display\n 1 file changed"
  );
  if (options.pushed) {
    capture.call(
      "Bash",
      { command: `git push origin ${displayBranch}` },
      `To https://github.com/example/display.git\n   aaaaaaa..1234abc  ${displayBranch} -> ${displayBranch}`
    );
  }
  capture.call(
    "mcp__closedloop__update-feature",
    { slug: "ISS-510", description: "The display is large." },
    JSON.stringify({
      slug: "ISS-510",
      operationReceipt: { operationId: "clop_body", outcome: "committed" },
    })
  );
  const lines = oneRequest(
    capture.jsonl().trim().split("\n"),
    [edit, read, status].filter((id) => id !== undefined)
  );
  const tape = new SegmentTape();
  const graph = await buildFlow(
    readLines(lines, { segmentTape: tape }),
    Harness.Claude
  );
  graph.segments = tape.finish();
  return { result: attribute(graph), combined: messageId(lines, edit) };
}

function oneRequest(lines: string[], calls: readonly string[]): string[] {
  const shared = messageId(lines, calls[0] ?? "");
  return lines.map((line) => {
    const row = object(decode(line));
    const message = object(row.message);
    return calls.includes(toolUseId(message))
      ? JSON.stringify({ ...row, message: { ...message, id: shared } })
      : line;
  });
}

function messageId(lines: readonly string[], call: string): string {
  for (const line of lines) {
    const message = object(object(decode(line)).message);
    if (toolUseId(message) === call) {
      return String(message.id);
    }
  }
  return "";
}

function toolUseId(message: Record<string, unknown>): string {
  const content = Array.isArray(message.content) ? message.content : [];
  return String(object(content[0]).id ?? "");
}

function paid(
  run: { result: Result; combined: string },
  which: "combined" | "read"
): [unknown, string, unknown][] {
  const row =
    which === "combined"
      ? run.result.rows.find(({ request }) => request.id === run.combined)
      : run.result.rows[0];
  return (row?.allocations ?? []).map(({ recipient, reason, units }) => [
    recipient,
    reason,
    units,
  ]);
}
