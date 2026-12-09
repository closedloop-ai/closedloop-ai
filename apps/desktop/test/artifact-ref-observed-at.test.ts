import assert from "node:assert/strict";
import { describe, test } from "vitest";
import { extractArtifactRefs } from "../src/main/collectors/parsing/artifact-ref-extractor.js";
import {
  resolveRefObservedAt,
  resolveSessionObservedAt,
} from "../src/main/collectors/parsing/artifact-ref-observed-at.js";
import type { NormalizedSession } from "../src/main/collectors/types.js";
import { isCanonicalUtcTimestamp } from "../src/main/database/session-timestamp-form.js";
import { makeSession as baseSession } from "./normalized-session-test-utils.js";

const SESSION_STARTED_AT = "2024-01-01T00:00:00.000Z";

const NOW = "2024-01-01T12:00:00.000Z";

function makeSession(
  overrides: Partial<NormalizedSession> & {
    messages?: NormalizedSession["messages"];
    toolUses?: NormalizedSession["toolUses"];
  } = {}
): NormalizedSession {
  return baseSession({
    sessionId: "test-session-1",
    name: "test",
    cwd: null,
    model: null,
    startedAt: SESSION_STARTED_AT,
    endedAt: null,
    ...overrides,
  });
}

describe("FEA-2531: per-ref observedAt from tool event time", () => {
  test("branch ref from a tool use stamps observedAt from the tool timestamp, not scan time", () => {
    const TOOL_TIME = "2026-06-08T08:00:00.000Z";
    const session = makeSession({
      toolUses: [
        {
          name: "Bash",
          timestamp: TOOL_TIME,
          input: { command: "git push -u origin feat/fea-2531" },
        },
      ],
    });
    const branchRef = extractArtifactRefs(session, NOW).find(
      (r) => r.targetKind === "branch" && r.method === "git_push"
    );
    assert.ok(branchRef);
    assert.equal(branchRef?.observedAt, TOOL_TIME);
    assert.notEqual(branchRef?.observedAt, NOW);
  });

  test("branch ref with no tool timestamp falls back to session start, not the import clock", () => {
    const session = makeSession({
      toolUses: [
        {
          name: "Bash",
          timestamp: null,
          input: { command: "git push -u origin feat/fea-2531" },
        },
      ],
    });
    const branchRef = extractArtifactRefs(session, NOW).find(
      (r) => r.targetKind === "branch" && r.method === "git_push"
    );
    assert.ok(branchRef);
    assert.equal(branchRef?.observedAt, SESSION_STARTED_AT);
    assert.notEqual(branchRef?.observedAt, NOW);
  });

  test("session start-branch ref is stamped with session start, not the import clock", () => {
    const session = makeSession({ gitBranch: "feat/fea-2531" });
    const branchRef = extractArtifactRefs(session, NOW).find(
      (r) => r.targetKind === "branch" && r.method === "start_branch"
    );
    assert.ok(branchRef);
    assert.equal(branchRef?.observedAt, SESSION_STARTED_AT);
    assert.notEqual(branchRef?.observedAt, NOW);
  });
});

