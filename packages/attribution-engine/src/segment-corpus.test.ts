import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Transcript } from "../test-fixtures/claude-launch.ts";
import { runCorpus } from "./corpus.ts";
import { Basis, Reason, Remainder } from "./recipient.ts";

describe("segment scope in corpus replay", () => {
  it.each([
    { confirmed: true, destination: "PLN-30", reason: Reason.TaskFollowup },
    {
      confirmed: false,
      destination: "PLN-30",
      reason: Reason.TaskFollowup,
    },
  ])(
    "binds paid plan readback to its own child process ($confirmed)",
    async ({ confirmed, destination, reason }) => {
      const root = await mkdtemp(join(tmpdir(), "attribution-child-proof-"));
      try {
        const childId = "aaaaaaaa-0000-4000-8000-000000000012";
        const siblingId = "aaaaaaaa-0000-4000-8000-000000000013";
        const parent = new Transcript("parent");
        const assignment = "Implement ISS-501.";
        parent.user(assignment);
        parent.call(
          "Agent",
          { prompt: assignment },
          JSON.stringify({ agentId: confirmed ? childId : siblingId }),
          12
        );
        const child = new Transcript(childId);
        child.time = 4;
        child.user(assignment);
        child.create("PLN-30", "Plan for the work.", "Plan for the work.");
        child.user("Continue implementing ISS-501.");
        child.call(
          "mcp__closedloop__get-document",
          { slug: "PLN-30" },
          JSON.stringify({ slug: "PLN-30", latestVersion: 1 })
        );
        await Promise.all([
          writeFile(join(root, "parent.jsonl"), parent.jsonl()),
          writeFile(join(root, `${childId}.jsonl`), child.jsonl()),
        ]);
        const rows = await Array.fromAsync(
          runCorpus([root], { session: childId })
        );
        expect(rows.at(-1)?.predicted_destination).toEqual([destination]);
        expect(rows.at(-1)?.allocations).toMatchObject([
          { reason, units: { output: 20 } },
        ]);
      } finally {
        await rm(root, { recursive: true });
      }
    }
  );

  it.each([
    { sources: ["parent-a"], expected: Remainder.Unknown },
    { sources: ["parent-a", "parent-b"], expected: Remainder.Unknown },
  ])(
    "keeps an unwritten dispatch from $sources unallocated",
    async ({ sources, expected }) => {
      const root = await mkdtemp(join(tmpdir(), "attribution-segment-worker-"));
      try {
        const childId = "aaaaaaaa-0000-4000-8000-000000000011";
        const child = new Transcript(childId);
        child.time = 4;
        child.user("Continue.");
        child.answer("Prepared the exhibits.");
        await writeFile(join(root, `${childId}.jsonl`), child.jsonl());
        for (const source of sources) {
          const parent = new Transcript(source);
          parent.user("Prepare the exhibits.");
          parent.call(
            "Agent",
            { prompt: "Implement ISS-500." },
            JSON.stringify({ agentId: childId }),
            6
          );
          await writeFile(join(root, `${source}.jsonl`), parent.jsonl());
        }
        const [row] = await Array.fromAsync(
          runCorpus([root], { session: childId })
        );
        expect(row?.predicted_destination).toEqual([expected]);
        expect(row?.allocations).toMatchObject([
          {
            basis:
              expected === Remainder.Unknown ? Basis.Remainder : Basis.Segment,
            units: { output: 20 },
          },
        ]);
      } finally {
        await rm(root, { recursive: true });
      }
    }
  );
});

describe("parent writes around a confirmed Agent launch", () => {
  it.each([
    {
      write: "same turn",
      target: "PRD-90",
      produces: true,
      expected: Remainder.Unknown,
      reason: Reason.Conflict,
    },
    {
      write: "later turn",
      target: "PRD-50",
      produces: true,
      expected: Remainder.Unknown,
      reason: Reason.Conflict,
    },
    {
      write: "later turn",
      target: "PRD-90",
      produces: true,
      expected: Remainder.Unknown,
      reason: Reason.MissingEvidence,
    },
    {
      write: "before launch",
      target: "PRD-50",
      produces: true,
      expected: Remainder.Unknown,
      reason: Reason.MissingEvidence,
    },
    {
      write: "later turn",
      target: "PRD-90",
      produces: false,
      expected: Remainder.Unknown,
      reason: Reason.MissingEvidence,
    },
    {
      write: "later turn",
      target: "PRD-90",
      produces: false,
      reportsOtherDocument: true,
      expected: Remainder.Unknown,
      reason: Reason.MissingLaunch,
    },
    {
      write: "later turn",
      target: "PRD-90",
      produces: false,
      paidAction: false,
      expected: Remainder.Unknown,
      reason: Reason.MissingLaunch,
    },
  ])(
    "routes $write on $target with child evidence $produces to $expected",
    async ({
      write,
      target,
      produces,
      paidAction = true,
      reportsOtherDocument,
      expected,
      reason,
    }) => {
      const root = await mkdtemp(join(tmpdir(), "attribution-agent-write-"));
      try {
        const childId = "aaaaaaaa-0000-4000-8000-000000000051";
        const parent = new Transcript("parent");
        const child = new Transcript(childId);
        parent.user("Implement ISS-501.");
        const pendingWrite = () =>
          parent.begin("mcp__closedloop__update-document", {
            slug: target,
            content: "Update the saved record.",
          });
        if (write === "before launch") {
          pendingWrite();
        }
        parent.call(
          "Agent",
          { prompt: "Implement ISS-501." },
          JSON.stringify({ agentId: childId }),
          12
        );
        if (write === "later turn") {
          parent.user("Check a separate document.");
        }
        if (write !== "before launch") {
          pendingWrite();
        }
        child.time = 5;
        child.user("Continue.");
        if (produces) {
          child.create("PRD-50", "Record the checked layout.");
        }
        const paidAt = child.time;
        if (reportsOtherDocument) {
          child.call(
            "Bash",
            { command: "sed -n '1,40p' src/layout.ts" },
            "PRD-77"
          );
        } else if (paidAction) {
          child.call(
            "Edit",
            {
              file_path: "/work/src/layout.ts",
              old_string: "old",
              new_string: "new",
            },
            "Updated."
          );
        } else {
          child.answer("Continuing the work.");
        }
        await Promise.all([
          writeFile(join(root, "parent.jsonl"), parent.jsonl()),
          writeFile(join(root, `${childId}.jsonl`), child.jsonl()),
        ]);
        const rows = await Array.fromAsync(
          runCorpus([root], { session: childId })
        );
        const row = rows.find(
          ({ request_id }) => request_id === `msg_${childId}:line:${paidAt}`
        );
        expect(row?.predicted_destination).toEqual([expected]);
        expect(row?.allocations).toMatchObject([
          { reason, units: { output: 20 } },
        ]);
      } finally {
        await rm(root, { recursive: true });
      }
    }
  );
});

