import { describe, expect, it, vi } from "vitest";
import { ArtifactKind } from "./evidence-terms.ts";
import { buildFlow } from "./local-graph.ts";
import { Harness } from "./model.ts";
import { readLines } from "./reader.ts";

vi.mock(import("./ledger-scope.ts"), async (load) => {
  const actual = await load();
  const ledgerScope = actual.LedgerScope.M2Wrapper;
  return {
    ...actual,
    ledgerScope,
    receiptFeatures: actual.featuresForScope(ledgerScope),
  };
});

describe("compressed-output receipts", () => {
  it("settles a wrapped push whose summary names the pushed branch", async () => {
    expect(
      await publications([
        ...shell("push", `rtk git push -u origin ${branch}`, `ok ${branch}`),
      ])
    ).toEqual([branch]);
  });

  it("accepts the older check-mark summary", async () => {
    expect(
      await publications([
        ...shell("push", `rtk git push origin ${branch}`, `ok ✓ ${branch}`),
      ])
    ).toEqual([branch]);
  });

  it("records nothing for a no-op push", async () => {
    expect(
      await publications([
        ...shell("push", `rtk git push origin ${branch}`, "ok (up-to-date)"),
      ])
    ).toEqual([]);
  });

  it("records nothing for a plain ok with no ref", async () => {
    expect(
      await publications([
        ...shell("push", `rtk git push origin ${branch}`, "ok"),
      ])
    ).toEqual([]);
  });

  it("records nothing for a forced update, whose summary carries no ref name", async () => {
    expect(
      await publications([
        ...shell(
          "push",
          `rtk git push --force-with-lease origin ${branch}`,
          "ok update)"
        ),
      ])
    ).toEqual([]);
  });

  it("records nothing when the push fails", async () => {
    expect(
      await publications([
        ...shell(
          "push",
          `rtk git push origin ${branch}`,
          `error: failed to push some refs\nok ${branch}`,
          1
        ),
      ])
    ).toEqual([]);
  });

  it("records nothing when the summary names a branch other than the pushed one", async () => {
    expect(
      await publications([
        ...shell("push", `rtk git push origin ${branch}`, "ok feature/other"),
      ])
    ).toEqual([]);
  });

  it("records nothing for a push to a remote other than origin", async () => {
    expect(
      await publications([
        ...shell("push", `rtk git push mirror ${branch}`, `ok ${branch}`),
      ])
    ).toEqual([]);
  });

  it("settles a push that names no branch against the branch the session switched to", async () => {
    expect(
      await publications([
        ...shell("switch", `rtk git switch -c ${branch}`, "ok"),
        ...shell("push", "rtk git push -u", `ok ${branch}`),
      ])
    ).toEqual([branch]);
  });

  it("records nothing for a push that names no branch when the summary names another", async () => {
    expect(
      await publications([
        ...shell("switch", `rtk git switch -c ${branch}`, "ok"),
        ...shell("push", "rtk git push", "ok main"),
      ])
    ).toEqual([]);
  });

  it("records nothing for a push that names no branch when no branch was established", async () => {
    expect(
      await publications([...shell("push", "rtk git push", `ok ${branch}`)])
    ).toEqual([]);
  });

  it("records nothing when the session showed origin to be another machine", async () => {
    expect(
      await publications([
        ...shell(
          "remote",
          "rtk git remote get-url origin",
          "ssh://192.0.2.7/synthetic/display"
        ),
        ...shell("push", `rtk git push origin ${branch}`, `ok ${branch}`),
      ])
    ).toEqual([]);
  });

  it("records nothing for a wrapped command that writes nothing", async () => {
    expect(
      await publications([
        ...shell("status", "rtk git status", `ok ${branch}`),
        ...shell("log", "rtk git log -1", `ok ${branch}`),
      ])
    ).toEqual([]);
  });

  it("records nothing for an ok line from a push without the wrapper", async () => {
    expect(
      await publications([
        ...shell("push", `git push origin ${branch}`, `ok ${branch}`),
      ])
    ).toEqual([]);
  });

  it("records no branch write for a wrapped commit", async () => {
    const graph = await flow([
      ...shell("switch", `rtk git switch -c ${branch}`, "ok"),
      ...shell("commit", "rtk git commit -m Caption", "ok abc1234"),
    ]);
    expect(
      graph.nodes.filter(
        ({ branchCommit, branchPublication }) =>
          branchCommit || branchPublication
      )
    ).toEqual([]);
  });

  it("binds a wrapped PR create to the head it names", async () => {
    const graph = await flow([
      ...shell(
        "create",
        `rtk gh pr create --base main --head ${branch} --title Caption`,
        `ok created #42 https://github.com/${repo}/pull/42`
      ),
    ]);
    expect(graph.nodes.flatMap(({ pullHeads }) => pullHeads ?? [])).toEqual([
      { pull: pull(42), branch },
    ]);
    expect(graph.nodes.map(({ effect }) => effect).filter(Boolean)).toEqual([
      pull(42),
    ]);
  });

  it("records no PR when the printed URL carries another number", async () => {
    const graph = await flow([
      ...shell(
        "create",
        `rtk gh pr create --base main --head ${branch} --title Caption`,
        `ok created #42 https://github.com/${repo}/pull/43`
      ),
    ]);
    expect(graph.nodes.flatMap(({ pullHeads }) => pullHeads ?? [])).toEqual([]);
  });

  it("records no PR when the create fails", async () => {
    const graph = await flow([
      ...shell(
        "create",
        `rtk gh pr create --base main --head ${branch} --title Caption`,
        "error connecting to api.github.com",
        1
      ),
    ]);
    expect(graph.nodes.flatMap(({ pullHeads }) => pullHeads ?? [])).toEqual([]);
  });
});

const cwd = "/synthetic/display";
const repo = "example/display";
const branch = "feature/caption";

function pull(id: number) {
  return { kind: ArtifactKind.PullRequest, id: String(id), repo };
}

function row(type: string, payload: Record<string, unknown>) {
  return JSON.stringify({ type, payload });
}

function shell(id: string, cmd: string, output: string, exitCode = 0) {
  return [
    row("response_item", {
      type: "function_call",
      name: "exec_command",
      call_id: id,
      arguments: JSON.stringify({ cmd, workdir: cwd }),
    }),
    row("response_item", {
      type: "function_call_output",
      call_id: id,
      output: `Chunk ID: c-${id}\nWall time: 1.0 seconds\nProcess exited with code ${exitCode}\nOriginal token count: 3\nOutput:\n${output}\n`,
    }),
  ];
}

function flow(body: string[]) {
  const lines = [
    row("session_meta", {
      id: "writer",
      cwd,
      git: { repository_url: `https://github.com/${repo}.git` },
    }),
    row("event_msg", { type: "user_message", message: "Publish the branch." }),
    ...body,
  ];
  return buildFlow(readLines(lines, { harness: Harness.Codex }), Harness.Codex);
}

async function publications(body: string[]) {
  const graph = await flow(body);
  return graph.nodes.flatMap(({ branchPublication }) =>
    branchPublication ? [branchPublication] : []
  );
}
