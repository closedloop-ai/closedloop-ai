import { describe, expect, it, vi } from "vitest";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";

vi.mock(import("./ledger-scope.ts"), async (load) => {
  const actual = await load();
  const ledgerScope = actual.LedgerScope.M12HookChained;
  return {
    ...actual,
    ledgerScope,
    receiptFeatures: actual.featuresForScope(ledgerScope),
  };
});

const sessionDirectory = "/synthetic/session";
const sessionBranch = "main";
const target = "/synthetic/caption-work";
const branch = "feature/caption";

describe("hook-rewritten chained push", () => {
  it("settles a chained push naming its ref in the cd target", async () => {
    const command = `cd ${target} && git push -u origin ${branch}`;
    expect(
      await writes(
        call("toolu_push", command),
        hook("toolu_push", rewrite(command)),
        result("toolu_push", `ok ${branch}`)
      )
    ).toEqual([{ branch, cwd: target }]);
  });

  it("takes the branch from the summary for a chained push naming no ref", async () => {
    const command = `cd ${target} && git push`;
    expect(
      await writes(
        call("toolu_push", command),
        hook("toolu_push", rewrite(command)),
        result("toolu_push", `ok ${branch}`)
      )
    ).toEqual([{ branch, cwd: target }]);
  });

  it("records nothing when the summary carries no ref", async () => {
    const command = `cd ${target} && git push`;
    for (const summary of ["ok", "ok (up-to-date)", "ok update)"]) {
      expect(
        await writes(
          call("toolu_push", command),
          hook("toolu_push", rewrite(command)),
          result("toolu_push", summary)
        )
      ).toEqual([]);
    }
  });

  it("records nothing when the push fails", async () => {
    const command = `cd ${target} && git push`;
    expect(
      await writes(
        call("toolu_push", command),
        hook("toolu_push", rewrite(command)),
        result("toolu_push", `error: failed to push some refs\nok ${branch}`, {
          error: true,
        })
      )
    ).toEqual([]);
  });

  it("records nothing for a push to a remote other than origin or to a path", async () => {
    for (const remote of ["upstream", "/synthetic/mirror.git"]) {
      const command = `cd ${target} && git push ${remote}`;
      expect(
        await writes(
          call("toolu_push", command),
          hook("toolu_push", rewrite(command)),
          result("toolu_push", `ok ${branch}`)
        )
      ).toEqual([]);
    }
  });

  it("records nothing when the session showed the cd target's origin to be another machine", async () => {
    const command = `cd ${target} && git push`;
    expect(
      await writes(
        call("toolu_remote", `git -C ${target} remote get-url origin`),
        result("toolu_remote", "ssh://192.0.2.7/synthetic/caption-work"),
        call("toolu_push", command),
        hook("toolu_push", rewrite(command)),
        result("toolu_push", `ok ${branch}`)
      )
    ).toEqual([]);
  });

  it("does not take the summary's ref when a segment other than cd comes before the push", async () => {
    for (const command of [
      `git status && cd ${target} && git push`,
      `cd ${target} && git status && git push`,
      `cd ${target}; git push`,
    ]) {
      expect(
        await writes(
          call("toolu_push", command),
          hook("toolu_push", rewrite(command)),
          result("toolu_push", `ok ${branch}`)
        )
      ).toEqual([]);
    }
  });

  it("keeps the existing reading of a named push after a read-only companion", async () => {
    const command = `cd ${target} && git status && git push origin ${branch}`;
    expect(
      await writes(
        call("toolu_push", command),
        hook("toolu_push", rewrite(command)),
        result("toolu_push", `ok ${branch}`)
      )
    ).toEqual([{ branch, cwd: target }]);
  });

  it("records nothing when the push is not the last segment", async () => {
    const command = `cd ${target} && git push 2>&1 | tail -3`;
    expect(
      await writes(
        call("toolu_push", command),
        hook("toolu_push", rewrite(command)),
        result("toolu_push", `ok ${branch}`)
      )
    ).toEqual([]);
  });

  it("records nothing for a malformed or unmatched hook record", async () => {
    const command = `cd ${target} && git push`;
    for (const record of [
      hookStdout("toolu_push", "not json"),
      hookStdout(
        "toolu_push",
        JSON.stringify({ hookSpecificOutput: { updatedInput: {} } })
      ),
      hookStdout("toolu_push", JSON.stringify({ hookSpecificOutput: 7 })),
      hook("toolu_push", `cd ${target} && rtk git push origin other`),
      hook("toolu_other", rewrite(command)),
    ]) {
      expect(
        await writes(
          call("toolu_push", command),
          record,
          result("toolu_push", `ok ${branch}`)
        )
      ).toEqual([]);
    }
  });
});

function rewrite(command: string): string {
  return command.replaceAll("git ", "rtk git ");
}

async function writes(...body: string[]) {
  const lines = [
    row("user", {
      uuid: "u1",
      message: { role: "user", content: "Publish the caption branch." },
    }),
    ...body,
  ];
  const graph = await buildFlow(
    readLines(lines, { harness: Harness.Claude }),
    Harness.Claude
  );
  return graph.nodes.flatMap(({ branchPublication, cwd }) =>
    branchPublication ? [{ branch: branchPublication, cwd }] : []
  );
}

function call(id: string, command: string) {
  return row("assistant", {
    uuid: `a-${id}`,
    message: {
      id: `m-${id}`,
      role: "assistant",
      content: [{ type: "tool_use", id, name: "Bash", input: { command } }],
    },
  });
}

function hook(id: string, command: string) {
  return hookStdout(
    id,
    JSON.stringify({
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        updatedInput: { command },
      },
    })
  );
}

function hookStdout(id: string, stdout: string) {
  return row("attachment", {
    uuid: `h-${id}`,
    attachment: {
      type: "hook_success",
      hookEvent: "PreToolUse",
      toolUseID: id,
      stdout,
    },
  });
}

function result(id: string, text: string, { error = false } = {}) {
  return row("user", {
    uuid: `r-${id}`,
    message: {
      role: "user",
      content: [
        {
          type: "tool_result",
          tool_use_id: id,
          content: text,
          ...(error && { is_error: true }),
        },
      ],
    },
  });
}

function row(type: string, fields: Record<string, unknown>) {
  return JSON.stringify({
    type,
    sessionId: "hook-chained-session",
    cwd: sessionDirectory,
    gitBranch: sessionBranch,
    timestamp: "2026-12-01T10:00:00.000Z",
    ...fields,
  });
}
