import { describe, expect, it } from "vitest";
import { Transcript } from "../test-fixtures/claude-launch.ts";
import { attribute } from "./attribution.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { type ExternalWrite, externalBranch } from "./external-writes.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";
import { SegmentTape } from "./segment-tape.ts";

describe("writes from other local sessions", () => {
  const branch = { kind: ArtifactKind.Branch, id: "feature/display" };
  const write = (worktree: string, id = branch.id): ExternalWrite => ({
    branch: { kind: ArtifactKind.Branch, id },
    worktree,
    time: "2026-10-19T23:00:00.000Z",
    session: "other-session",
  });

  it("names the one branch written from exactly this directory", () => {
    expect(externalBranch([write("/w")], "/w")).toEqual({
      branch,
      last: "2026-10-19T23:00:00.000Z",
    });
    expect(externalBranch([write("/w")], "/w/sub")).toBeUndefined();
    expect(
      externalBranch([write("/w"), write("/w", "other")], "/w")
    ).toBeUndefined();
    expect(externalBranch([], "/w")).toBeUndefined();
  });

  it("leaves the result byte-identical when the input is absent, empty or names no directory of the capture", async () => {
    const graph = await editGraph();
    const absent = JSON.stringify(attribute(graph));
    expect(JSON.stringify(attribute(graph, { externalWrites: [] }))).toBe(
      absent
    );
    expect(
      JSON.stringify(
        attribute(graph, { externalWrites: [write("/elsewhere")] })
      )
    ).toBe(absent);
  });

  it("pays work in that worktree to the branch another session pushed from it", async () => {
    const graph = await editGraph();
    const result = attribute(graph, {
      externalWrites: [write("/synthetic/repo")],
    });
    expect(
      result.rows.flatMap(({ allocations }) =>
        allocations.map(({ recipient }) => recipient)
      )
    ).toContainEqual(branch);
  });
});

async function editGraph() {
  const capture = new Transcript("external", 20, "/synthetic/repo");
  capture.user("Keep going on the display.");
  capture.call(
    "Edit",
    {
      file_path: "/synthetic/repo/display.ts",
      old_string: "a",
      new_string: "b",
    },
    "The file /synthetic/repo/display.ts has been updated."
  );
  const tape = new SegmentTape();
  const graph = await buildFlow(
    readLines(capture.jsonl().trim().split("\n"), { segmentTape: tape }),
    Harness.Claude
  );
  graph.segments = tape.finish();
  return graph;
}
