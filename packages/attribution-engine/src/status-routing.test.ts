import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Transcript } from "../test-fixtures/claude-launch.ts";
import { runCorpus } from "./corpus.ts";
import { Reason, Remainder } from "./recipient.ts";

describe("status reports following the work they report", () => {
  it("uses the reported worker inside a batch and reserves the batch mix for its shared handle", async () => {
    const root = await mkdtemp(join(tmpdir(), "attribution-batch-status-"));
    try {
      const known = "aaaaaaaa-0000-4000-8000-000000000030";
      const missing = "aaaaaaaa-0000-4000-8000-000000000060";
      const parent = new Transcript("parent", 5);
      const worker = new Transcript(known);
      parent.user("Prepare the two displays.");
      parent.call(
        "Agent",
        { prompt: "Prepare the displays." },
        JSON.stringify({
          agent_ids: [known, missing],
          task_id: "batch-display",
        }),
        12
      );
      const knownReport = parent.time;
      parent.call("status_report", { agent_id: known }, "Report delivered.");
      const missingReport = parent.time;
      parent.call("status_report", { agent_id: missing }, "Report delivered.");
      const groupedReport = parent.time;
      parent.call(
        "status_report",
        { task_id: "batch-display" },
        "Report delivered."
      );
      const explicitGroup = parent.time;
      parent.call(
        "status_report",
        { ids: [missing, known] },
        "Report delivered."
      );
      worker.time = 3;
      worker.user("Record one design.");
      worker.create("PRD-30", "Layout for the canopy.");
      await Promise.all([
        writeFile(join(root, "parent.jsonl"), parent.jsonl()),
        writeFile(join(root, `${known}.jsonl`), worker.jsonl()),
      ]);
      const rows = await Array.fromAsync(
        runCorpus([root], { session: "parent" })
      );
      const forReport = (at: number) =>
        rows.find(({ request_id }) => request_id === `msg_parent:line:${at}`);
      expect(forReport(knownReport)?.predicted_destination).toEqual(["PRD-30"]);
      expect(forReport(knownReport)?.allocations[0]?.units).toEqual({
        output: 5,
      });
      expect(forReport(missingReport)?.predicted_destination).toEqual([
        Remainder.Unknown,
      ]);
      expect(forReport(missingReport)?.allocations[0]).toMatchObject({
        reason: Reason.MissingLaunch,
        units: { output: 5 },
      });
      for (const time of [groupedReport, explicitGroup]) {
        expect(forReport(time)?.predicted_destination).toEqual([
          "PRD-30",
          Remainder.Unknown,
        ]);
        expect(forReport(time)?.allocations.map(({ units }) => units)).toEqual([
          { output: 3 },
          { output: 2 },
        ]);
      }
    } finally {
      await rm(root, { recursive: true });
    }
  });

  it.each([
    { name: "status_report", taskId: "task-work", expected: "PRD-10" },
    { name: "TaskOutput", taskId: "task-work", expected: "PRD-10" },
    {
      name: "status_report",
      taskId: "task-work",
      alias: "matching",
      expected: "PRD-10",
    },
    {
      name: "status_report",
      taskId: "task-work",
      alias: "unmatched",
      expected: Remainder.Unknown,
    },
    {
      name: "status_report",
      taskId: "task-work",
      outcome: "failed",
      expected: Remainder.Unknown,
    },
    {
      name: "status_report",
      taskId: "task-work",
      outcome: "reused task ID",
      expected: Remainder.Unknown,
    },
    {
      name: "status_report",
      taskId: "another-task",
      expected: Remainder.Unknown,
    },
    { name: "status_report", taskId: undefined, expected: Remainder.Unknown },
  ] as const)("assigns $name for $taskId to $expected", async (test) => {
    const root = await mkdtemp(join(tmpdir(), "attribution-status-"));
    try {
      const parent = new Transcript("parent");
      const workerId = "aaaaaaaa-0000-4000-8000-000000000010";
      const worker = new Transcript(workerId);
      parent.user("Update PRD-90.");
      parent.call(
        "Agent",
        { prompt: "Make the worker's separate document." },
        JSON.stringify({ agent_id: workerId, task_id: "task-work" }),
        4
      );
      if ("outcome" in test && test.outcome === "reused task ID") {
        parent.call(
          "Agent",
          { prompt: "Handle a different task." },
          JSON.stringify({
            agent_id: "aaaaaaaa-0000-4000-8000-000000000011",
            task_id: "task-work",
          })
        );
      }
      const reportTime = parent.time;
      const aliases = {
        matching: workerId,
        unmatched: "aaaaaaaa-0000-4000-8000-000000000099",
      };
      parent.call(
        test.name,
        {
          taskId: test.taskId,
          agent_id: test.alias ? aliases[test.alias] : undefined,
          message: "PRD-90 is still in progress.",
        },
        "outcome" in test && test.outcome === "failed"
          ? "Error: no such task"
          : "Report delivered."
      );
      worker.time = 3;
      worker.user("Record the new design.");
      worker.create("PRD-10", "Layout for the prototype.");
      await Promise.all([
        writeFile(join(root, "parent.jsonl"), parent.jsonl()),
        writeFile(join(root, `${workerId}.jsonl`), worker.jsonl()),
      ]);

      const rows = await Array.fromAsync(runCorpus([root]));
      const report = rows.find(
        (row) => row.request_id === `msg_parent:line:${reportTime}`
      );
      expect(report?.predicted_destination).toEqual([test.expected]);
      expect(report?.allocations[0]?.units).toEqual({ output: 20 });
      if (test.expected === Remainder.Unknown) {
        expect(report?.allocations[0]?.reason).toBe(
          test.taskId ? Reason.MissingLaunch : Reason.MissingEvidence
        );
      }
    } finally {
      await rm(root, { recursive: true });
    }
  });
});