describe("a paying PR invocation inside a confirmed worker", () => {
  const read = "gh pr view 42 -R example/alpha --json reviewDecision";
  const monitor =
    'gh api graphql -f \'query=query{repository(owner:"example",name:"alpha"){pullRequest(number:42){state}}}\'';

  it.each([
    { tool: "read", command: read, expected: Remainder.Unknown },
    {
      tool: "read",
      command: `${read}; gh api repos/example/alpha/pulls/42/reviews`,
      expected: Remainder.Unknown,
    },
    {
      tool: "read",
      command: `${read}; gh pr view 42 -R example/beta`,
      expected: Remainder.Unknown,
    },
    {
      tool: "read",
      command: `${read}; gh pr view 42`,
      expected: Remainder.Unknown,
    },
    {
      tool: "read",
      command: `gh api graphql -f 'query=query{repository(owner:"example",name:"alpha"){pullRequest(number:42){state}}}'`,
      expected: Remainder.Unknown,
    },
    {
      tool: "read",
      command: `${read}; gh pr merge 42 -R example/alpha`,
      expected: Remainder.Unknown,
    },
    {
      tool: "stop",
      command: monitor,
      receipt: "monitor-1",
      expected: Remainder.Unknown,
    },
    {
      tool: "replayed stop",
      command: monitor,
      receipt: "monitor-1",
      expected: Remainder.Unknown,
    },
    {
      tool: "stop",
      command: monitor,
      receipt: "monitor-2",
      expected: Remainder.Unknown,
    },
    {
      tool: "stop",
      command: `${monitor}; gh api repos/example/beta/pulls/42`,
      receipt: "monitor-1",
      expected: Remainder.Unknown,
    },
  ])(
    "keeps $tool without a PR write unallocated for $command",
    async ({ tool, command, receipt, expected }) => {
      const root = await mkdtemp(join(tmpdir(), "attribution-paying-pull-"));
      try {
        const childId = "aaaaaaaa-0000-4000-8000-000000000052";
        const parent = new Transcript("parent");
        const child = new Transcript(childId);
        parent.user("Implement ISS-501.");
        parent.call(
          "Agent",
          { prompt: "Implement ISS-501." },
          JSON.stringify({ agentId: childId }),
          12
        );
        parent.begin("mcp__closedloop__update-document", { slug: "PRD-90" });
        child.time = 5;
        child.user("Continue.");
        if (tool === "read") {
          child.call("Bash", { command }, "Error: network unavailable");
        } else {
          const data = {
            task_id: receipt,
            task_type: "local_bash",
            command,
            message: `Successfully stopped task: ${receipt} (${command})`,
          };
          const invocation = child.begin("TaskStop", { task_id: "monitor-1" });
          child.result(invocation, JSON.stringify(data), data);
          if (tool === "replayed stop") {
            const differentCommand = command.replace("alpha", "beta");
            const conflict = {
              ...data,
              command: differentCommand,
              message: `Successfully stopped task: ${receipt} (${differentCommand})`,
            };
            child.result(invocation, JSON.stringify(conflict), conflict);
          }
        }
        await Promise.all([
          writeFile(join(root, "parent.jsonl"), parent.jsonl()),
          writeFile(join(root, `${childId}.jsonl`), child.jsonl()),
        ]);
        const rows = await Array.fromAsync(
          runCorpus([root], { session: childId })
        );
        expect(rows.at(-1)?.predicted_destination).toEqual([expected]);
        expect(rows.at(-1)?.allocations).toMatchObject([
          {
            reason: Reason.Conflict,
            units: { output: 20 },
          },
        ]);
      } finally {
        await rm(root, { recursive: true });
      }
    }
  );
});
