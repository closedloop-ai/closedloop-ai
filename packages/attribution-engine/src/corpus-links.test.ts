import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { hook, Transcript } from "../test-fixtures/claude-launch.ts";
import { type IncomingLaunchObservation, runCorpus } from "./corpus.ts";
import { Remainder } from "./recipient.ts";

describe("physical worker reply identity", () => {
  const reply = "Use OrchidClock as the display label.";
  it.each([
    {
      firstReply: reply,
      secondReply: reply,
      expected: [Remainder.Unknown, Remainder.Unknown],
    },
    {
      firstReply: reply,
      secondReply: "Use PineGlass.",
      expected: ["PRD-92", Remainder.Unknown],
    },
    {
      firstReply: "Use PineGlass.",
      secondReply: reply,
      expected: [Remainder.Unknown, "PRD-92"],
    },
  ])(
    "checks worker replies $firstReply and $secondReply",
    async ({ firstReply, secondReply, expected }) => {
      const dir = await mkdtemp(join(tmpdir(), "attribution-worker-origin-"));
      const starts = join(dir, "starts");
      try {
        await mkdir(starts);
        const parent = new Transcript("parent");
        parent.user("Suggest a display label.");
        const start = parent.time + 1;
        parent.call(
          "Bash",
          { command: "claude -p 'choose a display label'" },
          reply,
          5
        );
        parent.create("PRD-92", reply, reply);
        await Promise.all([
          writeFile(join(dir, "parent.jsonl"), parent.jsonl()),
          writeFile(
            join(starts, "parent.json"),
            JSON.stringify(hook("parent", 0, 10, []))
          ),
          worker(dir, starts, "first", 20, start, firstReply),
          worker(dir, starts, "second", 30, start, secondReply),
        ]);
        const observations: IncomingLaunchObservation[] = [];
        await Array.fromAsync(
          runCorpus([dir], {
            onIncomingLaunch: (observation) => observations.push(observation),
            startDirectory: starts,
          })
        );
        expect(observations).toHaveLength(2);
        const outcomes = new Map(
          observations.map(({ sessionId, decisions }) => [
            sessionId,
            decisions.map(({ recipient }) =>
              "id" in recipient ? recipient.id : recipient.kind
            ),
          ])
        );
        expect(outcomes.get("first")).toEqual([expected[0]]);
        expect(outcomes.get("second")).toEqual([expected[1]]);
      } finally {
        await rm(dir, { recursive: true });
      }
    }
  );
});

async function worker(
  dir: string,
  starts: string,
  id: string,
  pid: number,
  start: number,
  reply: string
): Promise<void> {
  const trace = new Transcript(id);
  trace.time = start;
  trace.user("Choose a display label.");
  trace.answer(reply);
  await Promise.all([
    writeFile(join(dir, `${id}.jsonl`), trace.jsonl()),
    writeFile(
      join(starts, `${id}.json`),
      JSON.stringify(hook(id, start, pid, [{ pid: 10, start: 100 }]))
    ),
  ]);
}
