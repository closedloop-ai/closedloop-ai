import { describe, expect, it } from "vitest";
import { Transcript } from "../test-fixtures/claude-launch.ts";
import { attribute } from "./attribution.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";
import { Remainder } from "./recipient.ts";
import { SegmentTape } from "./segment-tape.ts";

describe("verified deletions in the paying transcript", () => {
  it.each([
    { mode: "api", kind: ArtifactKind.Document, id: "PLN-12" },
    { mode: "document", kind: ArtifactKind.Document, id: "PLN-12" },
    { mode: "issue", kind: ArtifactKind.Issue, id: "ISS-12" },
  ])("charges an exact successful $mode delete", async ({ mode, kind, id }) => {
    const result = await replay(mode, id, {
      deleted: true,
      operationReceipt: {
        operationKind: "delete",
        outcome: "committed",
        operationId: "clop_deleted",
        targetSlug: id,
      },
    });
    expect(result.rows[0]?.allocations).toMatchObject([
      { recipient: { kind, id }, units: { output: 6 } },
    ]);
  });

  it.each([
    { deleted: false },
    {},
    {
      deleted: true,
      operationReceipt: {
        operationKind: "delete",
        outcome: "committed",
        operationId: "clop_other",
        targetSlug: "PLN-99",
      },
    },
    {
      deleted: true,
      operationReceipt: {
        operationKind: "delete",
        outcome: "rejected",
        operationId: "clop_refused",
        targetSlug: "PLN-12",
      },
    },
  ])(
    "abstains when the delete effect is absent, refused or mismatched: %j",
    async (value) => {
      const result = await replay("api", "PLN-12", value);
      expect(result.rows[0]?.allocations).toMatchObject([
        { recipient: { kind: Remainder.Unknown }, units: { output: 6 } },
      ]);
    }
  );
});

async function replay(
  mode: string,
  slug: string,
  fields: Record<string, unknown>
) {
  const capture = new Transcript("verified-delete", 6, "/synthetic/repo");
  capture.user("Delete the obsolete artifact.");
  if (mode === "api") {
    capture.call(
      "Bash",
      {
        command: `curl -fsS -X DELETE https://workspace.example/documents/${slug}`,
      },
      JSON.stringify({ success: true, data: fields })
    );
  } else {
    capture.call(
      `mcp__closedloop__delete-${mode}`,
      { slug },
      JSON.stringify({ slug, ...fields })
    );
  }
  const tape = new SegmentTape();
  const graph = await buildFlow(
    readLines(capture.jsonl().trim().split("\n"), { segmentTape: tape }),
    Harness.Claude
  );
  graph.segments = tape.finish();
  return attribute(graph);
}
