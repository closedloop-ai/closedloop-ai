/**
 * @file usage-facet-projections.test.ts
 * @description ISS-10851 — the LIVE facet projections' published order.
 *
 * This module had no test file at all, so every tiebreak clause in it could be
 * deleted without a suite going red. The cases below are the counterfactual:
 * each feeds EQUAL leading sort keys (session count; cost for `byModel`) in an
 * input order that is the reverse of the published one, so each one fails on
 * exactly the deletion it names.
 */
import type { BasicUser } from "@repo/api/src/types/user";
import { describe, expect, it } from "vitest";
import {
  buildUsageByHarness,
  buildUsageByModel,
  buildUsageByRepository,
  buildUsageByUser,
} from "./usage-facet-projections";

const TIED = 7;

const sums = () => ({
  _count: { _all: TIED },
  _sum: {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    estimatedCost: 0,
  },
});

const user = (id: string): BasicUser =>
  ({
    id,
    email: `${id}@example.com`,
    firstName: "Test",
    lastName: "User",
    avatarUrl: null,
  }) as BasicUser;

const USERS = new Map([
  ["u-a", user("u-a")],
  ["u-b", user("u-b")],
  ["u-c", user("u-c")],
]);

describe("buildUsageByUser", () => {
  it("orders a session-count tie by userId, not by the input order", () => {
    const out = buildUsageByUser(
      [
        { userId: "u-c", ...sums() },
        { userId: "u-a", ...sums() },
        { userId: "u-b", ...sums() },
      ],
      USERS
    );
    expect(out.map((r) => r.userId)).toEqual(["u-a", "u-b", "u-c"]);

    expect(new Set(out.map((r) => r.userName)).size).toBe(1);
  });

  it("still ranks a higher session count above the tiebreak", () => {
    const out = buildUsageByUser(
      [
        { userId: "u-a", ...sums() },
        { userId: "u-c", _count: { _all: TIED + 1 }, _sum: sums()._sum },
      ],
      USERS
    );

    expect(out.map((r) => r.userId)).toEqual(["u-c", "u-a"]);
  });
});

describe("buildUsageByHarness", () => {
  it("orders a session-count tie by harness", () => {
    const out = buildUsageByHarness([
      { harness: "codex", ...sums() },
      { harness: "claude", ...sums() },
    ]);
    expect(out.map((r) => r.harness)).toEqual(["claude", "codex"]);
  });
});

describe("buildUsageByModel", () => {
  it("orders a cost tie by model (ISS-14688)", () => {
    const out = buildUsageByModel([
      { model: "claude-sonnet-4", ...sums() },
      { model: "claude-opus-4", ...sums() },
    ]);
    expect(out.map((r) => r.model)).toEqual([
      "claude-opus-4",
      "claude-sonnet-4",
    ]);
  });
});

describe("buildUsageByRepository", () => {
  it("orders a session-count tie by repositoryFullName", () => {
    const out = buildUsageByRepository([
      {
        repositoryFullName: "o/z",
        _count: { _all: TIED },
        _sum: { inputTokens: 0, outputTokens: 0, estimatedCost: 0 },
      },
      {
        repositoryFullName: "o/a",
        _count: { _all: TIED },
        _sum: { inputTokens: 0, outputTokens: 0, estimatedCost: 0 },
      },
    ]);
    expect(out.map((r) => r.repositoryFullName)).toEqual(["o/a", "o/z"]);
  });
});
