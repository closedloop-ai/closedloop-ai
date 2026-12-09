import { describe, expect, it } from "vitest";
import type { NormalizedToolUse } from "../types";
import {
  applyDiffStatsToolUse,
  applyDiffStatsToolUseState,
  captureDiffStatsReadResult,
  DIFF_STATS_TOOL_HANDLERS,
  DIFF_STATS_TOOL_NAMES,
  type DiffStatsAccumulator,
  isUsableDiffStatsToolInput,
} from "./diff-stats-tool-handlers";
import { parseClaudeTranscript } from "./parse-claude";

function makeAcc(): DiffStatsAccumulator {
  return {
    totalAdded: 0,
    totalRemoved: 0,
    diffFiles: new Set<string>(),
    readContentByPath: new Map<string, string>(),
  };
}

function makeTu(name: string): NormalizedToolUse {
  return { name, timestamp: null };
}

const handlerMap = new Map(DIFF_STATS_TOOL_HANDLERS);

const USER_LINE = JSON.stringify({
  type: "user",
  timestamp: "2026-07-09T12:00:00.000Z",
  cwd: "/workspace/project",
  message: { role: "user", content: "edit the file" },
});

describe("DIFF_STATS_TOOL_HANDLERS — Edit", () => {
  it("computes delta for string old/new and adds path to diffFiles", () => {
    const acc = makeAcc();
    const tu = makeTu("Edit");
    handlerMap.get("Edit")!(acc, tu, {
      file_path: "/repo/src/app.ts",
      old_string: "const x = 1;",
      new_string: "const x = 2;\nconst y = 3;",
    });

    expect(tu.diffDelta).toEqual({ add: 2, del: 1 });
    expect(acc.totalAdded).toBe(2);
    expect(acc.totalRemoved).toBe(1);
    expect(acc.diffFiles.has("/repo/src/app.ts")).toBe(true);
  });

  it("yields a defined delta even when old_string and new_string are absent", () => {
    const acc = makeAcc();
    const tu = makeTu("Edit");
    handlerMap.get("Edit")!(acc, tu, { file_path: "/repo/mod.ts" });

    expect(tu.diffDelta).toBeDefined();
    expect(acc.totalAdded).toBe(tu.diffDelta!.add);
    expect(acc.totalRemoved).toBe(tu.diffDelta!.del);
    expect(acc.diffFiles.has("/repo/mod.ts")).toBe(true);
  });

  it("drops the record whole when file_path is not a string", () => {
    const acc = makeAcc();
    const tu = makeTu("Edit");
    handlerMap.get("Edit")!(acc, tu, {
      old_string: "before",
      new_string: "after",
    });

    expect(tu.diffDelta).toBeUndefined();
    expect(acc.totalAdded).toBe(0);
    expect(acc.totalRemoved).toBe(0);
    expect(acc.diffFiles.size).toBe(0);
  });
});

