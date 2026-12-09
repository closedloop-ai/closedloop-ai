import { ToolResultState } from "@repo/api/src/types/operation-claims";
import { describe, expect, it } from "vitest";
import type { NormalizedToolUse } from "../harness/types";
import {
  commitListing,
  fileWritePaths,
  GitWriteAction,
  RepositoryActivityKind,
  repositoryActivity,
} from "./repository-write-claims";

function tool(extra: Partial<NormalizedToolUse>): NormalizedToolUse {
  return {
    name: "Bash",
    timestamp: "2026-10-20T12:00:00.000Z",
    input: {},
    output: "",
    ...extra,
  };
}

describe("fileWritePaths", () => {
  it("reads the one path a Write, Edit or NotebookEdit names, and every path a patch names", () => {
    expect(
      fileWritePaths(tool({ name: "Write", input: { file_path: "/r/a.ts" } }))
    ).toEqual(["/r/a.ts"]);
    expect(
      fileWritePaths(tool({ name: "Edit", input: { file_path: "/r/b.ts" } }))
    ).toEqual(["/r/b.ts"]);
    expect(
      fileWritePaths(
        tool({ name: "NotebookEdit", input: { notebook_path: "/r/n.ipynb" } })
      )
    ).toEqual(["/r/n.ipynb"]);
    expect(
      fileWritePaths(
        tool({
          name: "apply_patch",
          input:
            "*** Begin Patch\n*** Update File: src/a.ts\n@@\n-a\n+b\n*** Add File: src/c.ts\n+c\n*** End Patch",
        })
      )
    ).toEqual(["src/a.ts", "src/c.ts"]);
    expect(
      fileWritePaths(tool({ name: "Read", input: { file_path: "/r/a.ts" } }))
    ).toEqual([]);
  });
});

describe("commitListing", () => {
  it("reads the listed files and the changed-file count", () => {
    expect(
      commitListing(
        "[feat/x abc1234] add\n 2 files changed, 3 insertions(+)\n create mode 100644 src/new.ts\n delete mode 100644 src/old.ts\n"
      )
    ).toEqual({ changedPaths: ["src/new.ts", "src/old.ts"], filesChanged: 2 });
    expect(
      commitListing("[feat/x abc1234] tweak\n 1 file changed, 1 insertion(+)")
    ).toEqual({
      changedPaths: [],
      filesChanged: 1,
    });
  });
});

describe("repositoryActivity", () => {
  it("records file writes and reads the commit from the stream, each with its request", () => {
    const calls = [
      {
        tu: tool({
          name: "Write",
          id: "toolu_w",
          input: { file_path: "/r/a.ts" },
          output: "ok",
          requestKey: "req-w",
        }),
        toolIndex: 0,
        agentId: null,
      },
      {
        tu: tool({
          id: "toolu_c",
          input: { command: "git commit -m add" },
          output: "[feat/x abc1234] add\n 1 file changed",
          requestKey: "req-c",
        }),
        toolIndex: 1,
        agentId: null,
      },
    ];

    expect(repositoryActivity("claude", calls, [])).toEqual([
      expect.objectContaining({
        key: "claude:write:toolu_w",
        kind: RepositoryActivityKind.FileWrite,
        paths: ["/r/a.ts"],
        requestKey: "req-w",
        resultState: ToolResultState.Present,
      }),
      expect.objectContaining({
        key: "claude:git:commit:feat/x:toolu_c",
        kind: RepositoryActivityKind.GitWrite,
        gitAction: GitWriteAction.Commit,
        branch: "feat/x",
        filesChanged: 1,
        requestKey: "req-c",
      }),
    ]);
  });

  it("puts a quiet commit with global options on the branch the session checked out", () => {
    const calls = [
      bash(
        0,
        "git checkout -b feat/quiet",
        "Switched to a new branch 'feat/quiet'"
      ),
      bash(1, "git -c user.name=x -C repo commit -q -m wip", ""),
    ];

    expect(repositoryActivity("claude", calls, [])).toEqual([
      expect.objectContaining({
        key: "claude:git:commit:feat/quiet:toolu_1",
        gitAction: GitWriteAction.Commit,
        branch: "feat/quiet",
      }),
    ]);
  });

  it("tracks the branch a show-current reports, and never reads one from a single-line ls", () => {
    const shown = [
      bash(0, "git branch --show-current", "feat/shown\n"),
      bash(1, "git commit -qm wip", ""),
    ];
    const listed = [
      bash(0, "ls", "README.md\n"),
      bash(1, "git commit -qm wip", ""),
    ];

    expect(repositoryActivity("claude", shown, [])).toEqual([
      expect.objectContaining({ branch: "feat/shown" }),
    ]);
    expect(repositoryActivity("claude", listed, [])).toEqual([]);
  });

  it("does not move the tracked branch on a failed checkout", () => {
    const calls = [
      bash(0, "git checkout -b feat/a", "Switched to a new branch 'feat/a'"),
      {
        ...bash(
          1,
          "git checkout -b feat/b",
          "fatal: a branch named 'feat/b' already exists"
        ),
        tu: tool({
          id: "toolu_1",
          input: { command: "git checkout -b feat/b" },
          output: "fatal: a branch named 'feat/b' already exists",
          isError: true,
        }),
      },
      bash(2, "git commit -qm wip", ""),
    ];

    expect(repositoryActivity("claude", calls, [])).toEqual([
      expect.objectContaining({ branch: "feat/a" }),
    ]);
  });

  it("records the pushes and PR creates the caller found, one claim per action and branch", () => {
    const calls = [bash(0, "git push -u origin feat/x && gh pr create", "ok")];

    expect(
      repositoryActivity("claude", calls, [
        { toolIndex: 0, branch: "feat/x", action: GitWriteAction.Push },
        { toolIndex: 0, branch: "feat/x", action: GitWriteAction.Push },
        {
          toolIndex: 0,
          branch: "feat/x",
          action: GitWriteAction.PullRequestCreate,
        },
        { toolIndex: 9, branch: "feat/x", action: GitWriteAction.Push },
      ])
    ).toEqual([
      expect.objectContaining({
        key: "claude:git:push:feat/x:toolu_0",
        gitAction: GitWriteAction.Push,
      }),
      expect.objectContaining({
        key: "claude:git:prCreate:feat/x:toolu_0",
        gitAction: GitWriteAction.PullRequestCreate,
      }),
    ]);
  });
});

