import assert from "node:assert/strict";
import { test } from "vitest";
import {
  computeReviewRequestMs,
  isReviewRequestCommandName,
  isReviewRequestPrompt,
} from "../src/main/collectors/parsing/review-intent-detector.js";
import type { NormalizedMessage } from "../src/main/collectors/types.js";
import { makeSession } from "./normalized-session-test-utils.js";

const ms = (iso: string): number => Date.parse(iso);
function humanMsg(text: string, timestamp: string): NormalizedMessage {
  return { role: "human", timestamp, text };
}

test("isReviewRequestPrompt matches requests to PERFORM a review of the user's work", () => {
  for (const text of [
    "code review my local changes",
    "review the diff",
    "please review my code",
    "do a code review of my changes",
    "review this PR",
    "can you review my branch",
    "REVIEW MY CHANGES",
    "please   review   my    diff",
  ]) {
    assert.equal(isReviewRequestPrompt(text), true, text);
  }
});

test("isReviewRequestPrompt vetoes a DECLINED review intent (negation guard)", () => {
  for (const text of [
    "don't review my changes yet",
    "we don't need to review my changes",
    "no need to review my code right now",
    "hold off on reviewing my changes",
  ]) {
    assert.equal(isReviewRequestPrompt(text), false, text);
  }
  assert.equal(
    isReviewRequestPrompt("don't forget to review my changes"),
    true
  );
});

test("isReviewRequestPrompt yields to address-review when a compound prompt matches both cues", () => {
  for (const text of [
    "review my changes and address the review comments",
    "review this PR and fix the PR feedback",
  ]) {
    assert.equal(isReviewRequestPrompt(text), false, text);
  }
});

test("isReviewRequestPrompt does NOT match address-review or unrelated prompts", () => {
  for (const text of [
    "address the review comments",
    "fix the PR feedback",
    "evaluate the following code review comments",
    "preview the landing page",
    "implement the auth flow",
    "let's plan the feature",
  ]) {
    assert.equal(isReviewRequestPrompt(text), false, text);
  }
});

test("isReviewRequestCommandName reads names as WORDS, not substrings", () => {
  for (const name of [
    "code-review",
    "security-review",
    "review-pr",
    "review",
    "code-review:start",
  ]) {
    assert.equal(isReviewRequestCommandName(name), true, name);
  }
  for (const name of ["preview", "plan", "implement", "commit"]) {
    assert.equal(isReviewRequestCommandName(name), false, name);
  }
});

test("a command that ACTS ON reviews is not a request to perform one", () => {
  for (const name of [
    "apply-nightly-reviews",
    "address-review-comments",
    "fix-review-findings",
    "resolve-reviews",
  ]) {
    assert.equal(isReviewRequestCommandName(name), false, name);
  }
});

test("computeReviewRequestMs collects request timestamps from commands, skills, and prompts", () => {
  const session = makeSession({
    slashCommands: [
      { name: "code-review", timestamp: "2026-01-01T00:10:00.000Z" },
      { name: "plan", timestamp: "2026-01-01T00:05:00.000Z" },
    ],
    skills: [
      { name: "security-review", timestamp: "2026-01-01T00:20:00.000Z" },
    ],
    messages: [
      humanMsg("review my local changes", "2026-01-01T00:30:00.000Z"),
      humanMsg("address the review comments", "2026-01-01T00:40:00.000Z"),
    ],
  });

  assert.deepEqual(computeReviewRequestMs(session), [
    ms("2026-01-01T00:10:00.000Z"),
    ms("2026-01-01T00:20:00.000Z"),
    ms("2026-01-01T00:30:00.000Z"),
  ]);
});

test("computeReviewRequestMs excludes declined and compound address-review prompts", () => {
  const session = makeSession({
    messages: [
      humanMsg("don't review my changes yet", "2026-01-01T00:10:00.000Z"),
      humanMsg(
        "review my changes and address the PR comments",
        "2026-01-01T00:20:00.000Z"
      ),
      humanMsg("review my code", "2026-01-01T00:30:00.000Z"),
    ],
  });
  assert.deepEqual(computeReviewRequestMs(session), [
    ms("2026-01-01T00:30:00.000Z"),
  ]);
});

test("computeReviewRequestMs is empty when the session has no review request", () => {
  const session = makeSession({
    slashCommands: [{ name: "plan", timestamp: "2026-01-01T00:05:00.000Z" }],
    messages: [humanMsg("implement the parser", "2026-01-01T00:06:00.000Z")],
  });
  assert.deepEqual(computeReviewRequestMs(session), []);
});

test("AA-06: a re-run request re-establishes the review phase", () => {
  for (const text of [
    "re-run the review; I now have more tokens",
    "rerun the review please",
    "do another code review",
    "repeat that review",
    "run the review again",
  ]) {
    assert.equal(isReviewRequestPrompt(text), true, text);
  }
});

test("AA-06: an address-review prompt still outranks a re-run shape", () => {
  assert.equal(
    isReviewRequestPrompt("re-run through the review comments and fix them"),
    false
  );
  assert.equal(isReviewRequestPrompt("don't re-run the review yet"), false);
  assert.equal(isReviewRequestPrompt("don't kick off the review"), false);
  assert.equal(isReviewRequestPrompt("no need to kick off the review"), false);
  assert.equal(isReviewRequestPrompt("kick off the review"), true);
});

test("AA-06: subagent-scoped skills are not main-session review requests", () => {
  const session = makeSession({
    skills: [
      {
        name: "code-review",
        timestamp: "2026-01-01T00:10:00.000Z",
        subagentId: null,
      },
      {
        name: "code-review",
        timestamp: "2026-01-01T00:11:00.000Z",
        subagentId: "agent-a38cd6f58b3ee04f4",
      },
    ],
  });
  assert.deepEqual(computeReviewRequestMs(session), [
    Date.parse("2026-01-01T00:10:00.000Z"),
  ]);
});

test("AA-06: a skill that ACTS ON reviews mints no request instant", () => {
  const session = makeSession({
    skills: [
      {
        name: "apply-nightly-reviews",
        timestamp: "2026-01-01T00:10:00.000Z",
        subagentId: null,
      },
    ],
  });
  assert.deepEqual(computeReviewRequestMs(session), []);
});