describe("DIFF_STATS_TOOL_HANDLERS — Write", () => {
  it("counts all lines as added for a fresh file (no prior Read)", () => {
    const acc = makeAcc();
    const tu = makeTu("Write");
    handlerMap.get("Write")!(acc, tu, {
      file_path: "/repo/new.ts",
      content: "line one\nline two\nline three",
    });

    expect(tu.diffDelta).toEqual({ add: 3, del: 0 });
    expect(acc.totalAdded).toBe(3);
    expect(acc.totalRemoved).toBe(0);
    expect(acc.diffFiles.has("/repo/new.ts")).toBe(true);
    expect(acc.readContentByPath.get("/repo/new.ts")).toBe(
      "line one\nline two\nline three"
    );
  });

  it("diffs against a prior Read when the path was read earlier", () => {
    const acc = makeAcc();
    const tu = makeTu("Write");
    acc.readContentByPath.set(
      "/repo/src/index.ts",
      "const a = 1;\nconst b = 2;"
    );

    handlerMap.get("Write")!(acc, tu, {
      file_path: "/repo/src/index.ts",
      content: "const a = 1;\nconst b = 2;\nconst c = 3;",
    });

    expect(tu.diffDelta).toEqual({ add: 1, del: 0 });
    expect(acc.totalAdded).toBe(1);
    expect(acc.totalRemoved).toBe(0);
    expect(acc.diffFiles.has("/repo/src/index.ts")).toBe(true);
  });

  it("drops the record whole when file_path is absent", () => {
    const acc = makeAcc();
    const tu = makeTu("Write");
    handlerMap.get("Write")!(acc, tu, { content: "some\ncontent" });

    expect(acc.totalAdded).toBe(0);
    expect(acc.diffFiles.size).toBe(0);
    expect(acc.readContentByPath.size).toBe(0);
  });

  it("treats absent content as empty string and still adds path to diffFiles", () => {
    const acc = makeAcc();
    const tu = makeTu("Write");
    handlerMap.get("Write")!(acc, tu, { file_path: "/repo/empty.ts" });

    expect(tu.diffDelta).toEqual({ add: 0, del: 0 });
    expect(acc.totalAdded).toBe(0);
    expect(acc.diffFiles.has("/repo/empty.ts")).toBe(true);
    expect(acc.readContentByPath.size).toBe(0);
  });

  it("neither diffs against nor replaces a prior baseline when content is not a string", () => {
    const acc = makeAcc();
    const tu = makeTu("Write");
    acc.readContentByPath.set("/repo/src/app.ts", "a\nb\nc\n");

    handlerMap.get("Write")!(acc, tu, {
      file_path: "/repo/src/app.ts",
      content: 42,
    });

    expect(tu.diffDelta).toEqual({ add: 0, del: 0 });
    expect(acc.readContentByPath.get("/repo/src/app.ts")).toBe("a\nb\nc\n");
  });

  it("still diffs the NEXT real overwrite against the true baseline after a corrupt Write", () => {
    const acc = makeAcc();
    acc.readContentByPath.set("/repo/src/app.ts", "a\nb\nc\n");
    handlerMap.get("Write")!(acc, makeTu("Write"), {
      file_path: "/repo/src/app.ts",
      content: 42,
    });

    const real = makeTu("Write");
    handlerMap.get("Write")!(acc, real, {
      file_path: "/repo/src/app.ts",
      content: "x\ny\n",
    });

    expect(real.diffDelta).toEqual({ add: 2, del: 3 });
    expect(acc.totalRemoved).toBe(3);
    expect(acc.totalAdded).toBe(2);
  });

  it("books zero added lines for empty content on a fresh file (ISS-6764)", () => {
    const acc = makeAcc();
    const tu = makeTu("Write");
    handlerMap.get("Write")!(acc, tu, {
      file_path: "/repo/blank.ts",
      content: "",
    });

    expect(tu.diffDelta).toEqual({ add: 0, del: 0 });
    expect(acc.totalAdded).toBe(0);
    expect(acc.totalRemoved).toBe(0);
    expect(acc.diffFiles.has("/repo/blank.ts")).toBe(true);
    expect(acc.readContentByPath.get("/repo/blank.ts")).toBe("");
  });

  it("counts an empty-content Write the same with and without a prior Read (ISS-6764)", () => {
    const fresh = makeAcc();
    const freshTu = makeTu("Write");
    handlerMap.get("Write")!(fresh, freshTu, {
      file_path: "/repo/blank.ts",
      content: "",
    });

    const afterRead = makeAcc();
    const afterReadTu = makeTu("Write");
    afterRead.readContentByPath.set("/repo/blank.ts", "");
    handlerMap.get("Write")!(afterRead, afterReadTu, {
      file_path: "/repo/blank.ts",
      content: "",
    });

    expect(freshTu.diffDelta).toEqual({ add: 0, del: 0 });
    expect(afterReadTu.diffDelta).toEqual({ add: 0, del: 0 });
    expect(fresh.totalAdded).toBe(afterRead.totalAdded);
  });

  it("still books the deletions when an empty Write truncates a read file", () => {
    const acc = makeAcc();
    const tu = makeTu("Write");
    acc.readContentByPath.set("/repo/app.ts", "a\nb");
    handlerMap.get("Write")!(acc, tu, {
      file_path: "/repo/app.ts",
      content: "",
    });

    expect(tu.diffDelta).toEqual({ add: 0, del: 2 });
    expect(acc.totalRemoved).toBe(2);
  });
});

