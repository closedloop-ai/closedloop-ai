import type { PrismaClient } from "@repo/database";
import { describe, expect, it, vi } from "vitest";
import type { VibeSeedContext } from "../stage";
import { baseCommentRank, relabelBaseSeedComments } from "./base-seed-comments";
import type { SeedRoster } from "./base-seed-plan";

describe("baseCommentRank (ISS-13164)", () => {
  it("ranks the fixed comments first, in the base seed's order", () => {
    expect(baseCommentRank("Initial feedback on this document. More.")).toBe(0);
    expect(baseCommentRank("GitHub PR review comment on line 3")).toBe(4);
  });

  it("ranks scaled comments after them by their number, not by text order", () => {
    expect(baseCommentRank("Scaled seed comment 2.")).toBe(7);
    expect(baseCommentRank("Scaled seed comment 10.")).toBe(15);
    expect(baseCommentRank("Scaled seed comment 2.")).toBeLessThan(
      baseCommentRank("Scaled seed comment 10.")
    );
  });

  it("ranks anything else last", () => {
    expect(baseCommentRank(null)).toBe(Number.POSITIVE_INFINITY);
    expect(baseCommentRank("A reply")).toBe(Number.POSITIVE_INFINITY);
  });
});

describe("relabelBaseSeedComments", () => {
  it("assigns authors by base comment rank when thread ids order the other way", async () => {
    const commentUpdate = vi.fn(
      async (_input: {
        where: { id: string };
        data: { authorId: string };
      }) => ({
        id: "updated",
      })
    );
    const threadUpdate = vi.fn(
      async (_input: {
        where: { id: string };
        data: { createdById: string };
      }) => ({ id: "updated" })
    );
    const findMany = vi.fn((input: { where: { threadId?: string } }) => {
      if (input.where.threadId) {
        return Promise.resolve([{ id: `comment-${input.where.threadId}` }]);
      }
      return Promise.resolve([
        {
          id: "comment-thread-a",
          threadId: "thread-a",
          plainText: "Scaled seed comment 10.",
          thread: { artifactId: "artifact", resolvedAt: null },
        },
        {
          id: "comment-thread-z",
          threadId: "thread-z",
          plainText: "Scaled seed comment 2.",
          thread: { artifactId: "artifact", resolvedAt: null },
        },
      ]);
    });
    const prisma = {
      comment: { findMany, update: commentUpdate },
      commentThread: { update: threadUpdate },
      commentAttachment: { findMany: vi.fn(async () => []) },
      user: { findUnique: vi.fn(async () => null) },
    } as unknown as PrismaClient;
    const context: VibeSeedContext = {
      prisma,
      organizationId: "organization",
      userId: "admin",
      desktopStorePath: null,
      corpusShiftMs: 0,
      desktopAuth: null,
      now: new Date("2026-10-05T12:00:00.000Z"),
      log: () => undefined,
    };
    const roster: SeedRoster = {
      admin: "admin",
      pms: ["pm"],
      engineers: ["engineer"],
      designers: ["designer"],
    };

    await expect(
      relabelBaseSeedComments(context, roster, new Map())
    ).resolves.toBe(2);

    expect(
      commentUpdate.mock.calls.map(([input]) => [
        input.where.id,
        input.data.authorId,
      ])
    ).toEqual([
      ["comment-thread-z", "pm"],
      ["comment-thread-a", "engineer"],
    ]);
    expect(
      threadUpdate.mock.calls.map(([input]) => [
        input.where.id,
        input.data.createdById,
      ])
    ).toEqual([
      ["thread-z", "pm"],
      ["thread-a", "engineer"],
    ]);
  });
});