function bash(toolIndex: number, command: string, output: string) {
  return {
    tu: tool({ id: `toolu_${toolIndex}`, input: { command }, output }),
    toolIndex,
    agentId: null,
  };
}

describe("repositoryActivity branch tracking", () => {
  function shell(
    toolIndex: number,
    command: string,
    output: unknown,
    id?: string
  ) {
    return {
      tu: tool({ id, input: { command }, output }),
      toolIndex,
      agentId: null,
    };
  }
  const commitBranches = (calls: ReturnType<typeof shell>[]) =>
    repositoryActivity("claude", calls, []).map((claim) => claim.branch);

  it("reads the new branch from each subcommand's own create flag", () => {
    expect(
      commitBranches([
        shell(0, "git switch -c feat/new", ""),
        shell(1, "git commit -q -m a", ""),
      ])
    ).toEqual(["feat/new"]);
    expect(
      commitBranches([
        shell(0, "git checkout -c feat/new", ""),
        shell(1, "git commit -q -m a", ""),
      ])
    ).toEqual([]);
  });

  it("reads a plain switch's first non-flag argument, but no checkout target", () => {
    expect(
      commitBranches([
        shell(0, "git switch --quiet feat/plain", ""),
        shell(1, "git commit -q -m a", ""),
      ])
    ).toEqual(["feat/plain"]);
    expect(
      commitBranches([
        shell(0, "git checkout feat/plain", ""),
        shell(1, "git commit -q -m a", ""),
      ])
    ).toEqual([]);
  });

  it("takes the branch rev-parse and branch --show-current report", () => {
    expect(
      commitBranches([
        shell(0, "git rev-parse --abbrev-ref HEAD", "feat/read\n"),
        shell(1, "git commit -q -m a", ""),
      ])
    ).toEqual(["feat/read"]);
    expect(
      commitBranches([
        shell(0, "git branch --show-current", "feat/shown"),
        shell(1, "git commit -q -m a", ""),
      ])
    ).toEqual(["feat/shown"]);
    expect(
      commitBranches([
        shell(0, "git rev-parse HEAD", "abc1234"),
        shell(1, "git commit -q -m a", ""),
      ])
    ).toEqual([]);
  });

  it("skips flags to find the subcommand", () => {
    expect(
      commitBranches([
        shell(0, "git checkout -b feat/t", ""),
        shell(1, "git --no-pager commit -q -m a", ""),
      ])
    ).toEqual(["feat/t"]);
  });

  it("records a commit's changed paths from its stat lines", () => {
    const [claim] = repositoryActivity(
      "claude",
      [
        shell(
          0,
          "git commit -m a",
          "[feat/x abc1234] a\n src/a.ts | 2 +-\n 1 file changed"
        ),
      ],
      []
    );
    expect(claim?.changedPaths).toEqual(["src/a.ts"]);
  });

  it("keys a call with no id by its ordinal and omits an absent timestamp", () => {
    const [claim] = repositoryActivity(
      "codex",
      [
        {
          tu: tool({
            name: "Write",
            timestamp: "",
            input: { file_path: "/r/a.ts" },
          }),
          toolIndex: 7,
          agentId: null,
        },
      ],
      []
    );
    expect(claim?.key).toBe("codex:write:ordinal:7");
    expect(claim).not.toHaveProperty("invokedAt");
  });

  it("tracks a branch a persisted call switched to (ISS-14678)", () => {
    const calls = [
      {
        tu: tool({
          input: { command: "git checkout -b feat/x && git commit -m a" },
          output: "<persisted-output>\nOutput too large",
          resultState: ToolResultState.SourceTruncated,
        }),
        toolIndex: 0,
        agentId: null,
      },
      {
        tu: tool({ input: { command: "git commit -q -m b" } }),
        toolIndex: 1,
        agentId: null,
      },
    ];
    expect(
      repositoryActivity("claude", calls, []).map((claim) => claim.branch)
    ).toEqual(["feat/x", "feat/x"]);
  });

  it("reads a persisted commit as truncated, and a persisted failed one as an error (ISS-14678)", () => {
    const persisted = (isError: boolean) =>
      repositoryActivity(
        "claude",
        [
          {
            tu: tool({ input: { command: "git switch -c feat/x" } }),
            toolIndex: 0,
            agentId: null,
          },
          {
            tu: tool({
              input: { command: "git commit -q -F -" },
              output: "<persisted-output>\nOutput too large",
              resultState: ToolResultState.SourceTruncated,
              ...(isError ? { isError } : {}),
            }),
            toolIndex: 1,
            agentId: null,
          },
        ],
        []
      ).map((claim) => [
        claim.branch,
        claim.resultState,
        claim.resultPersisted,
      ]);
    expect(persisted(false)).toEqual([
      ["feat/x", ToolResultState.SourceTruncated, true],
    ]);
    expect(persisted(true)).toEqual([
      ["feat/x", ToolResultState.Error, undefined],
    ]);
  });
});