describe("DIFF_STATS_TOOL_HANDLERS — MultiEdit", () => {
  it("yields zero delta for an empty edits array but still registers the file", () => {
    const acc = makeAcc();
    const tu = makeTu("MultiEdit");
    handlerMap.get("MultiEdit")!(acc, tu, {
      file_path: "/repo/src/mod.ts",
      edits: [],
    });

    expect(tu.diffDelta).toEqual({ add: 0, del: 0 });
    expect(acc.totalAdded).toBe(0);
    expect(acc.totalRemoved).toBe(0);
    expect(acc.diffFiles.has("/repo/src/mod.ts")).toBe(true);
  });

  it("sums line deltas across all edits and counts the file once", () => {
    const acc = makeAcc();
    const tu = makeTu("MultiEdit");
    handlerMap.get("MultiEdit")!(acc, tu, {
      file_path: "/repo/src/utils.ts",
      edits: [
        { old_string: "keep\ndrop", new_string: "keep" },
        { old_string: "old", new_string: "new1\nnew2" },
      ],
    });

    expect(tu.diffDelta).toEqual({ add: 2, del: 2 });
    expect(acc.totalAdded).toBe(2);
    expect(acc.totalRemoved).toBe(2);
    expect(acc.diffFiles.has("/repo/src/utils.ts")).toBe(true);
    expect(acc.diffFiles.size).toBe(1);
  });

  it("falls back to an empty edits array when edits is not an array", () => {
    const acc = makeAcc();
    const tu = makeTu("MultiEdit");
    handlerMap.get("MultiEdit")!(acc, tu, {
      file_path: "/repo/x.ts",
      edits: null,
    });

    expect(tu.diffDelta).toEqual({ add: 0, del: 0 });
    expect(acc.totalAdded).toBe(0);
    expect(acc.totalRemoved).toBe(0);
  });

  it("drops the record whole when file_path is not a string", () => {
    const acc = makeAcc();
    const tu = makeTu("MultiEdit");
    handlerMap.get("MultiEdit")!(acc, tu, {
      edits: [{ old_string: "a", new_string: "b" }],
    });

    expect(acc.diffFiles.size).toBe(0);
    expect(acc.totalAdded).toBe(0);
    expect(acc.totalRemoved).toBe(0);
    expect(tu.diffDelta).toBeUndefined();
  });

  it("treats a non-string new_string as absent, counting the old side as removed", () => {
    const acc = makeAcc();
    const tu = makeTu("MultiEdit");
    handlerMap.get("MultiEdit")!(acc, tu, {
      file_path: "/repo/x.ts",
      edits: [{ old_string: "a\nb", new_string: 123 }],
    });

    expect(tu.diffDelta).toEqual({ add: 0, del: 2 });
    expect(acc.totalRemoved).toBe(2);
    expect(acc.totalAdded).toBe(0);
  });

  it("treats a non-string old_string as absent, counting the new side as added", () => {
    const acc = makeAcc();
    const tu = makeTu("MultiEdit");
    handlerMap.get("MultiEdit")!(acc, tu, {
      file_path: "/repo/x.ts",
      edits: [{ old_string: { was: "an object" }, new_string: "a\nb\nc" }],
    });

    expect(tu.diffDelta).toEqual({ add: 3, del: 0 });
    expect(acc.totalAdded).toBe(3);
    expect(acc.totalRemoved).toBe(0);
  });
});

