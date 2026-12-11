import { describe, expect, it, vi } from "vitest";
import { Transcript } from "../test-fixtures/claude-launch.ts";
import { ArtifactKind } from "./evidence-terms.ts";
import { NodeKind } from "./graph-model.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";
import { SegmentTape } from "./segment-tape.ts";

vi.mock(import("./ledger-scope.ts"), async (load) => {
  const actual = await load();
  const ledgerScope = actual.LedgerScope.M13TruncatedHead;
  return {
    ...actual,
    ledgerScope,
    receiptFeatures: actual.featuresForScope(ledgerScope),
  };
});

describe("PR head stated in a truncated result", () => {
  it("reads the head when the name and the number are whole in the visible text", async () => {
    const heads = await headsOf(
      view(
        `{"body":"Long text${cut}Date":"2026-07-31","headRefName":"${head}","isDraft":false,"number":${pr},"title":"Fix"}`
      )
    );
    expect(heads).toEqual([
      {
        pull: { kind: ArtifactKind.PullRequest, id: String(pr), repo },
        branch: head,
      },
    ]);
  });

  it("refuses a head name the truncation cut", async () => {
    const heads = await headsOf(
      view(
        `{"body":"Long text","headRefName":"fix/iss-45${cut}Oid":"ed97ee2d","isDraft":false,"number":${pr},"title":"Fix"}`
      )
    );
    expect(heads).toBeUndefined();
  });

  it("refuses two different heads", async () => {
    const heads = await headsOf(
      view(
        `{"headRefName":"${head}","body":"a${cut}Date":"2026-07-31","headRefName":"fix/other","number":${pr}}`
      )
    );
    expect(heads).toBeUndefined();
  });

  it("refuses a visible number that differs from the PR the command named", async () => {
    const heads = await headsOf(
      view(
        `{"body":"Long text${cut}Date":"2026-07-31","headRefName":"${head}","number":4128,"title":"Fix"}`
      )
    );
    expect(heads).toBeUndefined();
  });
});

const repo = "org/repo";
const pr = 4127;
const head = "fix/iss-4543-sync";
const cut = "…601 tokens truncated…";

function view(output: string): Transcript {
  const capture = new Transcript("truncated", 20, "/synthetic/repo");
  capture.user("Review the PR.");
  capture.call(
    "Bash",
    {
      command: `gh pr view https://github.com/${repo}/pull/${pr} --json number,headRefName,body,title,isDraft`,
    },
    output
  );
  capture.answer("Read.", "end_turn");
  return capture;
}

async function headsOf(capture: Transcript) {
  const rows = capture.jsonl().trim().split("\n");
  const segmentTape = new SegmentTape();
  const graph = await buildFlow(
    readLines(rows, { harness: Harness.Claude, segmentTape }),
    Harness.Claude
  );
  return graph.nodes.find(
    ({ kind, tool }) => kind === NodeKind.Call && tool === "Bash"
  )?.pullHeads;
}