describe("FEA-3635: PR-open marker anchors to the transcript turn", () => {
  test("created PR ref stamps observedAt from the create tool-use timestamp, not scan time", () => {
    const TOOL_TIME = "2026-06-08T09:15:00.000Z";
    const session = makeSession({
      toolUses: [
        {
          name: "Bash",
          timestamp: TOOL_TIME,
          input: { command: "gh pr create --title 'Fix' --body 'body'" },
          output: "https://github.com/closedloop-ai/closedloop-ai/pull/3240\n",
        },
      ],
    });
    const prRef = extractArtifactRefs(session, NOW).find(
      (r) => r.targetKind === "pull_request" && r.relation === "created"
    );
    assert.ok(prRef, "expected a created PR ref");
    assert.equal(prRef?.prNumber, 3240);
    assert.equal(prRef?.observedAt, TOOL_TIME);
    assert.notEqual(prRef?.observedAt, NOW);
  });

  test("created PR ref with no tool timestamp falls back to session start, not the import clock", () => {
    const session = makeSession({
      toolUses: [
        {
          name: "Bash",
          timestamp: null,
          input: { command: "gh pr create --fill" },
          output: "https://github.com/closedloop-ai/closedloop-ai/pull/44\n",
        },
      ],
    });
    const prRef = extractArtifactRefs(session, NOW).find(
      (r) => r.targetKind === "pull_request" && r.relation === "created"
    );
    assert.ok(prRef);
    assert.equal(prRef?.observedAt, SESSION_STARTED_AT);
    assert.notEqual(prRef?.observedAt, NOW);
  });

  test("a later re-mention of the same PR keeps the open marker at the create turn (comment 2)", () => {
    const CREATE_TIME = "2026-06-08T09:15:00.000Z";
    const REMENTION_TIME = "2026-06-08T11:45:00.000Z";
    const prUrl = "https://github.com/closedloop-ai/closedloop-ai/pull/3240";
    const session = makeSession({
      toolUses: [
        {
          name: "Bash",
          timestamp: CREATE_TIME,
          input: { command: "gh pr create --fill" },
          output: `${prUrl}\n`,
        },
        {
          name: "Bash",
          timestamp: REMENTION_TIME,
          input: { command: `echo "everything is on ${prUrl}"` },
          output: `${prUrl}\n`,
        },
      ],
    });
    const refs = extractArtifactRefs(session, NOW);
    const created = refs.find(
      (r) => r.targetKind === "pull_request" && r.relation === "created"
    );
    assert.ok(created, "expected a created PR ref");
    assert.equal(created?.observedAt, CREATE_TIME);
    assert.notEqual(created?.observedAt, REMENTION_TIME);
    const referenced = refs.find(
      (r) => r.targetKind === "pull_request" && r.relation === "referenced"
    );
    assert.ok(referenced, "re-mention still detected as a referenced PR");
  });

  test("referenced-only PR mention keeps the session-scoped observedAt (mints no marker)", () => {
    const session = makeSession({
      toolUses: [
        {
          name: "Read",
          timestamp: "2026-06-08T10:00:00.000Z",
          input: { file: "README.md" },
          output:
            "See https://github.com/closedloop-ai/closedloop-ai/pull/10 for context.",
        },
      ],
    });
    const prRef = extractArtifactRefs(session, NOW).find(
      (r) => r.targetKind === "pull_request" && r.relation === "referenced"
    );
    assert.ok(prRef);
    assert.equal(prRef?.observedAt, SESSION_STARTED_AT);
    assert.notEqual(prRef?.observedAt, NOW);
  });

  test("a FEAT slug referenced in the transcript is linked to the session (comment 1)", () => {
    const session = makeSession({
      messages: [
        {
          role: "assistant",
          timestamp: null,
          text: "Recap: FEA-3628 — pack-scanner worker, assigned to Marisol.",
        },
      ],
    });
    const featRef = extractArtifactRefs(session, NOW).find(
      (r) =>
        r.targetKind === "closedloop_artifact" &&
        r.targetIdentity === "FEA-3628"
    );
    assert.ok(featRef, "expected a FEA-3628 closedloop_artifact ref");
    assert.equal(featRef?.slug, "FEA-3628");
  });
});

function makeScanTimeRefSession(): NormalizedSession {
  return makeSession({
    gitBranch: "feat/iss-5236-observed-at",
    cwd: "/work/PLN-657",
    slug: "PRD-516",
    toolUses: [
      {
        name: "Bash",
        timestamp: null,
        input: { command: "git log --oneline -1" },
        output: "abc1234 feat: land the thing\n",
      },
    ],
  });
}

describe("ISS-5236: scan-time observed_at is source-derived", () => {
  test("the caller's import clock reaches NO emitted ref", () => {
    const refs = extractArtifactRefs(makeScanTimeRefSession(), NOW);

    assert.ok(
      refs.length > 0,
      "fixture must emit refs for this to mean anything"
    );
    const leaked = refs.filter((r) => r.observedAt === NOW);
    assert.deepEqual(
      leaked.map((r) => `${r.method}:${r.targetIdentity}`),
      [],
      "no ref may carry the import wall clock as its observed_at"
    );
  });

  test("every scan-time ref is stamped with the session's own start", () => {
    const refs = extractArtifactRefs(makeScanTimeRefSession(), NOW);
    const scanTimeMethods = [
      "start_branch",
      "slug_in_cwd",
      "slug_in_session_slug",
    ];

    for (const method of scanTimeMethods) {
      const ref = refs.find((r) => r.method === method);
      assert.ok(ref, `fixture must emit a ${method} ref`);
      assert.equal(
        ref?.observedAt,
        SESSION_STARTED_AT,
        `${method} must be dated from session start, not the import clock`
      );
    }
  });

  test("re-importing the same session at a later clock yields identical observed_at", () => {
    const MUCH_LATER = "2029-09-09T09:09:09.000Z";
    const first = extractArtifactRefs(makeScanTimeRefSession(), NOW);
    const second = extractArtifactRefs(makeScanTimeRefSession(), MUCH_LATER);

    assert.deepEqual(
      second.map((r) => r.observedAt),
      first.map((r) => r.observedAt),
      "a rebuild at a later clock must not move any ref's observed_at"
    );
  });

  test("a ref WITH its own event instant still keeps that instant, not session start", () => {
    const TOOL_TIME = "2024-01-01T06:30:00.000Z";
    const session = makeSession({
      toolUses: [
        {
          name: "Bash",
          timestamp: TOOL_TIME,
          input: { command: "git push -u origin feat/iss-5236" },
        },
      ],
    });
    const branchRef = extractArtifactRefs(session, NOW).find(
      (r) => r.targetKind === "branch" && r.method === "git_push"
    );
    assert.ok(branchRef);
    assert.equal(branchRef?.observedAt, TOOL_TIME);
    assert.notEqual(branchRef?.observedAt, SESSION_STARTED_AT);
    assert.notEqual(branchRef?.observedAt, NOW);
  });
});

