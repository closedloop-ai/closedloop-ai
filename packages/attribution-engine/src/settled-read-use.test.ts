import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { Transcript } from "../test-fixtures/claude-launch.ts";
import { runCorpus } from "./corpus.ts";
import { Basis, Reason, Remainder } from "./recipient.ts";
import { Detector } from "./rules/detectors.ts";

describe("exact read supplied to a settled version", () => {
  it.each([
    { variant: "matched", enabled: true, expected: "PRD-71" },
    { variant: "numbered display", enabled: true, expected: "PRD-71" },
    { variant: "matched", enabled: false, expected: Remainder.Unknown },
    {
      variant: "saved whitespace changed",
      enabled: true,
      expected: Remainder.Unknown,
    },
    {
      variant: "different destination",
      enabled: true,
      expected: Remainder.Unknown,
    },
    { variant: "range returned", enabled: true, expected: Remainder.Unknown },
    { variant: "different file", enabled: true, expected: Remainder.Unknown },
    {
      variant: "conflicting display",
      enabled: true,
      expected: Remainder.Unknown,
    },
    {
      variant: "same body read twice",
      enabled: true,
      expected: Remainder.Unknown,
    },
    {
      variant: "unrelated tool activity",
      enabled: true,
      expected: Remainder.Unknown,
    },
    { variant: "new prompt", enabled: true, expected: Remainder.Unknown },
    {
      variant: "read on sibling ancestry",
      enabled: true,
      expected: Remainder.Unknown,
    },
    {
      variant: "save on sibling ancestry",
      enabled: true,
      expected: Remainder.Unknown,
    },
    {
      variant: "unacknowledged write",
      enabled: true,
      expected: Remainder.Unknown,
    },
  ])(
    "rules on $variant with the switch set to $enabled",
    async ({ variant, enabled, expected }) => {
      const dir = await mkdtemp(join(tmpdir(), "attribution-read-use-"));
      try {
        const input = join(dir, "report-draft.jsonl");
        const capture = new Transcript(
          "report-draft",
          40,
          "/synthetic/project"
        );
        capture.user("Prepare the draft.");
        const branch = capture.previous;
        capture.create("PRD-71", "An earlier draft.", "An earlier draft.");
        const settled = capture.previous;
        if (variant === "read on sibling ancestry") {
          capture.previous = branch;
        }
        const request = `msg_report-draft:line:${capture.time}`;
        addRead(capture, variant);
        if (variant === "same body read twice") {
          addRead(capture, variant);
        }
        if (variant === "unrelated tool activity") {
          capture.call(
            "Bash",
            { command: "inspect displaying fixtures" },
            "Done"
          );
        }
        if (variant === "new prompt") {
          capture.user("Please consider another task.");
        }
        if (variant === "save on sibling ancestry") {
          capture.previous = settled;
        }
        addSettledWrite(capture, variant);
        await writeFile(input, capture.jsonl());
        const detectors = enabled ? [Detector.SettledReadUse] : [];
        const results = await Array.fromAsync(
          runCorpus([input], { detectors })
        );
        const actual = results.find(({ request_id }) => request_id === request);
        expect(actual?.predicted_destination).toEqual([expected]);
        expect(actual?.allocations[0]?.units).toEqual({ output: 40 });
        if (expected !== Remainder.Unknown) {
          expect(actual?.allocations[0]).toMatchObject({
            basis: Basis.Trace,
            cardAdmitted: false,
            reason: Reason.TracedUse,
          });
        }
      } finally {
        await rm(dir, { recursive: true });
      }
    }
  );
});

function addRead(capture: Transcript, variant: string): void {
  let displayed = body;
  if (variant === "numbered display") {
    displayed = `     1→${body}`;
  } else if (variant === "conflicting display") {
    displayed = "     1→independent content";
  }
  capture.call("Read", { file_path: "draft.md" }, displayed, 1, {
    type: "text",
    file: {
      content: body,
      filePath: variant === "different file" ? "elsewhere.md" : "draft.md",
      numLines: 1,
      startLine: 1,
      totalLines: variant === "range returned" ? 2 : 1,
    },
  });
}

function addSettledWrite(capture: Transcript, variant: string): void {
  const other = variant === "different destination";
  const id = other
    ? "aaaaaaaa-0000-4000-8000-000000000072"
    : "aaaaaaaa-0000-4000-8000-000000000071";
  const saved = variant === "saved whitespace changed" ? ` ${body}` : body;
  capture.call(
    "mcp__closedloop__update-document",
    { documentId: id, content: body },
    JSON.stringify({
      slug: other ? "PRD-72" : "PRD-71",
      id,
      changed: variant !== "unacknowledged write",
      latestVersion: 2,
      versionContent: saved,
    })
  );
}

const body =
  "inspect the options for the display and confirm which data is presented at each stage of this exercise, then record the final sequence of test steps for the reviewer";
