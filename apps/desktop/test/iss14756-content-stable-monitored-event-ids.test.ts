import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { BranchActivityEvidenceCompleteness } from "@repo/api/src/types/branch-activity";
import { ArtifactRefTargetKind } from "@repo/api/src/types/session-artifact-link";
import {
  MonitoredSessionActivityEventKind,
  syncedMonitoredSessionActivitySchema,
} from "@repo/api/src/types/session-monitored-activity";
import { parseClaudeTranscript } from "@repo/lib/harness/claude/parse-claude";
import { describe, test } from "vitest";
import { extractArtifactRefs } from "../src/main/collectors/parsing/artifact-ref-extractor.js";
import type { NormalizedSession } from "../src/main/collectors/types.js";
import {
  monitoredActivityCarrierFor as carrierFor,
  makeMonitoredActivityTestSession as makeSession,
  MONITORED_ACTIVITY_TEST_REPOSITORY as REPOSITORY,
  monitoredActivityRefFor as refFor,
} from "./support/monitored-session-activity-fixtures.js";

const PR_NUMBER = 5387;
const PR_IDENTITY = `${REPOSITORY}#${PR_NUMBER}`;
const PR_URL = `https://github.com/${REPOSITORY}/pull/${PR_NUMBER}`;
const PR_TARGET_KEY = `pull_request:${REPOSITORY}#${PR_NUMBER}`;
const SOURCE_EVENT_ID_SHAPE = /^monitored_session_v1:[0-9a-f]{64}$/;
const SERVER_SOURCE_EVENT_ID_MAX_CHARS = 300;

const OPENING_AT = "2026-10-20T09:00:00.000Z";
const QUEUED_AT = "2026-10-20T09:00:30.000Z";
const FIRST_MENTION_AT = "2026-10-20T09:01:00.000Z";
const SECOND_MENTION_AT = "2026-10-20T09:05:00.000Z";

const userLine = (uuid: string, timestamp: string, content: string) =>
  JSON.stringify({
    type: "user",
    uuid,
    timestamp,
    cwd: "/workspace/project",
    message: { role: "user", content },
  });

const QUEUED_PROMPT_LINE = JSON.stringify({
  type: "attachment",
  userType: "external",
  uuid: "q-1",
  timestamp: QUEUED_AT,
  attachment: {
    type: "queued_command",
    commandMode: "prompt",
    prompt: "also run the desktop suite",
  },
});

const TRANSCRIPT = [
  userLine("u-1", OPENING_AT, "start on the sync lane"),
  userLine("u-2", FIRST_MENTION_AT, `Please review ${PR_URL}`),
  userLine("u-3", SECOND_MENTION_AT, `CI is green on ${PR_URL} now`),
];

const TRANSCRIPT_WITH_QUEUED_PROMPT = [
  TRANSCRIPT[0],
  QUEUED_PROMPT_LINE,
  ...TRANSCRIPT.slice(1),
];