describe("fileWritePaths edge inputs", () => {
  it("reads no path from a blank or non-string path, or a non-object input", () => {
    expect(
      fileWritePaths(tool({ name: "Write", input: { file_path: "" } }))
    ).toEqual([]);
    expect(
      fileWritePaths(tool({ name: "Write", input: { file_path: 3 } }))
    ).toEqual([]);
    expect(fileWritePaths(tool({ name: "Write", input: "text" }))).toEqual([]);
  });

  it("reads a patch from either input field and none from neither", () => {
    const patch = "*** Begin Patch\n*** Add File: src/c.ts\n+c\n*** End Patch";
    expect(
      fileWritePaths(tool({ name: "apply_patch", input: { patch } }))
    ).toEqual(["src/c.ts"]);
    expect(
      fileWritePaths(tool({ name: "apply_patch", input: { input: patch } }))
    ).toEqual(["src/c.ts"]);
    expect(fileWritePaths(tool({ name: "apply_patch", input: {} }))).toEqual(
      []
    );
  });
});

describe("commitListing output shapes", () => {
  const stat = " 3 files changed";

  it("walks arrays and objects down to their strings", () => {
    expect(commitListing([stat]).filesChanged).toBe(3);
    expect(commitListing({ stdout: stat }).filesChanged).toBe(3);
    expect(commitListing({ nested: [{ stdout: stat }] }).filesChanged).toBe(3);
  });

  it.each([
    ["null", null],
    ["a number", 3],
  ])("reads %s as no listing", (_label, output) => {
    expect(commitListing(output)).toEqual({ changedPaths: [] });
  });
});

