import { describe, expect, it } from "vitest";
import {
  type CodexDiffAccumulator,
  extractDiffFilePaths,
  mergeDiffDelta,
} from "./codex-diff-stats";
import { parseCodexRollout } from "./parse-codex";

function patch(filePath: string, added: string[], removed: string[]): string {
  const body = [
    ...removed.map((line) => `-${line}`),
    ...added.map((line) => `+${line}`),
  ].join("\n");
  return `*** Begin Patch\n*** Update File: ${filePath}\n@@\n${body}\n*** End Patch\n`;
}

function applyPatchLine(callId: string, ts: string, input: string): string {
  return JSON.stringify({
    type: "response_item",
    timestamp: ts,
    payload: {
      type: "custom_tool_call",
      status: "completed",
      call_id: callId,
      name: "apply_patch",
      input,
    },
  });
}

const META_LINES = [
  JSON.stringify({
    type: "session_meta",
    timestamp: "2026-07-29T12:00:00.000Z",
    payload: { cwd: "/workspace/proj", cli_version: "1.2.3" },
  }),
  JSON.stringify({
    type: "turn_context",
    timestamp: "2026-07-29T12:00:00.500Z",
    payload: { model: "gpt-5-codex" },
  }),
];

describe("extractDiffFilePaths", () => {
  it("extracts the path from a Codex Update/Add/Delete File header", () => {
    expect(
      extractDiffFilePaths(
        "*** Begin Patch\n*** Update File: src/a.ts\n@@\n-old\n+new\n*** End Patch\n"
      )
    ).toEqual(["src/a.ts"]);
    expect(extractDiffFilePaths("*** Add File: src/new.ts\n+hello\n")).toEqual([
      "src/new.ts",
    ]);
    expect(extractDiffFilePaths("*** Delete File: src/gone.ts\n")).toEqual([
      "src/gone.ts",
    ]);
  });

  it("matches Codex + unified headers in a CRLF (Windows) patch", () => {
    expect(
      extractDiffFilePaths(
        "*** Begin Patch\r\n*** Update File: src/a.ts\r\n@@\r\n-old\r\n+new\r\n*** End Patch\r\n"
      )
    ).toEqual(["src/a.ts"]);
    expect(
      extractDiffFilePaths(
        "--- a/src/b.ts\r\n+++ b/src/b.ts\r\n-old\r\n+new\r\n"
      )
    ).toEqual(["src/b.ts"]);
  });

  it("normalizes a unified-diff header pair to the prefix-stripped path", () => {
    expect(
      extractDiffFilePaths("--- a/src/a.ts\n+++ b/src/a.ts\n-old\n+new\n")
    ).toEqual(["src/a.ts"]);
  });

  it("gives a Codex envelope and a unified diff for the same file one identity", () => {
    const acc: CodexDiffAccumulator = {
      diffStats: null,
      diffFiles: new Set<string>(),
    };
    mergeDiffDelta(acc, "*** Update File: src/a.ts\n@@\n+x\n");
    mergeDiffDelta(acc, "--- a/src/a.ts\n+++ b/src/a.ts\n-old\n+new\n");
    expect(acc.diffStats?.filesChanged).toBe(1);
  });

  it("keeps added files distinct despite the shared /dev/null old header", () => {
    expect(
      extractDiffFilePaths(
        "--- /dev/null\n+++ b/src/new1.ts\n+a\n--- /dev/null\n+++ b/src/new2.ts\n+b\n"
      )
    ).toEqual(["src/new1.ts", "src/new2.ts"]);
  });

  it("uses the old side when a delete's new header is /dev/null", () => {
    expect(
      extractDiffFilePaths("--- a/src/gone.ts\n+++ /dev/null\n-bye\n")
    ).toEqual(["src/gone.ts"]);
  });

  it("returns one entry per header occurrence (dedup is the caller's job)", () => {
    expect(
      extractDiffFilePaths(
        "*** Update File: src/a.ts\n@@\n+x\n*** Update File: src/a.ts\n@@\n+y\n"
      )
    ).toEqual(["src/a.ts", "src/a.ts"]);
  });

  it("returns no paths for a patch with no recognized header", () => {
    expect(extractDiffFilePaths("@@\n+just a line\n")).toEqual([]);
  });
});

describe("mergeDiffDelta", () => {
  it("dedups filesChanged by path across patches while lines sum", () => {
    const acc: CodexDiffAccumulator = {
      diffStats: null,
      diffFiles: new Set<string>(),
    };
    mergeDiffDelta(acc, patch("src/a.ts", ["one", "two"], ["gone"]));
    mergeDiffDelta(acc, patch("src/a.ts", ["three"], []));
    mergeDiffDelta(acc, patch("src/b.ts", ["four"], ["bye"]));

    expect(acc.diffStats).toEqual({
      filesChanged: 2,
      linesAdded: 4,
      linesRemoved: 2,
    });
  });

  it("returns the per-patch delta for tu.diffDelta stamping", () => {
    const acc: CodexDiffAccumulator = {
      diffStats: null,
      diffFiles: new Set<string>(),
    };
    expect(mergeDiffDelta(acc, patch("src/a.ts", ["x", "y"], ["z"]))).toEqual({
      add: 2,
      del: 1,
    });
  });
});

describe("normalizeUnifiedHeaderPath — edge cases", () => {
  it("strips a trailing tab-timestamp from a unified diff header", () => {
    expect(
      extractDiffFilePaths(
        "--- a/src/a.ts\t2026-08-01 10:00:00\n+++ b/src/a.ts\t2026-08-01 10:00:01\n"
      )
    ).toEqual(["src/a.ts"]);
  });

  it("skips a Codex header whose path is blank after trimming (pure whitespace)", () => {
    const onlyWhitespace = "*** Update File:    \n@@\n+x\n";
    expect(extractDiffFilePaths(onlyWhitespace)).toEqual([]);
  });

  it("produces no paths when both old and new unified headers normalize to null (/dev/null pair)", () => {
    expect(extractDiffFilePaths("--- /dev/null\n+++ /dev/null\n+x\n")).toEqual(
      []
    );
  });
});

describe("parseCodexRollout diffStats (FEA-3943 regression)", () => {
  it("counts a file edited across multiple apply_patch events once", async () => {
    const lines = [
      ...META_LINES,
      applyPatchLine(
        "call_1",
        "2026-07-29T12:00:01.000Z",
        patch("src/same.ts", ["a", "b"], ["x"])
      ),
      applyPatchLine(
        "call_2",
        "2026-07-29T12:00:02.000Z",
        patch("src/same.ts", ["c"], [])
      ),
      applyPatchLine(
        "call_3",
        "2026-07-29T12:00:03.000Z",
        patch("src/other.ts", ["d"], ["y"])
      ),
    ];

    const session = await parseCodexRollout(lines, { sessionId: "codex-df" });

    expect(session?.diffStats).toEqual({
      filesChanged: 2,
      linesAdded: 4,
      linesRemoved: 2,
    });
  });
});
