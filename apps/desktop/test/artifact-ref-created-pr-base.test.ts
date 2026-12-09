import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { extractArtifactRefs } from "../src/main/collectors/parsing/artifact-ref-extractor.js";
import { makeSession, NOW } from "./artifact-ref-session-fixture.js";

const PR_URL = "https://github.com/closedloop-ai/closedloop-ai/pull/2320";
const GH_CREATE_OUTPUT =
  "Creating pull request for feat/fea-2531 into release/2026-08 in closedloop-ai/closedloop-ai";

describe("ISS-8175: a created PR ref carries the base gh named", () => {
  test("reads the base from gh's own create output line", () => {
    const session = makeSession({
      toolUses: [
        {
          name: "Bash",
          timestamp: NOW,
          gitBranch: "main",
          input: { command: "gh pr create --title x --body-file /tmp/b.md" },
          output: `${GH_CREATE_OUTPUT}\n${PR_URL}\n`,
        },
      ],
    });
    const created = extractArtifactRefs(session, NOW).find(
      (r) => r.targetKind === "pull_request" && r.relation === "created"
    );
    assert.equal(created?.baseRef, "release/2026-08");
  });

  test("omits baseRef for a referenced PR sharing a create tool-use", () => {
    const session = makeSession({
      toolUses: [
        {
          name: "Bash",
          timestamp: NOW,
          gitBranch: "main",
          input: {
            command: `gh pr create --title "follow-up to ${PR_URL}" --body y`,
          },
          output: `${GH_CREATE_OUTPUT}\n${PR_URL}\n`,
        },
      ],
    });
    const notCreated = extractArtifactRefs(session, NOW).filter(
      (r) => r.targetKind === "pull_request" && r.relation !== "created"
    );
    assert.ok(notCreated.length > 0);
    for (const ref of notCreated) {
      assert.equal("baseRef" in ref, false);
    }
  });

  test("omits baseRef when one tool-use opened PRs onto different bases", () => {
    const session = makeSession({
      toolUses: [
        {
          name: "Bash",
          timestamp: NOW,
          gitBranch: "main",
          input: {
            command: "gh pr create --title a && gh pr create --title b",
          },
          output: [
            "Creating pull request for feat/a into main in closedloop-ai/closedloop-ai",
            PR_URL,
            "Creating pull request for feat/b into feat/a in closedloop-ai/closedloop-ai",
            `${PR_URL.replace("2320", "2321")}\n`,
          ].join("\n"),
        },
      ],
    });
    const created = extractArtifactRefs(session, NOW).filter(
      (r) => r.targetKind === "pull_request" && r.relation === "created"
    );
    assert.equal(created.length, 2);
    for (const ref of created) {
      assert.equal("baseRef" in ref, false);
    }
  });

  test("keeps the base when one tool-use opened PRs onto the same base", () => {
    const session = makeSession({
      toolUses: [
        {
          name: "Bash",
          timestamp: NOW,
          gitBranch: "main",
          input: {
            command: "gh pr create --title a && gh pr create --title b",
          },
          output: [
            "Creating pull request for feat/a into main in closedloop-ai/closedloop-ai",
            PR_URL,
            "Creating pull request for feat/b into main in closedloop-ai/closedloop-ai",
            `${PR_URL.replace("2320", "2321")}\n`,
          ].join("\n"),
        },
      ],
    });
    const created = extractArtifactRefs(session, NOW).filter(
      (r) => r.targetKind === "pull_request" && r.relation === "created"
    );
    assert.equal(created.length, 2);
    for (const ref of created) {
      assert.equal(ref.baseRef, "main");
    }
  });

  test("omits baseRef when a create tool-use also output a PR it did not open", () => {
    const otherPrUrl = PR_URL.replace("2320", "456");
    const session = makeSession({
      toolUses: [
        {
          name: "Bash",
          timestamp: NOW,
          gitBranch: "main",
          input: {
            command:
              'gh pr create --title x --body y && echo "stacked on $PARENT_PR"',
          },
          output: `${GH_CREATE_OUTPUT}\n${PR_URL}\nstacked on ${otherPrUrl}\n`,
        },
      ],
    });
    const prRefs = extractArtifactRefs(session, NOW).filter(
      (r) => r.targetKind === "pull_request"
    );
    assert.equal(prRefs.length, 2);
    for (const ref of prRefs) {
      assert.equal(ref.relation, "created");
      assert.equal("baseRef" in ref, false);
    }
  });

  test("omits baseRef when the create output names no base", () => {
    const session = makeSession({
      toolUses: [
        {
          name: "Bash",
          timestamp: NOW,
          gitBranch: "feat/fea-2531",
          input: { command: "gh pr create --title x --body y" },
          output: `${PR_URL}\n`,
        },
      ],
    });
    const created = extractArtifactRefs(session, NOW).find(
      (r) => r.targetKind === "pull_request" && r.relation === "created"
    );
    assert.ok(created);
    assert.equal("baseRef" in created, false);
  });
});