describe("DIFF_STATS_TOOL_HANDLERS — wiring through parseClaudeTranscript", () => {
  it("populates session.diffStats and tu.diffDelta when Edit is registered (parse-claude.ts:892)", async () => {
    const editLine = JSON.stringify({
      type: "assistant",
      timestamp: "2026-07-09T12:00:01.000Z",
      message: {
        role: "assistant",
        model: "claude-opus-4",
        content: [
          {
            type: "tool_use",
            id: "toolu_e1",
            name: "Edit",
            input: {
              file_path: "/repo/src/app.ts",
              old_string: "const x = 1;",
              new_string: "const x = 2;\nconst y = 3;",
            },
          },
        ],
        usage: {
          input_tokens: 10,
          output_tokens: 5,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
        },
      },
    });

    const session = await parseClaudeTranscript([USER_LINE, editLine], {
      sessionId: "diff-wiring-edit",
    });

    expect(session?.diffStats).not.toBeNull();
    expect(session?.diffStats?.filesChanged).toBe(1);
    expect(session?.diffStats?.linesAdded).toBe(2);
    expect(session?.diffStats?.linesRemoved).toBe(1);

    const editTu = session?.toolUses.find((tu) => tu.name === "Edit");
    expect(editTu?.diffDelta).toEqual({ add: 2, del: 1 });
  });

  it("applies Write handler and uses prior Read as the diff baseline", async () => {
    const readLine = JSON.stringify({
      type: "assistant",
      timestamp: "2026-07-09T12:00:01.000Z",
      message: {
        role: "assistant",
        model: "claude-opus-4",
        content: [
          {
            type: "tool_use",
            id: "toolu_r1",
            name: "Read",
            input: { file_path: "/repo/src/index.ts" },
          },
        ],
        usage: {
          input_tokens: 10,
          output_tokens: 3,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
        },
      },
    });
    const readResultLine = JSON.stringify({
      type: "user",
      timestamp: "2026-07-09T12:00:02.000Z",
      message: {
        role: "user",
        content: [
          {
            type: "tool_result",
            tool_use_id: "toolu_r1",
            content: "1\tconst a = 1;\n2\tconst b = 2;",
          },
        ],
      },
    });
    const writeLine = JSON.stringify({
      type: "assistant",
      timestamp: "2026-07-09T12:00:03.000Z",
      message: {
        role: "assistant",
        model: "claude-opus-4",
        content: [
          {
            type: "tool_use",
            id: "toolu_w1",
            name: "Write",
            input: {
              file_path: "/repo/src/index.ts",
              content: "const a = 1;\nconst b = 2;\nconst c = 3;",
            },
          },
        ],
        usage: {
          input_tokens: 15,
          output_tokens: 5,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
        },
      },
    });

    const session = await parseClaudeTranscript(
      [USER_LINE, readLine, readResultLine, writeLine],
      { sessionId: "diff-wiring-write" }
    );

    expect(session?.diffStats?.linesAdded).toBe(1);
    expect(session?.diffStats?.linesRemoved).toBe(0);
    expect(session?.diffStats?.filesChanged).toBe(1);
  });
});

