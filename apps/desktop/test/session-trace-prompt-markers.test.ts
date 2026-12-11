import assert from "node:assert/strict";
import { test } from "vitest";
import {
  buildSessionTraceSyncFields,
  buildTraceTimelineRows,
} from "../src/main/database/session-trace.js";
import { baseSessionTraceInput as baseInput } from "./session-trace-test-utils.js";

const promptMarkers = (
  fields: ReturnType<typeof buildSessionTraceSyncFields>
) => (fields.markers ?? []).filter((marker) => marker.kind === "prompt");

test("meta-only /login session (transcript, 0 human turns) emits NO prompt markers", () => {
  const fields = buildSessionTraceSyncFields(
    baseInput({
      startedAt: "2026-06-07T12:00:00.000Z",
      endedAt: "2026-06-07T12:01:00.000Z",
      updatedAt: "2026-06-07T12:01:00.000Z",
      metadata: { messages: [] },
      timelineRows: [
        {
          eventType: "UserPromptSubmit",
          toolName: null,
          createdAt: "2026-06-07T12:00:00.000Z",
          label: "/login",
        },
        {
          eventType: "UserPromptSubmit",
          toolName: null,
          createdAt: "2026-06-07T12:00:30.000Z",
          label: "/login",
        },
      ],
    })
  );

  assert.equal(
    promptMarkers(fields).length,
    0,
    "a meta-only session with humanTurns=0 must render zero human prompt markers"
  );
});

test("normal session with a real human turn still renders its prompt marker", () => {
  const fields = buildSessionTraceSyncFields(
    baseInput({
      startedAt: "2026-06-07T12:00:00.000Z",
      endedAt: "2026-06-07T12:05:00.000Z",
      updatedAt: "2026-06-07T12:05:00.000Z",
      metadata: {
        messages: [{ role: "human", timestamp: "2026-06-07T12:00:00.000Z" }],
      },
      timelineRows: [
        {
          eventType: "UserMessage",
          toolName: null,
          createdAt: "2026-06-07T12:00:00.000Z",
          label: "Prompt",
        },
        {
          eventType: "AssistantMessage",
          toolName: null,
          createdAt: "2026-06-07T12:02:00.000Z",
          label: "opus",
        },
      ],
    })
  );

  assert.equal(
    promptMarkers(fields).length,
    1,
    "a real human turn must still surface its prompt marker"
  );
});

test("transcript-present session drops duplicate UserPromptSubmit hook markers", () => {
  const fields = buildSessionTraceSyncFields(
    baseInput({
      startedAt: "2026-06-07T12:00:00.000Z",
      endedAt: "2026-06-07T12:05:00.000Z",
      updatedAt: "2026-06-07T12:05:00.000Z",
      metadata: {
        messages: [{ role: "human", timestamp: "2026-06-07T12:00:00.000Z" }],
      },
      timelineRows: [
        {
          eventType: "UserMessage",
          toolName: null,
          createdAt: "2026-06-07T12:00:00.000Z",
          label: "Prompt",
        },
        {
          eventType: "UserPromptSubmit",
          toolName: null,
          createdAt: "2026-06-07T12:00:00.000Z",
          label: "prompt",
        },
      ],
    })
  );

  assert.equal(
    promptMarkers(fields).length,
    1,
    "the hook UserPromptSubmit twin must not add a second prompt marker"
  );
});

test("transcript-less (hook-only live) session still surfaces UserPromptSubmit markers", () => {
  const fields = buildSessionTraceSyncFields(
    baseInput({
      startedAt: "2026-06-07T12:00:00.000Z",
      endedAt: "2026-06-07T12:05:00.000Z",
      updatedAt: "2026-06-07T12:05:00.000Z",
      metadata: null,
      timelineRows: [
        {
          eventType: "UserPromptSubmit",
          toolName: null,
          createdAt: "2026-06-07T12:00:00.000Z",
          label: "prompt",
        },
      ],
    })
  );

  assert.equal(
    promptMarkers(fields).length,
    1,
    "a hook-only session with no transcript keeps its UserPromptSubmit prompt marker"
  );
});

test("FEA-3594: /exit human turn is NOT rendered as a prompt marker", () => {
  const fields = buildSessionTraceSyncFields(
    baseInput({
      startedAt: "2026-07-18T19:09:00.000Z",
      endedAt: "2026-07-20T23:11:00.000Z",
      updatedAt: "2026-07-20T23:11:00.000Z",
      metadata: {
        messages: [
          { timestamp: "2026-07-18T19:09:18.000Z", role: "human" },
          {
            timestamp: "2026-07-18T19:09:25.000Z",
            role: "assistant",
            model: "opus",
          },
          { timestamp: "2026-07-20T15:05:00.000Z", role: "human" },
        ],
        slashCommands: [
          { name: "/exit", timestamp: "2026-07-20T15:05:00.000Z" },
        ],
      },
      timelineRows: [
        {
          eventType: "UserMessage",
          toolName: null,
          createdAt: "2026-07-18T19:09:18.000Z",
          label: "Prompt",
        },
        {
          eventType: "AssistantMessage",
          toolName: null,
          createdAt: "2026-07-18T19:09:25.000Z",
          label: "opus",
        },
        {
          eventType: "UserMessage",
          toolName: null,
          createdAt: "2026-07-20T15:05:00.000Z",
          label: "/exit",
        },
      ],
    })
  );

  const prompts = (fields.markers ?? []).filter((m) => m.kind === "prompt");
  assert.equal(
    prompts.length,
    1,
    "only the real kickoff prompt should be a marker, not /exit"
  );
});

function forkMetadata(stamped: boolean) {
  const replayed = stamped ? { isForkReplayed: true } : {};
  return {
    messages: [
      {
        role: "human",
        timestamp: "2026-08-31T19:59:53.393Z",
        text: "the parent's first prompt",
        ...replayed,
      },
      {
        role: "human",
        timestamp: "2026-08-31T20:10:00.000Z",
        text: "the parent's second prompt",
        ...replayed,
      },
      {
        role: "human",
        timestamp: "2026-08-31T20:33:14.913Z",
        text: "the fork's own prompt",
      },
    ],
  };
}

function forkPromptMarkers(stamped: boolean) {
  const timelineRows = buildTraceTimelineRows(forkMetadata(stamped), []);
  return {
    timelineRows,
    markers: promptMarkers(
      buildSessionTraceSyncFields(
        baseInput({
          startedAt: "2026-08-31T19:59:53.393Z",
          endedAt: "2026-08-31T20:34:47.267Z",
          updatedAt: "2026-08-31T20:34:47.267Z",
          metadata: forkMetadata(stamped),
          timelineRows,
        })
      )
    ),
  };
}

test("a fork's replayed parent prompts render, but earn no prompt marker", () => {
  const { timelineRows, markers } = forkPromptMarkers(true);

  assert.equal(
    timelineRows.filter((row) => row.eventType === "UserMessage").length,
    3,
    "all three human turns stay on the timeline"
  );
  assert.equal(
    markers.length,
    1,
    "only the fork's own prompt is this session's steering; the other two are the parent's"
  );
});

test("unstamped, the very same three rows are all prompt markers", () => {
  const { timelineRows, markers } = forkPromptMarkers(false);

  assert.equal(timelineRows.length, 3);
  assert.equal(
    markers.length,
    3,
    "with no fork stamp every human row is this session's own prompt"
  );
});
