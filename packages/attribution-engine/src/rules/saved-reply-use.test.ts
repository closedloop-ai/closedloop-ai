import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { hook, Transcript } from "../../test-fixtures/claude-launch.ts";
import { type IncomingLaunchObservation, runCorpus } from "../corpus.ts";
import { Remainder } from "../recipient.ts";
import { Detector } from "./detectors.ts";

describe("whole worker replies saved in two documents", () => {
  it.each([
    {
      scenario: "two exact bodies",
      baseline: [],
      enabled: ["PRD-92", "PRD-12"],
    },
    { scenario: "one server omits its saved body", baseline: [], enabled: [] },
    {
      scenario: "one server changes its saved body",
      baseline: [],
      enabled: [],
    },
    { scenario: "only the names match", baseline: [], enabled: [] },
    { scenario: "three documents", baseline: [], enabled: [] },
    {
      scenario: "a sibling branch saves one",
      baseline: ["PRD-92"],
      enabled: ["PRD-92"],
    },
    {
      scenario: "initial request already contains the reply",
      baseline: [],
      enabled: [],
    },
    {
      scenario: "read provides an independent copy",
      baseline: ["PRD-92"],
      enabled: ["PRD-92"],
    },
    { scenario: "worker stdout does not match", baseline: [], enabled: [] },
    { scenario: "an unresolved competing write", baseline: [], enabled: [] },
    { scenario: "an opaque call follows the reply", baseline: [], enabled: [] },
    { scenario: "a capture gap follows the saves", baseline: [], enabled: [] },
    {
      scenario: "two workers could have supplied the reply",
      baseline: [],
      enabled: [],
    },
  ])("checks $scenario", async ({ scenario, baseline, enabled }) => {
    const dir = await mkdtemp(join(tmpdir(), "attribution-whole-reply-"));
    const starts = join(dir, "starts");
    try {
      await mkdir(starts);
      const parent = new Transcript("parent");
      const reply = "Use OrchidClock on the exhibition placard.";
      parent.user(
        scenario === "initial request already contains the reply"
          ? reply
          : "Suggest a label for the exhibition."
      );
      const beforeLaunch = parent.previous;
      const launchedAt = parent.time;
      parent.call("Bash", { command: "claude -p 'suggest a label'" }, reply, 5);
      const first =
        scenario === "only the names match"
          ? "Use OrchidClock on the invitation."
          : reply;
      parent.create("PRD-92", first, first);
      if (scenario === "a sibling branch saves one") {
        parent.previous = beforeLaunch;
      }
      if (scenario === "read provides an independent copy") {
        parent.call("Read", { file_path: "/synthetic/display.txt" }, reply);
      }
      if (scenario === "an opaque call follows the reply") {
        parent.call("Bash", { command: "./sync-display" }, "Finished");
      }
      let saved =
        scenario === "only the names match"
          ? "Use OrchidClock on the tickets."
          : reply;
      if (scenario === "one server omits its saved body") {
        saved = "";
      }
      if (scenario === "one server changes its saved body") {
        saved = "Use OrchidClock on the invitation.";
      }
      parent.create(
        "PRD-12",
        scenario === "only the names match" ? saved : reply,
        saved || undefined
      );
      if (scenario === "three documents") {
        parent.create("PRD-55", reply, reply);
      }
      if (scenario === "an unresolved competing write") {
        parent.begin("mcp__closedloop__create-document", { content: reply });
      }
      const child = new Transcript("child");
      const childStart = launchedAt + 1;
      child.time = childStart;
      child.user("Suggest a label for the exhibition.");
      child.answer(
        scenario === "worker stdout does not match" ? "Use PineGlass." : reply
      );
      await Promise.all([
        writeFile(
          join(dir, "parent.jsonl"),
          scenario === "a capture gap follows the saves"
            ? `${parent.jsonl()}{"partial":\n`
            : parent.jsonl()
        ),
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
      const ambiguous =
        scenario === "two workers could have supplied the reply";
      if (ambiguous) {
        const peer = new Transcript("peer");
        peer.time = childStart;
        peer.user("Suggest a label for the exhibition.");
        peer.answer(reply);
        await Promise.all([
          writeFile(join(dir, "peer.jsonl"), peer.jsonl()),
          writeFile(
            join(starts, "peer.json"),
            JSON.stringify(
              hook("peer", childStart, 30, [{ pid: 10, start: 100 }])
            )
          ),
        ]);
      }
      for (const [detectors, expected] of [
        { detectors: [], expected: baseline },
        { detectors: [Detector.SavedReplyUse], expected: enabled },
      ].map(({ detectors, expected }) => [detectors, expected] as const)) {
        const observations: IncomingLaunchObservation[] = [];
        await Array.fromAsync(
          runCorpus([dir], {
            detectors,
            onIncomingLaunch: (observation) => observations.push(observation),
            startDirectory: starts,
          })
        );
        expect(observations).toHaveLength(ambiguous ? 2 : 1);
        for (const observation of observations) {
          expect(
            observation.decisions.map(({ recipient, weight }) => ({
              id: "id" in recipient ? recipient.id : recipient.kind,
              weight,
            }))
          ).toEqual(
            expected.length
              ? expected.map((id) => ({ id, weight: 1 / expected.length }))
              : [{ id: Remainder.Unknown, weight: 1 }]
          );
        }
      }
    } finally {
      await rm(dir, { recursive: true });
    }
  });
});