describe("ISS-5236: resolveSessionObservedAt precedence", () => {
  test("the session's startedAt wins over the caller's import clock", () => {
    assert.equal(
      resolveSessionObservedAt({ startedAt: SESSION_STARTED_AT }, NOW),
      SESSION_STARTED_AT
    );
  });

  test("a session with no startedAt degrades to the caller's clock, never throws", () => {
    assert.equal(resolveSessionObservedAt({ startedAt: null }, NOW), NOW);
  });

  test("always returns a non-empty string — the column is NOT NULL", () => {
    const resolved = resolveSessionObservedAt({ startedAt: null }, undefined);
    assert.equal(typeof resolved, "string");
    assert.ok(resolved.length > 0);
    assert.ok(
      !Number.isNaN(Date.parse(resolved)),
      "the fallback must still be a parseable instant"
    );
  });
});

describe("ISS-5236: the dedup survivor carries the event instant", () => {
  const MESSAGE_TIME = "2024-01-01T06:30:00.000Z";
  const TOOL_TIME = "2024-01-01T07:45:00.000Z";
  const SLUG = "ISS-5236";
  const SLUG_URL = `https://app.closedloop.ai/my-org/issues/${SLUG}`;

  function inputRefsFor(session: NormalizedSession) {
    return extractArtifactRefs(session, NOW).filter(
      (r) => r.targetIdentity === SLUG && r.relation === "input"
    );
  }

  test("a slug and its URL in one message keep the message instant", () => {
    const refs = inputRefsFor(
      makeSession({
        messages: [
          {
            role: "human",
            timestamp: MESSAGE_TIME,
            text: `${SLUG} — see ${SLUG_URL} for details.`,
          },
        ],
      })
    );
    assert.equal(
      refs.length,
      1,
      "the URL and the bare slug must collapse onto one link row"
    );
    assert.equal(refs[0].confidence, "url_match");
    assert.equal(refs[0].observedAt, MESSAGE_TIME);
    assert.notEqual(refs[0].observedAt, SESSION_STARTED_AT);
    assert.notEqual(refs[0].observedAt, NOW);
  });

  test("a URL in tool input keeps the tool-use instant", () => {
    const refs = inputRefsFor(
      makeSession({
        toolUses: [
          {
            name: "Bash",
            timestamp: TOOL_TIME,
            input: { command: `curl ${SLUG_URL}` },
          },
        ],
      })
    );
    assert.equal(refs.length, 1);
    assert.equal(refs[0].confidence, "url_match");
    assert.equal(refs[0].observedAt, TOOL_TIME);
    assert.notEqual(refs[0].observedAt, NOW);
  });

  test("a URL on an undated message still falls back to session start", () => {
    const refs = inputRefsFor(
      makeSession({
        messages: [{ role: "human", timestamp: null, text: `See ${SLUG_URL}` }],
      })
    );
    assert.equal(refs.length, 1);
    assert.equal(refs[0].observedAt, SESSION_STARTED_AT);
    assert.notEqual(refs[0].observedAt, NOW);
  });
});

