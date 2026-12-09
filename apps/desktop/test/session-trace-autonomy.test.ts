import assert from "node:assert/strict";
import { test } from "vitest";
import { buildSessionTraceSyncFields } from "../src/main/database/session-trace.js";
import {
  baseSessionTraceInput as baseInput,
  traceTokenEvent,
} from "./session-trace-test-utils.js";

const promptRow = (createdAt: string) => ({
  eventType: "UserMessage",
  toolName: null,
  createdAt,
  label: "Prompt",
});

const agentRow = (createdAt: string) => ({
  eventType: "AssistantMessage",
  toolName: null,
  createdAt,
  label: "opus",
});

const hookPromptRow = (createdAt: string) => ({
  eventType: "UserPromptSubmit",
  toolName: null,
  createdAt,
  label: "Prompt",
});

test("human prompts are excluded from the agent activity stream", () => {
  const fields = buildSessionTraceSyncFields(
    baseInput({
      startedAt: "2026-06-07T12:00:00.000Z",
      updatedAt: "2026-06-07T12:10:00.000Z",
      endedAt: "2026-06-07T12:10:00.000Z",
      metadata: {
        messages: [
          { role: "human", timestamp: "2026-06-07T12:00:00.000Z" },
          { role: "assistant", timestamp: "2026-06-07T12:05:00.000Z" },
          { role: "human", timestamp: "2026-06-07T12:10:00.000Z" },
        ],
      },
      timelineRows: [
        promptRow("2026-06-07T12:00:00.000Z"),
        agentRow("2026-06-07T12:05:00.000Z"),
        promptRow("2026-06-07T12:10:00.000Z"),
      ],
    })
  );

  assert.equal(fields.autonomy, 50);
  assert.equal(fields.steeringEpisodes, 1);
});

test("FEA-3671: a UserPromptSubmit hook twin is not counted as agent work", () => {
  const fields = buildSessionTraceSyncFields(
    baseInput({
      startedAt: "2026-06-07T12:00:00.000Z",
      updatedAt: "2026-06-07T12:10:00.000Z",
      endedAt: "2026-06-07T12:10:00.000Z",
      metadata: {
        messages: [
          { role: "human", timestamp: "2026-06-07T12:00:00.000Z" },
          { role: "assistant", timestamp: "2026-06-07T12:05:00.000Z" },
          { role: "human", timestamp: "2026-06-07T12:10:00.000Z" },
        ],
      },
      timelineRows: [
        promptRow("2026-06-07T12:00:00.000Z"),
        hookPromptRow("2026-06-07T12:00:00.000Z"),
        agentRow("2026-06-07T12:05:00.000Z"),
        promptRow("2026-06-07T12:10:00.000Z"),
        hookPromptRow("2026-06-07T12:10:00.000Z"),
      ],
    })
  );

  assert.equal(fields.autonomy, 50);
  assert.equal(fields.steeringEpisodes, 1);
});

test("FEA-3671: a hook-only session (no transcript) is scored, not left Unknown", () => {
  const fields = buildSessionTraceSyncFields(
    baseInput({
      startedAt: "2026-06-07T12:00:00.000Z",
      updatedAt: "2026-06-07T12:10:00.000Z",
      endedAt: "2026-06-07T12:10:00.000Z",
      metadata: {},
      timelineRows: [
        hookPromptRow("2026-06-07T12:00:00.000Z"),
        agentRow("2026-06-07T12:05:00.000Z"),
        hookPromptRow("2026-06-07T12:10:00.000Z"),
      ],
    })
  );

  assert.notEqual(fields.autonomy, null);
  assert.equal(fields.autonomy, 50);
  assert.equal(fields.steeringEpisodes, 1);
});

test("token events count as agent activity", () => {
  const fields = buildSessionTraceSyncFields(
    baseInput({
      startedAt: "2026-06-07T12:00:00.000Z",
      updatedAt: "2026-06-07T12:10:00.000Z",
      endedAt: "2026-06-07T12:10:00.000Z",
      metadata: {
        messages: [
          { role: "human", timestamp: "2026-06-07T12:00:00.000Z" },
          { role: "human", timestamp: "2026-06-07T12:10:00.000Z" },
        ],
      },
      timelineRows: [
        promptRow("2026-06-07T12:00:00.000Z"),
        promptRow("2026-06-07T12:10:00.000Z"),
      ],
      tokenEvents: [traceTokenEvent("2026-06-07T12:05:00.000Z")],
    })
  );

  assert.equal(fields.autonomy, 50);
});