describe("ISS-6761 — the parent lane gates malformed payloads like the sidecar", () => {
  function writeToolUseLine(input: unknown): string {
    return JSON.stringify({
      type: "assistant",
      timestamp: "2026-07-09T12:00:01.000Z",
      message: {
        role: "assistant",
        model: "claude-opus-4",
        content: [{ type: "tool_use", id: "toolu_w1", name: "Write", input }],
        usage: {
          input_tokens: 10,
          output_tokens: 5,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
        },
      },
    });
  }

  it("books no line and no changed file for a Write whose content is absent", async () => {
    const session = await parseClaudeTranscript(
      [USER_LINE, writeToolUseLine({ file_path: "/repo/empty.ts" })],
      { sessionId: "diff-gate-absent-content" }
    );

    expect(session?.diffStats).toBeNull();
    const writeTu = session?.toolUses.find((tu) => tu.name === "Write");
    expect(writeTu).toBeDefined();
    expect(writeTu?.diffDelta).toBeUndefined();
  });

  it("agrees with the sidecar entry point on a non-string content", async () => {
    const malformed = { file_path: "/repo/a.ts", content: 42 };

    const session = await parseClaudeTranscript(
      [USER_LINE, writeToolUseLine(malformed)],
      { sessionId: "diff-gate-nonstring-content" }
    );
    const acc = makeAcc();
    const countedBySidecarLane = applyDiffStatsToolUse(acc, "Write", malformed);

    expect(countedBySidecarLane).toBe(false);
    expect(acc.diffFiles.size).toBe(0);
    expect(session?.diffStats).toBeNull();
  });

  it("drops only the malformed block — a later well-formed edit still counts", async () => {
    const editLine = JSON.stringify({
      type: "assistant",
      timestamp: "2026-07-09T12:00:02.000Z",
      message: {
        role: "assistant",
        model: "claude-opus-4",
        content: [
          {
            type: "tool_use",
            id: "toolu_e1",
            name: "Edit",
            input: {
              file_path: "/repo/src/app.ts",
              old_string: "const x = 1;",
              new_string: "const x = 2;\nconst y = 3;",
            },
          },
        ],
        usage: {
          input_tokens: 10,
          output_tokens: 5,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
        },
      },
    });

    const session = await parseClaudeTranscript(
      [USER_LINE, writeToolUseLine({ file_path: "/repo/empty.ts" }), editLine],
      { sessionId: "diff-gate-mixed" }
    );

    expect(session?.diffStats).toEqual({
      filesChanged: 1,
      linesAdded: 2,
      linesRemoved: 1,
    });
    expect(session?.toolUses.map((tu) => tu.name)).toEqual(["Write", "Edit"]);
  });

  it("drops a partially corrupt MultiEdit WHOLE, exactly as the sidecar lane does", async () => {
    const malformed = {
      file_path: "/repo/src/mod.ts",
      edits: [
        { old_string: "a", new_string: "a2" },
        { old_string: "b", new_string: "b2" },
        { old_string: 42, new_string: "c2" },
      ],
    };
    const multiEditLine = JSON.stringify({
      type: "assistant",
      timestamp: "2026-07-09T12:00:01.000Z",
      message: {
        role: "assistant",
        model: "claude-opus-4",
        content: [
          {
            type: "tool_use",
            id: "toolu_m1",
            name: "MultiEdit",
            input: malformed,
          },
        ],
        usage: {
          input_tokens: 10,
          output_tokens: 5,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
        },
      },
    });

    const session = await parseClaudeTranscript([USER_LINE, multiEditLine], {
      sessionId: "diff-gate-partial-multiedit",
    });
    const acc = makeAcc();

    expect(applyDiffStatsToolUse(acc, "MultiEdit", malformed)).toBe(false);
    expect(session?.diffStats).toBeNull();
  });

  it("drops an Edit whose new_string is null, losing its well-formed side", async () => {
    const malformed = {
      file_path: "/repo/src/mod.ts",
      old_string: "a\nb",
      new_string: null,
    };
    const editLine = JSON.stringify({
      type: "assistant",
      timestamp: "2026-07-09T12:00:01.000Z",
      message: {
        role: "assistant",
        model: "claude-opus-4",
        content: [
          { type: "tool_use", id: "toolu_e1", name: "Edit", input: malformed },
        ],
        usage: {
          input_tokens: 10,
          output_tokens: 5,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
        },
      },
    });

    const session = await parseClaudeTranscript([USER_LINE, editLine], {
      sessionId: "diff-gate-null-new-string-edit",
    });
    const acc = makeAcc();

    expect(applyDiffStatsToolUse(acc, "Edit", malformed)).toBe(false);
    expect(session?.diffStats).toBeNull();
  });

  it("leaves a tool with no diffStats schema dispatching as before", async () => {
    const skillLine = JSON.stringify({
      type: "assistant",
      timestamp: "2026-07-09T12:00:01.000Z",
      message: {
        role: "assistant",
        model: "claude-opus-4",
        content: [
          {
            type: "tool_use",
            id: "toolu_s1",
            name: "Skill",
            input: { skill: "code-review" },
          },
        ],
        usage: {
          input_tokens: 10,
          output_tokens: 5,
          cache_read_input_tokens: 0,
          cache_creation_input_tokens: 0,
        },
      },
    });

    const session = await parseClaudeTranscript([USER_LINE, skillLine], {
      sessionId: "diff-gate-non-diffstats-tool",
    });

    expect(session?.toolUses.find((tu) => tu.name === "Skill")?.skillName).toBe(
      "code-review"
    );
  });
});

