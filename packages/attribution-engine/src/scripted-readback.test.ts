import { describe, expect, it } from "vitest";
import { Transcript } from "../test-fixtures/claude-launch.ts";
import { allocationTotals, attribute } from "./attribution.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";
import { Remainder } from "./recipient.ts";
import { SegmentTape } from "./segment-tape.ts";

describe("independent readback from the paying capture", () => {
  it.each([
    { form: "script", outcome: "verified" },
    { form: "typed", outcome: "verified" },
    { form: "script", outcome: "unchanged" },
    { form: "script", outcome: "different target" },
    { form: "script", outcome: "different content" },
    { form: "script", outcome: "different version" },
    { form: "script", outcome: "different origin" },
    { form: "script", outcome: "denied" },
    { form: "script", outcome: "competing write" },
  ])(
    "binds $form write only after $outcome readback",
    async ({ form, outcome }) => {
      const c = new Transcript("scripted-write", 6, "/synthetic/repository");
      c.user("Apply the caption revision and read it back.");
      c.call(
        "get_document",
        { slug },
        JSON.stringify({ document: state(id, slug, 1, "Old label") })
      );
      if (form === "typed") {
        c.call(
          "mcp__closedloop__update-document",
          { documentId: id, content: "New label" },
          JSON.stringify({ id, success: true })
        );
      } else {
        c.call(
          "Bash",
          {
            command: `curl -fsS -X POST '${url}/versions' -H 'Content-Type: application/json' -d '{"content":"New label"}' | jq '{id:.data.id, latestVersion:.data.latestVersion}'`,
          },
          outcome === "denied"
            ? "Permission denied"
            : JSON.stringify({ id, latestVersion: 2 })
        );
      }
      const before = await replay(c);
      expect(before.rows[1]?.allocations).toMatchObject([
        { recipient: { kind: Remainder.Unknown }, units: { output: 6 } },
      ]);
      if (outcome === "competing write") {
        c.begin("mcp__closedloop__update-document", {
          documentId: id,
          content: "Another label",
        });
      }
      const actual = outcome === "different target" ? other : id;
      const latest =
        outcome === "unchanged"
          ? 1
          : 2 + Number(outcome === "different version");
      const content =
        outcome === "unchanged" || outcome === "different content"
          ? "Old label"
          : "New label";
      const read = state(
        actual,
        actual === id ? slug : "PLN-13",
        latest,
        content
      );
      if (form === "typed") {
        c.call(
          "get_document",
          { documentId: actual },
          JSON.stringify({ document: read })
        );
      } else {
        const host =
          outcome === "different origin"
            ? "other.example"
            : "workspace.example";
        c.call(
          "Bash",
          { command: `curl https://${host}/documents/${actual}` },
          JSON.stringify({ success: true, data: read })
        );
      }
      const after = await replay(c);
      expect(after.rows[1]?.request.id).toBe(before.rows[1]?.request.id);
      expect(after.rows[1]?.allocations).toMatchObject([
        {
          recipient:
            outcome === "verified"
              ? { kind: ArtifactKind.Document, id: slug }
              : { kind: Remainder.Unknown },
          units: { output: 6 },
        },
      ]);
      expect(allocationTotals(after.rows)).toEqual(after.totals);
    }
  );
});

async function replay(capture: Transcript) {
  const tape = new SegmentTape();
  const graph = await buildFlow(
    readLines(capture.jsonl().trim().split("\n"), { segmentTape: tape }),
    Harness.Claude
  );
  graph.segments = tape.finish();
  return attribute(graph);
}

function state(
  documentId: string,
  artifactSlug: string,
  version: number,
  content: string
) {
  return {
    id: documentId,
    slug: artifactSlug,
    latestVersion: version,
    versionContent: content,
  };
}

const slug = "PLN-12";
const id = "a0000000-0000-4000-8000-000000000001";
const other = "b0000000-0000-4000-8000-000000000002";
const url = `https://workspace.example/documents/${id}`;