describe("ISS-5236: an unparseable source instant is never persisted", () => {
  const JUNK = "not-a-timestamp";

  test("resolveRefObservedAt rejects a junk event instant", () => {
    assert.equal(
      resolveRefObservedAt(JUNK, SESSION_STARTED_AT),
      SESSION_STARTED_AT
    );
    assert.equal(
      resolveRefObservedAt("", SESSION_STARTED_AT),
      SESSION_STARTED_AT
    );
    assert.equal(
      resolveRefObservedAt(null, SESSION_STARTED_AT),
      SESSION_STARTED_AT
    );
  });

  test("resolveRefObservedAt still prefers a real event instant", () => {
    const TOOL_TIME = "2024-01-01T06:30:00.000Z";
    assert.equal(
      resolveRefObservedAt(TOOL_TIME, SESSION_STARTED_AT),
      TOOL_TIME
    );
  });

  test("resolveSessionObservedAt rejects a junk startedAt", () => {
    assert.equal(resolveSessionObservedAt({ startedAt: JUNK }, NOW), NOW);
  });

  test("resolveSessionObservedAt falls past a junk import clock too", () => {
    const resolved = resolveSessionObservedAt({ startedAt: JUNK }, JUNK);
    assert.notEqual(resolved, JUNK);
    assert.ok(Number.isFinite(Date.parse(resolved)));
  });

  test("no emitted ref carries an unparseable observed_at", () => {
    const session = makeSession({
      startedAt: JUNK,
      gitBranch: "feat/ISS-5236-observed-at",
      cwd: "/tmp/ISS-5236",
      messages: [
        { role: "human", timestamp: JUNK, text: "working on ISS-5236" },
      ],
      toolUses: [
        {
          name: "Bash",
          timestamp: JUNK,
          input: { command: "git push -u origin feat/ISS-5236-observed-at" },
        },
      ],
    });
    const refs = extractArtifactRefs(session, NOW);
    assert.ok(refs.length > 0, "the fixture must actually emit refs");
    for (const ref of refs) {
      assert.ok(
        Number.isFinite(Date.parse(ref.observedAt)),
        `${ref.method} emitted an unparseable observed_at: ${ref.observedAt}`
      );
      assert.notEqual(ref.observedAt, JUNK);
    }
  });
});

describe("ISS-5427: the stamped instant is always canonical UTC 'Z'", () => {
  const OFFSET_FORM = "2026-08-06T10:00:00-05:00";
  const OFFSET_FORM_AS_UTC = "2026-08-06T15:00:00.000Z";

  test("resolveSessionObservedAt canonicalizes an offset-form startedAt", () => {
    const resolved = resolveSessionObservedAt({ startedAt: OFFSET_FORM }, NOW);
    assert.equal(resolved, OFFSET_FORM_AS_UTC);
    assert.ok(isCanonicalUtcTimestamp(resolved));
    assert.equal(Date.parse(resolved), Date.parse(OFFSET_FORM));
  });

  test("resolveSessionObservedAt canonicalizes an offset-form import clock", () => {
    const resolved = resolveSessionObservedAt({ startedAt: null }, OFFSET_FORM);
    assert.equal(resolved, OFFSET_FORM_AS_UTC);
  });

  test("resolveRefObservedAt canonicalizes an offset-form event instant", () => {
    const resolved = resolveRefObservedAt(OFFSET_FORM, SESSION_STARTED_AT);
    assert.equal(resolved, OFFSET_FORM_AS_UTC);
    assert.equal(Date.parse(resolved), Date.parse(OFFSET_FORM));
  });

  test("a whole-second 'Z' instant is widened to millisecond precision", () => {
    assert.equal(
      resolveRefObservedAt("2026-08-06T15:00:00Z", SESSION_STARTED_AT),
      "2026-08-06T15:00:00.000Z"
    );
  });

  test("an offset-form push ref sorts AFTER an earlier canonical one", () => {
    const earlierInstant = "2026-08-06T12:00:00.000Z";
    const stamped = resolveRefObservedAt(OFFSET_FORM, SESSION_STARTED_AT);
    assert.ok(
      Date.parse(earlierInstant) < Date.parse(OFFSET_FORM),
      "fixture must pin the canonical value as the EARLIER instant"
    );
    assert.ok(
      earlierInstant < stamped,
      "lexical order must now agree with chronological order"
    );
    assert.ok(
      OFFSET_FORM < earlierInstant,
      "the raw offset form must be the case that sorted wrong"
    );
  });

  test("every ref an offset-form session emits is canonical", () => {
    const session = makeSession({
      startedAt: OFFSET_FORM,
      gitBranch: "feat/ISS-5427-observed-at",
      cwd: "/tmp/ISS-5427",
      messages: [
        { role: "human", timestamp: OFFSET_FORM, text: "working on ISS-5427" },
      ],
      toolUses: [
        {
          name: "Bash",
          timestamp: OFFSET_FORM,
          input: { command: "git push -u origin feat/ISS-5427-observed-at" },
        },
      ],
    });
    const refs = extractArtifactRefs(session, NOW);
    assert.ok(refs.length > 0, "the fixture must actually emit refs");
    for (const ref of refs) {
      assert.ok(
        isCanonicalUtcTimestamp(ref.observedAt),
        `${ref.method} emitted a non-canonical observed_at: ${ref.observedAt}`
      );
    }
  });
});