describe("isUsableDiffStatsToolInput", () => {
  it("passes a tool that has no diffStats schema — not-a-diffStats-tool is not unusable", () => {
    expect(isUsableDiffStatsToolInput("Bash", { command: "ls" })).toBe(true);
  });

  it("requires at least one edited side on Edit", () => {
    expect(
      isUsableDiffStatsToolInput("Edit", {
        file_path: "/a.ts",
        old_string: "a",
      })
    ).toBe(true);
    expect(
      isUsableDiffStatsToolInput("Edit", {
        file_path: "/a.ts",
        new_string: "b",
      })
    ).toBe(true);
    expect(isUsableDiffStatsToolInput("Edit", { file_path: "/a.ts" })).toBe(
      false
    );
  });

  it("requires a string content on Write", () => {
    expect(
      isUsableDiffStatsToolInput("Write", { file_path: "/a.ts", content: "" })
    ).toBe(true);
    expect(
      isUsableDiffStatsToolInput("Write", { file_path: "/a.ts", content: 42 })
    ).toBe(false);
    expect(isUsableDiffStatsToolInput("Write", {})).toBe(false);
  });

  it("requires a non-empty edits array with at least one edited side on MultiEdit", () => {
    const path = "/a.ts";
    expect(
      isUsableDiffStatsToolInput("MultiEdit", {
        file_path: path,
        edits: [{ old_string: "a" }],
      })
    ).toBe(true);
    expect(
      isUsableDiffStatsToolInput("MultiEdit", { file_path: path, edits: [] })
    ).toBe(false);
    expect(
      isUsableDiffStatsToolInput("MultiEdit", {
        file_path: path,
        edits: [{}, {}],
      })
    ).toBe(false);
    expect(
      isUsableDiffStatsToolInput("MultiEdit", {
        file_path: path,
        edits: [{}, { new_string: "b" }],
      })
    ).toBe(true);
  });

  it("gates every registered diffStats tool — no handler falls through unschema'd", () => {
    for (const toolName of DIFF_STATS_TOOL_NAMES) {
      expect(isUsableDiffStatsToolInput(toolName, {})).toBe(false);
    }
  });
});

describe("applyDiffStatsToolUse", () => {
  it("applies a valid tool use and reports that it did", () => {
    const acc = makeAcc();
    expect(
      applyDiffStatsToolUse(acc, "Edit", {
        file_path: "/a.ts",
        old_string: "one\ntwo",
        new_string: "one",
      })
    ).toBe(true);
    expect(acc.totalRemoved).toBe(1);
    expect([...acc.diffFiles]).toEqual(["/a.ts"]);
  });

  it("refuses a tool with no diffStats handler, leaving the accumulator untouched", () => {
    const acc = makeAcc();
    expect(applyDiffStatsToolUse(acc, "Bash", { command: "ls" })).toBe(false);
    expect(acc.totalAdded).toBe(0);
    expect(acc.totalRemoved).toBe(0);
    expect(acc.diffFiles.size).toBe(0);
  });

  it("refuses a KNOWN tool whose payload fails its schema", () => {
    const acc = makeAcc();
    expect(applyDiffStatsToolUse(acc, "Write", { file_path: "/a.ts" })).toBe(
      false
    );
    expect(acc.totalAdded).toBe(0);
    expect(acc.diffFiles.size).toBe(0);
  });
});

