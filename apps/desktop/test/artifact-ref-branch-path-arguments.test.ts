import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { extractArtifactRefs } from "../src/main/collectors/parsing/artifact-ref-extractor.js";
import { makeSession, NOW } from "./artifact-ref-session-fixture.js";

const REAL_CORPUS_CHECKOUT_BRANCHES = [
  "main",
  "bot/nightly-testing-tina-2026-06-15",
  "bench/e2e-runner-size-fea-2172",
  "feature/FEA-1224",
  "ci/pause-arm-shadow-fea-2172",
  "kaitoc/pro-32-total-tokens",
  "docs/prework-checklist-install-verify",
];

function branchNamesFrom(command: string, output = ""): string[] {
  const refs = extractArtifactRefs(
    makeSession({
      toolUses: [{ name: "Bash", timestamp: NOW, input: { command }, output }],
    }),
    NOW
  );
  return refs
    .filter((r) => r.targetKind === "branch")
    .map((r) => r.branchName ?? "<unnamed>");
}

describe("git worktree add --detach (ISS-8751)", () => {
  test("a detached worktree add mints nothing", () => {
    assert.deepEqual(
      branchNamesFrom(
        "git worktree add --detach /tmp/nrev-emergent-emma-1-93305 origin/bot/nightly-emergent-emma-2026-06-30"
      ),
      []
    );
  });

  test("a detached add with a RELATIVE destination also mints nothing", () => {
    assert.deepEqual(branchNamesFrom("git worktree add --detach scratch"), []);
  });

  test("a normal worktree add still mints its branch", () => {
    assert.deepEqual(
      branchNamesFrom(
        "git worktree add ../example-infrastructure-desktop-jwt-secret -b desktop-session-jwt-secret"
      ),
      ["desktop-session-jwt-secret"]
    );
  });

  test("a flag-first worktree add still mints its branch", () => {
    assert.deepEqual(branchNamesFrom("git worktree add -b worktree-pln-1772"), [
      "worktree-pln-1772",
    ]);
  });
});

describe("git checkout of a path (ISS-8751)", () => {
  test("restoring a file mints nothing", () => {
    assert.deepEqual(branchNamesFrom("git checkout pnpm-lock.yaml"), []);
  });

  test("every real corpus branch still mints", () => {
    for (const branch of REAL_CORPUS_CHECKOUT_BRANCHES) {
      assert.deepEqual(
        branchNamesFrom(`git checkout ${branch}`),
        [branch],
        `${branch} must survive the path-argument rejection`
      );
    }
  });

  test("a numeric-suffixed branch is not mistaken for a file", () => {
    assert.deepEqual(branchNamesFrom("git checkout release/2.0"), [
      "release/2.0",
    ]);
  });
});
