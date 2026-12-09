import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { at, Transcript } from "../test-fixtures/claude-launch.ts";
import { runCorpus } from "./corpus.ts";
import { Basis, Reason, Remainder } from "./recipient.ts";

describe("outgoing request routing", () => {
  it("reserves only the affected slot when a returned worker matches two captures", async () => {
    const root = await mkdtemp(join(tmpdir(), "attribution-duplicate-worker-"));
    try {
      const ambiguous = "aaaaaaaa-0000-4000-8000-000000000090";
      const known = "aaaaaaaa-0000-4000-8000-000000000010";
      const parent = new Transcript("parent", 4);
      parent.user("Prepare the displays.");
      parent.call(
        "Agent",
        { prompt: "Prepare the displays." },
        JSON.stringify({ agent_ids: [ambiguous, known] }),
        12
      );
      await Promise.all([
        writeFile(
          join(root, "copy-one.jsonl"),
          builtWorker(ambiguous, "PRD-41")
        ),
        writeFile(
          join(root, "copy-two.jsonl"),
          builtWorker(ambiguous, "PRD-42")
        ),
        writeFile(join(root, `${known}.jsonl`), builtWorker(known, "PRD-10")),
        writeFile(join(root, "parent.jsonl"), parent.jsonl()),
      ]);
      const [row] = await Array.fromAsync(
        runCorpus([root], { session: "parent" })
      );
      expect(row?.predicted_destination).toEqual([Remainder.Unknown, "PRD-10"]);
      expect(row?.allocations[0]).toMatchObject({
        reason: Reason.Conflict,
        units: { output: 2 },
      });
      expect(row?.allocations[1]?.units).toEqual({ output: 2 });
    } finally {
      await rm(root, { recursive: true });
    }
  });

  it.each([
    { shape: "shell return", expected: Remainder.Unknown },
    { shape: "duplicate entries", expected: "PRD-90" },
    { shape: "incompatible replay", expected: Remainder.Unknown },
    { shape: "incompatible native views", expected: Remainder.Unknown },
  ])(
    "does not infer a missing-worker share from $shape",
    async ({ shape, expected }) => {
      const root = await mkdtemp(join(tmpdir(), "attribution-roster-guard-"));
      try {
        const known = "aaaaaaaa-0000-4000-8000-000000000090";
        const missing = "aaaaaaaa-0000-4000-8000-000000000010";
        const unrelated = "aaaaaaaa-0000-4000-8000-000000000020";
        const parent = new Transcript("parent", 3);
        parent.user("Prepare the displays.");
        const call =
          shape === "shell return"
            ? parent.begin("Bash", {
                command: "claude -p 'Prepare the display'",
              })
            : parent.begin("Agent", { prompt: "Prepare the displays." });
        const alternate = { agent_ids: [known, unrelated] };
        const agentIds =
          shape === "duplicate entries"
            ? [known, missing, missing]
            : [known, missing];
        parent.time += 12;
        parent.result(
          call,
          JSON.stringify({ agent_ids: agentIds }),
          shape === "incompatible native views" ? alternate : undefined
        );
        if (shape === "incompatible replay") {
          parent.result(call, JSON.stringify(alternate));
        }
        await Promise.all([
          writeFile(join(root, `${known}.jsonl`), builtWorker(known, "PRD-90")),
          writeFile(join(root, "parent.jsonl"), parent.jsonl()),
        ]);
        const [row] = await Array.fromAsync(
          runCorpus([root], { session: "parent" })
        );
        expect(row?.predicted_destination).toEqual([expected]);
        expect(row?.allocations[0]?.units).toEqual({ output: 3 });
        if (expected === Remainder.Unknown) {
          expect(row?.allocations[0]?.reason).toBe(
            shape === "shell return" ? Reason.MissingLaunch : Reason.Conflict
          );
        }
      } finally {
        await rm(root, { recursive: true });
      }
    }
  );

  it.each([false, true])(
    "reserves the first observed share when one reported worker is missing (%s)",
    async (missingFirst) => {
      const root = await mkdtemp(join(tmpdir(), "attribution-missing-worker-"));
      try {
        const known = "aaaaaaaa-0000-4000-8000-000000000090";
        const missing = "aaaaaaaa-0000-4000-8000-000000000010";
        const roster = missingFirst ? [missing, known] : [known, missing];
        const parent = new Transcript("parent", 3);
        parent.user("Prepare the displays.");
        parent.call(
          "Agent",
          { prompt: "Prepare the two displays." },
          JSON.stringify({ agent_ids: roster }),
          12
        );
        parent.call("status_report", { ids: roster }, "Report delivered.");
        await Promise.all([
          writeFile(join(root, `${known}.jsonl`), builtWorker(known, "PRD-90")),
          writeFile(join(root, "parent.jsonl"), parent.jsonl()),
        ]);
        const rows = await Array.fromAsync(
          runCorpus([root], { session: "parent" })
        );
        const expected = missingFirst
          ? [Remainder.Unknown, "PRD-90"]
          : ["PRD-90", Remainder.Unknown];
        expect(rows).toHaveLength(2);
        for (const row of rows) {
          expect(row.predicted_destination).toEqual(expected);
          expect(row.allocations.map(({ units }) => units)).toEqual([
            { output: 2 },
            { output: 1 },
          ]);
        }
      } finally {
        await rm(root, { recursive: true });
      }
    }
  );

  it("gives the tied last unit to the first returned child", async () => {
    const root = await mkdtemp(join(tmpdir(), "attribution-outgoing-order-"));
    try {
      const early = "aaaaaaaa-0000-4000-8000-000000000090";
      const late = "aaaaaaaa-0000-4000-8000-000000000010";
      const parent = new Transcript("parent", 1);
      parent.user("Prepare the two displays.");
      parent.call(
        "Agent",
        { prompt: "Prepare the designs." },
        JSON.stringify({ agent_ids: [early, late] }),
        12
      );
      await writeFile(join(root, `${late}.jsonl`), builtWorker(late, "PRD-10"));
      await writeFile(
        join(root, `${early}.jsonl`),
        builtWorker(early, "PRD-90")
      );
      await writeFile(join(root, "parent.jsonl"), parent.jsonl());

      const rows = await Array.fromAsync(
        runCorpus([root], { session: "parent" })
      );
      expect(rows).toHaveLength(1);
      expect(rows[0]?.predicted_destination).toEqual(["PRD-90"]);
      expect(rows[0]?.allocations[0]?.units).toEqual({ output: 1 });
    } finally {
      await rm(root, { recursive: true });
    }
  });

  it.each([
    { produced: "settled", expected: "PRD-30" },
    { produced: "empty", expected: "PRD-10" },
    { produced: "unverified", expected: Remainder.Unknown },
    { produced: "truncated worker", expected: Remainder.Unknown },
    { produced: "truncated later resume", expected: "PRD-10" },
  ])(
    "uses the child with $produced evidence and the proved opposite fallback",
    async ({ produced, expected }) => {
      const root = await mkdtemp(join(tmpdir(), "attribution-outgoing-"));
      try {
        const childId = "aaaaaaaa-0000-4000-8000-000000000030";
        const parent = new Transcript("parent");
        parent.user("Prepare the exhibit.");
        const launchTime = parent.time;
        parent.call(
          "Agent",
          { prompt: "Build the child display and suggest a theme." },
          JSON.stringify({ agent_id: childId, result: "Use CedarCompass." }),
          12
        );
        parent.create("PRD-10", "Use CedarCompass on the parent display.");

        const child = new Transcript(childId);
        child.time = 3;
        child.user("Build the display and suggest a theme.");
        if (produced === "settled") {
          child.create("PRD-30", "A different display drawing.");
        }
        if (produced === "unverified") {
          child.call(
            "mcp__closedloop__create-document",
            { content: "A display drawing." },
            "{}"
          );
        }
        child.answer("Use CedarCompass.");
        const starts = join(root, "starts");
        if (produced === "truncated later resume") {
          child.time = 1800;
          child.user("Prepare the next unrelated exhibit.");
          await mkdir(starts);
          await writeFile(
            join(starts, "resume.json"),
            JSON.stringify({
              harness: "claude",
              t: at(1800),
              payload: { source: "resume", session_id: childId },
            })
          );
        }
        const tail = produced.startsWith("truncated") ? '{"type":' : "";
        await Promise.all([
          writeFile(join(root, "parent.jsonl"), parent.jsonl()),
          writeFile(join(root, `${childId}.jsonl`), child.jsonl() + tail),
        ]);

        const rows = await Array.fromAsync(
          runCorpus([root], { session: "parent", startDirectory: starts })
        );
        const launch = rows.find(
          (row) => row.request_id === `msg_parent:line:${launchTime}`
        );
        expect(launch?.predicted_destination).toEqual([expected]);
        expect(launch?.allocations[0]?.units).toEqual({ output: 20 });
        if (expected !== Remainder.Unknown) {
          expect(launch?.allocations[0]?.basis).toBe(Basis.Launch);
        }
        expect(rows.at(-1)?.predicted_destination).toEqual(["PRD-10"]);
      } finally {
        await rm(root, { recursive: true });
      }
    }
  );
});

function builtWorker(id: string, slug: string): string {
  const worker = new Transcript(id);
  worker.time = 3;
  worker.user("Prepare the display.");
  worker.create(slug, "A display drawing.");
  return worker.jsonl();
}