describe("applyDiffStatsToolUseState", () => {
  it("advances the overwrite baseline while contributing NO lines or files", () => {
    const acc = makeAcc();
    applyDiffStatsToolUseState(acc, "Write", {
      file_path: "/a.ts",
      content: "one\ntwo\nthree",
    });
    expect(acc.totalAdded).toBe(0);
    expect(acc.totalRemoved).toBe(0);
    expect(acc.diffFiles.size).toBe(0);
    expect(acc.readContentByPath.get("/a.ts")).toBe("one\ntwo\nthree");
  });

  it("makes the advanced baseline the diff target for the NEXT write", () => {
    const acc = makeAcc();
    applyDiffStatsToolUseState(acc, "Write", {
      file_path: "/a.ts",
      content: "one\ntwo\nthree",
    });
    applyDiffStatsToolUse(acc, "Write", {
      file_path: "/a.ts",
      content: "one\ntwo",
    });
    expect(acc.totalAdded).toBe(0);
    expect(acc.totalRemoved).toBe(1);
  });

  it("does not advance the baseline for an unknown tool or a corrupt payload", () => {
    const acc = makeAcc();
    applyDiffStatsToolUseState(acc, "Bash", { command: "ls" });
    expect(acc.readContentByPath.size).toBe(0);

    applyDiffStatsToolUseState(acc, "Write", {
      file_path: "/a.ts",
      content: 42,
    });
    expect(acc.readContentByPath.size).toBe(0);
  });
});

describe("captureDiffStatsReadResult", () => {
  it("caches a full read and strips the line-number prefixes", () => {
    const acc = makeAcc();
    captureDiffStatsReadResult(
      acc,
      { file_path: "/a.ts" },
      "  1\tone\n  2\ttwo"
    );
    expect(acc.readContentByPath.get("/a.ts")).toBe("one\ntwo");
  });

  it("refuses a PARTIAL read, which would fabricate deletions", () => {
    const withOffset = makeAcc();
    captureDiffStatsReadResult(
      withOffset,
      { file_path: "/a.ts", offset: 10 },
      "x"
    );
    expect(withOffset.readContentByPath.size).toBe(0);

    const withLimit = makeAcc();
    captureDiffStatsReadResult(
      withLimit,
      { file_path: "/a.ts", limit: 5 },
      "x"
    );
    expect(withLimit.readContentByPath.size).toBe(0);
  });

  it("caches when offset and limit are explicitly null, which is not a partial read", () => {
    const acc = makeAcc();
    captureDiffStatsReadResult(
      acc,
      { file_path: "/a.ts", offset: null, limit: null },
      "one"
    );
    expect(acc.readContentByPath.get("/a.ts")).toBe("one");
  });

  it("ignores a non-string file_path", () => {
    const acc = makeAcc();
    captureDiffStatsReadResult(acc, { file_path: 7 }, "one");
    expect(acc.readContentByPath.size).toBe(0);
  });
});

describe("a pathless record cannot fold into a valid one's totals (ISS-6737)", () => {
  it("counts only the record that names a file", () => {
    const acc = makeAcc();
    handlerMap.get("Edit")!(acc, makeTu("Edit"), {
      file_path: "/real.ts",
      old_string: "a\nb\nc",
      new_string: "a",
    });
    handlerMap.get("Edit")!(acc, makeTu("Edit"), {
      old_string: "x\ny\nz",
      new_string: "x",
    });

    expect(acc.totalRemoved).toBe(2);
    expect(acc.diffFiles.size).toBe(1);
    expect([...acc.diffFiles]).toEqual(["/real.ts"]);
  });

  it("holds for a pathless Write beside a valid one", () => {
    const acc = makeAcc();
    handlerMap.get("Write")!(acc, makeTu("Write"), {
      file_path: "/real.ts",
      content: "one\ntwo",
    });
    handlerMap.get("Write")!(acc, makeTu("Write"), { content: "a\nb\nc\nd" });

    expect(acc.totalAdded).toBe(2);
    expect(acc.diffFiles.size).toBe(1);
  });

  it("refuses a pathless payload at the schema gate on every diff tool", () => {
    expect(
      isUsableDiffStatsToolInput("Edit", { old_string: "a", new_string: "b" })
    ).toBe(false);
    expect(isUsableDiffStatsToolInput("Write", { content: "x" })).toBe(false);
    expect(
      isUsableDiffStatsToolInput("MultiEdit", { edits: [{ old_string: "a" }] })
    ).toBe(false);
  });
});