describe("ISS-14756 content-derived monitored event ids", () => {
  test("re-parsing a session with an inserted queued prompt keeps every event id", async () => {
    const before = await parseOrThrow(TRANSCRIPT, "iss-14756-before");
    const after = await parseOrThrow(
      TRANSCRIPT_WITH_QUEUED_PROMPT,
      "iss-14756-after"
    );

    assert.deepEqual(
      [mentionIndexes(before), mentionIndexes(after)],
      [
        [1, 2],
        [2, 3],
      ],
      "the queued prompt must renumber both mentions, or this case proves nothing"
    );
    const beforeEvents = prEvents(before);
    assert.deepEqual(
      beforeEvents.map(({ kind, occurredAt }) => ({ kind, occurredAt })),
      [SECOND_MENTION_AT, FIRST_MENTION_AT].map((occurredAt) => ({
        kind: MonitoredSessionActivityEventKind.UserReference,
        occurredAt,
      }))
    );
    assert.deepEqual(prEvents(after), beforeEvents);
  });

  test("two different messages citing one PR get two ids, even at one instant", () => {
    const refs = extractArtifactRefs(
      makeSession({
        messages: [
          {
            role: "human",
            timestamp: FIRST_MENTION_AT,
            text: `Please review ${PR_URL}`,
          },
          {
            role: "human",
            timestamp: FIRST_MENTION_AT,
            text: `Also rebase ${PR_URL}`,
          },
          {
            role: "human",
            timestamp: SECOND_MENTION_AT,
            text: `Please review ${PR_URL}`,
          },
        ],
      })
    );
    const events = carrierFor(
      refFor(refs, ArtifactRefTargetKind.PullRequest, PR_IDENTITY)
    ).events;

    assert.equal(new Set(events.map((event) => event.sourceEventId)).size, 3);
    assert.deepEqual(events.map((event) => event.occurredAt).sort(), [
      FIRST_MENTION_AT,
      FIRST_MENTION_AT,
      SECOND_MENTION_AT,
    ]);
  });

  test("the cloud boundary accepts content ids and installed desktops' positional ids", async () => {
    const session = await parseOrThrow(TRANSCRIPT, "iss-14756-skew");
    const contentEvent = prEvents(session).find(
      (event) => event.occurredAt === FIRST_MENTION_AT
    );
    assert.ok(contentEvent);
    const positionalEvent = {
      ...contentEvent,
      sourceEventId: positionalSourceEventId(mentionIndexes(session)[0]),
    };
    assert.match(contentEvent.sourceEventId, SOURCE_EVENT_ID_SHAPE);
    assert.match(positionalEvent.sourceEventId, SOURCE_EVENT_ID_SHAPE);
    assert.notEqual(contentEvent.sourceEventId, positionalEvent.sourceEventId);

    const accepted = syncedMonitoredSessionActivitySchema.parse({
      completeness: BranchActivityEvidenceCompleteness.Complete,
      events: [contentEvent, positionalEvent],
    });

    assert.equal(
      accepted?.completeness,
      BranchActivityEvidenceCompleteness.Complete
    );
    assert.deepEqual(
      accepted?.events.map((event) => event.sourceEventId).sort(),
      [contentEvent.sourceEventId, positionalEvent.sourceEventId].sort()
    );
  });

  test("the cloud boundary still drops malformed ids beside valid ones", async () => {
    const [contentEvent] = prEvents(
      await parseOrThrow(TRANSCRIPT, "iss-14756-malformed")
    );
    const malformed = [
      "",
      "   ",
      "x".repeat(SERVER_SOURCE_EVENT_ID_MAX_CHARS + 1),
    ].map((sourceEventId) => ({ ...contentEvent, sourceEventId }));

    const accepted = syncedMonitoredSessionActivitySchema.parse({
      completeness: BranchActivityEvidenceCompleteness.Complete,
      events: [contentEvent, ...malformed],
    });

    assert.equal(
      accepted?.completeness,
      BranchActivityEvidenceCompleteness.Partial
    );
    assert.deepEqual(
      accepted?.events.map((event) => event.sourceEventId),
      [contentEvent.sourceEventId]
    );
  });
});

async function parseOrThrow(
  lines: string[],
  sessionId: string
): Promise<NormalizedSession> {
  const session = await parseClaudeTranscript(lines, { sessionId });
  if (!session) {
    throw new Error(`expected ${sessionId} to parse`);
  }
  return session;
}

function mentionIndexes(session: NormalizedSession): number[] {
  return session.messages.flatMap((message, index) =>
    message.text?.includes(PR_URL) ? [index] : []
  );
}

function prEvents(session: NormalizedSession) {
  return carrierFor(
    refFor(
      extractArtifactRefs(session),
      ArtifactRefTargetKind.PullRequest,
      PR_IDENTITY
    )
  ).events;
}

function positionalSourceEventId(index: number): string {
  const digest = createHash("sha256")
    .update(`message:${index}\u0000${PR_TARGET_KEY}`)
    .digest("hex");
  return `monitored_session_v1:${digest}`;
}
