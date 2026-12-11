import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { extractArtifactRefs } from "../src/main/collectors/parsing/artifact-ref-extractor.js";
import { makeSession, NOW } from "./artifact-ref-session-fixture.js";

function refsFor(command: string, output?: string) {
  const session = makeSession({
    toolUses: [{ name: "Bash", timestamp: NOW, input: { command }, output }],
  });
  return extractArtifactRefs(session, NOW);
}

function branchNamesFor(command: string, output?: string): string[] {
  return refsFor(command, output)
    .filter((r) => r.targetKind === "branch")
    .map((r) => r.branchName ?? "");
}

const GH_CREATE_OUTPUT = "Creating pull request for feat/from-output into main";

const PR_URL_OUTPUT =
  "https://github.com/closedloop-ai/closedloop-ai/pull/4242";

describe("ISS-8336: a mentioned `gh pr create` mints no record", () => {
  test("doc-line mention carrying a PR URL is referenced, not created", () => {
    const mentioned = refsFor(
      "echo Reminder: gh pr create when the branch is ready",
      PR_URL_OUTPUT
    ).filter((r) => r.targetKind === "pull_request");
    assert.equal(mentioned.length, 1);
    assert.equal(mentioned[0]?.relation, "referenced");

    const invoked = refsFor("gh pr create --fill", PR_URL_OUTPUT).filter(
      (r) => r.targetKind === "pull_request"
    );
    assert.equal(invoked.length, 1);
    assert.equal(invoked[0]?.relation, "created");
  });

  test("doc-line mention with a --head flag mints no branch", () => {
    assert.deepEqual(
      branchNamesFor("echo Reminder: gh pr create --head feat/never-created"),
      []
    );
    assert.deepEqual(
      branchNamesFor("gh pr create --head feat/really-created"),
      ["feat/really-created"]
    );
  });

  test("a heredoc body naming a --head flag mints no branch, indented or not", () => {
    assert.deepEqual(
      branchNamesFor(
        "cat > RUNBOOK.md <<EOF\nThen run gh pr create --head feat/from-a-runbook\nEOF"
      ),
      []
    );
    assert.deepEqual(
      branchNamesFor(
        "cat > RUNBOOK.md <<EOF\ngh pr create --head feat/line-initial\nEOF"
      ),
      []
    );
    assert.deepEqual(
      branchNamesFor(
        "cat > RUNBOOK.md <<EOF\nnotes\nEOF\ngh pr create --head feat/after-a-runbook"
      ),
      ["feat/after-a-runbook"]
    );
  });

  test("doc-line mention whose output names a head ref mints no branch", () => {
    assert.deepEqual(
      branchNamesFor("echo Reminder: gh pr create", GH_CREATE_OUTPUT),
      []
    );
    assert.deepEqual(branchNamesFor("gh pr create --fill", GH_CREATE_OUTPUT), [
      "feat/from-output",
    ]);
  });

  test("real invocation shapes still mint their branch", () => {
    const shapes: readonly [string, string, string[]][] = [
      ["bare", "gh pr create --head feat/bare", ["feat/bare"]],
      [
        "env prefix",
        "GH_TOKEN=x PAGER=cat gh pr create --head feat/env",
        ["feat/env"],
      ],
      [
        "cd chain",
        "cd /w/tree && gh pr create --head feat/chained",
        ["feat/chained"],
      ],
      [
        "after a push",
        "git push -u origin feat/pushed; gh pr create --head feat/semi",
        ["feat/pushed", "feat/semi"],
      ],
      [
        "newline",
        "git add -A\ngh pr create --head feat/newline",
        ["feat/newline"],
      ],
      [
        "irregular spacing",
        "gh   pr   create --head feat/spaced",
        ["feat/spaced"],
      ],
    ];
    for (const [label, command, expected] of shapes) {
      assert.deepEqual(branchNamesFor(command), expected, label);
    }
  });

  test("wrapper-prefixed invocation mints no branch (known narrowing)", () => {
    assert.deepEqual(
      branchNamesFor("rtk gh pr create --head feat/wrapped"),
      []
    );
  });
});
