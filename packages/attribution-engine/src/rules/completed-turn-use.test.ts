import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { hook, Transcript } from "../../test-fixtures/claude-launch.ts";
import { type IncomingLaunchObservation, runCorpus } from "../corpus.ts";
import { Remainder } from "../recipient.ts";
import { Detector } from "./detectors.ts";

describe("closed worker turns", () => {
  it.each([
    { scenario: "direct close", stop: "end_turn", expected: Remainder.Other },
    { scenario: "paused", stop: "pause_turn", expected: Remainder.Unknown },
    { scenario: "no terminal", expected: Remainder.Unknown },
    {
      scenario: "sibling close",
      stop: "end_turn",
      expected: Remainder.Unknown,
    },
    { scenario: "opaque call", stop: "end_turn", expected: Remainder.Unknown },
    {
      scenario: "mismatched reply",
      stop: "end_turn",
      expected: Remainder.Unknown,
    },
    {
      scenario: "repeated result",
      stop: "end_turn",
      expected: Remainder.Unknown,
    },
    {
      scenario: "unresolved earlier call",
      stop: "end_turn",
      expected: Remainder.Unknown,
    },
    {
      scenario: "earlier result points to another record",
      stop: "end_turn",
      expected: Remainder.Unknown,
    },
  ])(
    "checks a completed Claude turn with $scenario",
    async ({ scenario, stop, expected }) => {
      const dir = await mkdtemp(join(tmpdir(), "attribution-completed-turn-"));
      const starts = join(dir, "starts");
      try {
        await mkdir(starts);
        const parent = new Transcript("parent");
        if (
          scenario === "unresolved earlier call" ||
          scenario === "earlier result points to another record"
        ) {
          parent.user("Save the old display.");
          const earlier = parent.begin("mcp__closedloop__create-document", {
            content: "Old display",
          });
          if (scenario === "earlier result points to another record") {
            parent.previous = "unrelated-record";
            parent.result(earlier, "Tool did not make a change.");
          }
        }
        parent.user("Review the display.");
        const beforeLaunch = parent.previous;
        const launchStart = parent.time;
        const launch = parent.begin("Bash", {
          command: "claude -p 'review the display'",
        });
        parent.time += 5;
        const report = "The display has been reviewed.";
        parent.result(launch, report);
        if (scenario === "repeated result") {
          parent.result(launch, report);
        }
        if (scenario === "sibling close") {
          parent.previous = beforeLaunch;
        }
        if (scenario === "opaque call") {
          parent.call("Bash", { command: "./sync-display" }, "Finished");
        }
        parent.answer("The worker finished the review.", stop);
        const child = new Transcript("child");
        const childStart = launchStart + 1;
        child.time = childStart;
        child.user("Review the display.");
        child.call(
          "mcp__closedloop__create-document",
          { content: "Proposed display" },
          "Error: Tool did not make a change",
          1,
          { isError: true }
        );
        child.answer(
          scenario === "mismatched reply" ? "Nothing was changed." : report
        );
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
        for (const detector of [undefined, Detector.CompletedTurnUse]) {
          const observations: IncomingLaunchObservation[] = [];
          const output = await Array.fromAsync(
            runCorpus([dir], {
              detectors: detector ? [detector] : [],
              onIncomingLaunch: (observation) => observations.push(observation),
              startDirectory: starts,
            })
          );
          const destination = detector ? expected : Remainder.Unknown;
          expect(observations).toHaveLength(1);
          expect(
            observations[0]?.decisions.map(({ recipient }) => recipient.kind)
          ).toEqual([destination]);
          expect(
            output.find(
              ({ request_id: request }) =>
                request === `msg_parent:line:${launchStart}`
            )?.predicted_destination
          ).toEqual([Remainder.Unknown]);
        }
      } finally {
        await rm(dir, { recursive: true });
      }
    }
  );
});