describe("repositoryActivity command reading", () => {
  function shell(toolIndex: number, command: string, output: unknown) {
    return {
      tu: tool({ input: { command }, output }),
      toolIndex,
      agentId: null,
    };
  }
  const QUIET_COMMIT = "git commit -q -m a";
  function branchAfter(command: string, output: unknown = "") {
    return repositoryActivity(
      "claude",
      [shell(0, command, output), shell(1, QUIET_COMMIT, "")],
      []
    ).map((claim) => claim.branch);
  }

  it.each([
    ["checkout -b with no output", "git checkout -b feat/q", ["feat/q"]],
    ["checkout -B", "git checkout -B feat/q", ["feat/q"]],
    ["switch -C", "git switch -C feat/q", ["feat/q"]],
    [
      "a flag after a positional",
      "git switch origin/main -c feat/q",
      ["feat/q"],
    ],
    ["a quoted branch", 'git checkout -b "feat/q"', ["feat/q"]],
    ["a full path to git", "/usr/bin/git checkout -b feat/q", ["feat/q"]],
    ["a global option", "git -C repo checkout -b feat/q", ["feat/q"]],
    ["a later segment", "ls && git checkout -b feat/q", ["feat/q"]],
    ["a trailing separator", "git checkout -b feat/q; ", ["feat/q"]],
    ["another program", "echo git checkout -b feat/q", []],
    ["a program ending in git", "mygit checkout -b feat/q", []],
    ["another subcommand with the flag", "git log -b feat/q", []],
  ])("reads %s", (_label, command, expected) => {
    expect(branchAfter(command)).toEqual(expected);
  });

  it("only believes output from a command that reports the branch", () => {
    expect(branchAfter("git status", "feat/printed")).toEqual([]);
    expect(branchAfter("git branch", "feat/printed")).toEqual([]);
    expect(branchAfter("git checkout feat/a", "feat/printed")).toEqual([
      "feat/printed",
    ]);
    expect(branchAfter("git switch feat/a", "feat/printed")).toEqual([
      "feat/printed",
    ]);
  });

  it("reads a reported branch only from one clean line or a switch message", () => {
    expect(
      branchAfter("git checkout feat/a", "noise\nSwitched to branch 'feat/b'\n")
    ).toEqual(["feat/b"]);
    expect(branchAfter("git branch --show-current", "one\ntwo")).toEqual([]);
    expect(branchAfter("git branch --show-current", "not a branch")).toEqual(
      []
    );
    expect(branchAfter("git branch --show-current", "")).toEqual([]);
  });

  it("prefers the branch a commit's own summary names over the tracked one", () => {
    const claims = repositoryActivity(
      "claude",
      [
        shell(0, "git checkout -b feat/tracked", ""),
        shell(1, "git commit -m a", "[feat/own abc1234] a\n"),
        shell(2, QUIET_COMMIT, ""),
      ],
      []
    );
    expect(claims.map((claim) => claim.branch)).toEqual([
      "feat/own",
      "feat/tracked",
    ]);
  });

  it("omits the listing fields a commit's output does not state", () => {
    const [claim] = repositoryActivity(
      "claude",
      [shell(0, "git commit -m a", "[feat/x abc1234] a\n")],
      []
    );
    expect(claim).not.toHaveProperty("changedPaths");
    expect(claim).not.toHaveProperty("filesChanged");
    expect(claim).not.toHaveProperty("requestKey");
    expect(claim?.invokedAt).toBe("2026-10-20T12:00:00.000Z");
  });
});

describe("file and commit listings", () => {
  it("reads a MultiEdit path and names a repeated patch file once", () => {
    expect(
      fileWritePaths(
        tool({ name: "MultiEdit", input: { file_path: "/r/m.ts" } })
      )
    ).toEqual(["/r/m.ts"]);
    expect(
      fileWritePaths(
        tool({
          name: "apply_patch",
          input:
            "*** Begin Patch\n*** Update File: a.ts\n@@\n-a\n+b\n*** Update File: a.ts\n@@\n-c\n+d\n*** End Patch",
        })
      )
    ).toEqual(["a.ts"]);
  });

  it("reads renames and binary stat lines, and each array entry as its own line", () => {
    expect(
      commitListing(
        " rename src/{a.ts => b.ts} (100%)\n img.png | Bin 0 -> 5 bytes"
      ).changedPaths
    ).toEqual(["src/{a.ts => b.ts}", "img.png"]);
    expect(commitListing(["a.ts | 1 +", "b.ts | 2 +-"]).changedPaths).toEqual([
      "a.ts",
      "b.ts",
    ]);
    expect(
      commitListing({ first: "a.ts | 1 +", second: "b.ts | 2 +-" }).changedPaths
    ).toEqual(["a.ts", "b.ts"]);
  });
});