test("a session ending on a human turn is scored, not blanked", () => {
  const fields = buildSessionTraceSyncFields(
    baseInput({
      startedAt: "2026-06-07T12:00:00.000Z",
      updatedAt: "2026-06-07T12:20:00.000Z",
      endedAt: null,
      metadata: {
        messages: [
          { role: "human", timestamp: "2026-06-07T12:00:00.000Z" },
          { role: "assistant", timestamp: "2026-06-07T12:02:00.000Z" },
          { role: "human", timestamp: "2026-06-07T12:04:00.000Z" },
        ],
      },
      timelineRows: [
        promptRow("2026-06-07T12:00:00.000Z"),
        agentRow("2026-06-07T12:02:00.000Z"),
        promptRow("2026-06-07T12:04:00.000Z"),
      ],
    })
  );

  assert.notEqual(fields.autonomy, null);
  assert.equal(fields.autonomy, 50);
});

test("a human prompt with no agent response scores 0, not null", () => {
  const fields = buildSessionTraceSyncFields(
    baseInput({
      startedAt: "2026-06-07T12:00:00.000Z",
      updatedAt: "2026-06-07T12:10:00.000Z",
      endedAt: "2026-06-07T12:10:00.000Z",
      metadata: {
        messages: [
          { role: "human", timestamp: "2026-06-07T12:00:00.000Z" },
          { role: "human", timestamp: "2026-06-07T12:10:00.000Z" },
        ],
      },
      timelineRows: [
        promptRow("2026-06-07T12:00:00.000Z"),
        promptRow("2026-06-07T12:10:00.000Z"),
      ],
    })
  );

  assert.equal(fields.autonomy, 0);
  assert.equal(fields.steeringEpisodes, 1);
});

test("an sdk-launched entrypoint is treated as headless and scores fully agentic", () => {
  const fields = buildSessionTraceSyncFields(
    baseInput({
      startedAt: "2026-06-07T12:00:00.000Z",
      updatedAt: "2026-06-07T12:10:00.000Z",
      endedAt: "2026-06-07T12:10:00.000Z",
      metadata: {
        entrypoint: "sdk-ts",
        messages: [
          { role: "human", timestamp: "2026-06-07T12:00:00.000Z" },
          { role: "assistant", timestamp: "2026-06-07T12:05:00.000Z" },
          { role: "human", timestamp: "2026-06-07T12:10:00.000Z" },
        ],
      },
      timelineRows: [
        promptRow("2026-06-07T12:00:00.000Z"),
        agentRow("2026-06-07T12:05:00.000Z"),
        promptRow("2026-06-07T12:10:00.000Z"),
      ],
    })
  );

  assert.equal(fields.autonomy, 100);
  assert.equal(fields.steeringEpisodes, 0);
});

test("FEA-3594: /exit row excluded from promptTimestamps — does not inflate steeringEpisodes", () => {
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
          {
            timestamp: "2026-07-19T06:00:00.000Z",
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
          eventType: "AssistantMessage",
          toolName: null,
          createdAt: "2026-07-19T06:00:00.000Z",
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

  assert.equal(
    fields.steeringEpisodes,
    0,
    "/exit must not inflate steering episodes"
  );
});

test("FEA-3781: bypassPermissions alone no longer asserts a session is autonomous", () => {
  const fields = buildSessionTraceSyncFields(
    baseInput({
      startedAt: "2026-06-07T12:00:00.000Z",
      updatedAt: "2026-06-07T12:10:00.000Z",
      endedAt: "2026-06-07T12:10:00.000Z",
      metadata: {
        entrypoint: "cli",
        permissionMode: "bypassPermissions",
        messages: [
          { role: "human", timestamp: "2026-06-07T12:00:00.000Z" },
          { role: "assistant", timestamp: "2026-06-07T12:05:00.000Z" },
          { role: "human", timestamp: "2026-06-07T12:10:00.000Z" },
        ],
      },
      timelineRows: [
        promptRow("2026-06-07T12:00:00.000Z"),
        agentRow("2026-06-07T12:05:00.000Z"),
        promptRow("2026-06-07T12:10:00.000Z"),
      ],
    })
  );

  assert.equal(fields.autonomy, 50);
  assert.equal(fields.steeringEpisodes, 1);
});
