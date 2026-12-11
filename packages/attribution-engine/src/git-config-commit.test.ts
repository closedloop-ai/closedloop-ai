import { describe, expect, it, vi } from "vitest";
import {
  literalCommitCommand,
  literalCommitDirectory,
} from "./branch-writes.ts";
import { chainDirectory } from "./directory-join.ts";
import { gitArguments } from "./git-command.ts";
import { quietCommitDirectory } from "./git-effects.ts";
import { callHandles } from "./shell-handles.ts";

vi.mock(import("./ledger-scope.ts"), async (load) => {
  const actual = await load();
  const ledgerScope = actual.LedgerScope.M12DirJoinGitConfig;
  return {
    ...actual,
    ledgerScope,
    receiptFeatures: actual.featuresForScope(ledgerScope),
  };
});

const cwd = "/synthetic/main";
const worktree = "/synthetic/wt/feat";
const configured = "git -c user.name=Dev -c commit.gpgsign=false commit -m fix";

describe("git -c commit", () => {
  it("reads a commit after -c options as a commit", () => {
    expect(literalCommitCommand(configured, cwd)).toBe(true);
    expect(callHandles("Bash", { command: configured }).commitCall).toBe(true);
  });

  it("binds a configured commit to the cd target or the -C directory", () => {
    expect(literalCommitDirectory(`cd ${worktree} && ${configured}`, cwd)).toBe(
      worktree
    );
    expect(
      literalCommitDirectory(
        `git -c core.hooksPath=/dev/null -C ${worktree} commit -qm fix`,
        cwd
      )
    ).toBe(worktree);
  });

  it("reads a quiet configured commit with its HEAD readback", () => {
    expect(
      quietCommitDirectory(
        "git -c user.name=Dev commit -q -m fix && git rev-parse HEAD",
        worktree
      )
    ).toBe(worktree);
  });

  it("keeps a -c option without a value, a dry run and another verb out", () => {
    for (const command of [
      "git -c commit -m fix",
      "git -c user.name=Dev commit --dry-run -m fix",
      "git -c user.name=Dev log --oneline",
    ]) {
      expect(literalCommitCommand(command, cwd)).toBe(false);
    }
  });

  it("skips -c options only under the switch", () => {
    const words = ["git", "-c", "user.name=Dev", "-C", worktree, "commit"];
    expect(gitArguments(words, true)).toEqual({
      start: 5,
      directory: worktree,
    });
    expect(gitArguments(words, false)).toEqual({ start: 1 });
    expect(gitArguments(["git", "-C", worktree, "commit"], false)).toEqual({
      start: 3,
      directory: worktree,
    });
  });

  it("gives no chain directory without the cd switch's scope reading it", () => {
    expect(chainDirectory(`cd ${worktree} && pnpm test`, cwd)).toBe(worktree);
    expect(
      callHandles("Bash", { command: `cd ${worktree} && pnpm test` })
    ).not.toHaveProperty("chainDirectory");
  });
});
