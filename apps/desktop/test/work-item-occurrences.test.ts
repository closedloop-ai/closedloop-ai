import assert from "node:assert/strict";
import { test } from "vitest";
import { extractWorkItemOccurrences } from "../src/main/collectors/parsing/work-item-occurrences.js";
import {
  createNormalizedSession,
  type NormalizedSession,
} from "../src/main/collectors/types.js";

const T0 = "2026-07-01T10:00:00.000Z";
const T1 = "2026-07-01T10:05:00.000Z";
const ms = (iso: string) => Date.parse(iso);

function sessionWith(overrides: Partial<NormalizedSession>): NormalizedSession {
  return createNormalizedSession({ sessionId: "s", ...overrides });
}

test("a slug in a message is an occurrence at that message's time", () => {
  const occurrences = extractWorkItemOccurrences(
    sessionWith({
      messages: [{ role: "human", timestamp: T0, text: "start on FEA-1224" }],
    })
  );
  assert.deepEqual(occurrences, [{ slug: "FEA-1224", occurredAtMs: ms(T0) }]);
});

test("a slug in a tool INPUT is an occurrence at that tool's time", () => {
  const occurrences = extractWorkItemOccurrences(
    sessionWith({
      toolUses: [
        {
          name: "Bash",
          timestamp: T1,
          input: { command: 'git commit -m "FEA-1224: fix"' },
        },
      ],
    })
  );
  assert.deepEqual(occurrences, [{ slug: "FEA-1224", occurredAtMs: ms(T1) }]);
});

test("a slug in tool OUTPUT is NOT an occurrence", () => {
  const occurrences = extractWorkItemOccurrences(
    sessionWith({
      toolUses: [
        {
          name: "Read",
          timestamp: T1,
          input: { file_path: "/repo/src/app.ts" },
          output: "// see FEA-1189 for context",
        },
      ],
    })
  );
  assert.deepEqual(occurrences, []);
});

test("a slug inside a code fence is not an occurrence", () => {
  const occurrences = extractWorkItemOccurrences(
    sessionWith({
      messages: [
        {
          role: "assistant",
          timestamp: T0,
          text: "example:\n```\nFEA-1189 in a fence\n```\n",
        },
      ],
    })
  );
  assert.deepEqual(occurrences, []);
});

test("a record with no usable timestamp is dropped, not guessed at", () => {
  const occurrences = extractWorkItemOccurrences(
    sessionWith({
      messages: [
        { role: "human", timestamp: "not-a-date", text: "FEA-1224" },
        { role: "human", timestamp: T0, text: "FEA-1224" },
      ],
    })
  );
  assert.deepEqual(occurrences, [{ slug: "FEA-1224", occurredAtMs: ms(T0) }]);
});

test("every mention is kept, so downstream can count dominance", () => {
  const occurrences = extractWorkItemOccurrences(
    sessionWith({
      messages: [
        { role: "human", timestamp: T0, text: "FEA-1224 and FEA-1224 again" },
      ],
    })
  );
  assert.equal(occurrences.length, 2);
});

test("occurrences are time-ordered regardless of input order", () => {
  const occurrences = extractWorkItemOccurrences(
    sessionWith({
      messages: [{ role: "human", timestamp: T1, text: "PLN-900" }],
      toolUses: [
        { name: "Bash", timestamp: T0, input: { command: "echo FEA-1224" } },
      ],
    })
  );
  assert.deepEqual(occurrences, [
    { slug: "FEA-1224", occurredAtMs: ms(T0) },
    { slug: "PLN-900", occurredAtMs: ms(T1) },
  ]);
});

test("a slug spelled lower-case in a branch name is an occurrence", () => {
  const occurrences = extractWorkItemOccurrences(
    sessionWith({
      toolUses: [
        {
          name: "Bash",
          timestamp: T0,
          input: { command: "git checkout -b ci/pause-arm-shadow-fea-2172" },
        },
      ],
    })
  );
  assert.deepEqual(occurrences, [{ slug: "FEA-2172", occurredAtMs: ms(T0) }]);
});

test("mixed-case spellings of one slug collapse to a single upper-case identity", () => {
  const occurrences = extractWorkItemOccurrences(
    sessionWith({
      messages: [{ role: "human", timestamp: T0, text: "land PLN-42 today" }],
      toolUses: [
        {
          name: "Bash",
          timestamp: T0,
          input: { command: "git worktree add ../wt-pln-42 feat/Pln-42" },
        },
      ],
    })
  );
  assert.deepEqual(
    occurrences.map((occurrence) => occurrence.slug),
    ["PLN-42", "PLN-42", "PLN-42"]
  );
});

test("a non-work-item slug family is still emitted; the resolver gates families", () => {
  const occurrences = extractWorkItemOccurrences(
    sessionWith({
      messages: [{ role: "human", timestamp: T0, text: "see PRO-7" }],
    })
  );
  assert.deepEqual(occurrences, [{ slug: "PRO-7", occurredAtMs: ms(T0) }]);
});
