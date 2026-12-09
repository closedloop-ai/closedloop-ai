import { describe, expect, it } from "vitest";
import { newCommentIds } from "../new-thread-comments";

const VIEWER = "me";

function comment(id: string, authorId: string, createdAt: string) {
  return {
    id,
    author: { id: authorId, name: null, avatarUrl: null },
    createdAt,
  };
}

const COMMENTS = [
  comment("c1", "perrin", "2026-11-19T10:00:00.000Z"),
  comment("c2", VIEWER, "2026-11-19T10:05:00.000Z"),
  comment("c3", "kaito", "2026-11-19T10:10:00.000Z"),
  comment("c4", "perrin", "2026-11-19T10:20:00.000Z"),
];

const FIRST_ACTIVITY = "2026-11-19T10:00:00.000Z";

describe("newCommentIds", () => {
  it("marks the replies of others after what was already read", () => {
    const ids = newCommentIds(
      COMMENTS,
      {
        active: true,
        readThroughAt: "2026-11-19T10:05:00.000Z",
        createdAt: FIRST_ACTIVITY,
      },
      VIEWER
    );

    expect([...ids]).toEqual(["c3", "c4"]);
  });

  it("never marks a reply the viewer wrote", () => {
    const ids = newCommentIds(
      COMMENTS,
      { active: true, readThroughAt: null, createdAt: FIRST_ACTIVITY },
      VIEWER
    );

    expect(ids.has("c2")).toBe(false);
  });

  it("counts a row never read from its first notifying activity, inclusive", () => {
    const ids = newCommentIds(
      COMMENTS,
      { active: true, readThroughAt: null, createdAt: FIRST_ACTIVITY },
      VIEWER
    );

    expect([...ids]).toEqual(["c1", "c3", "c4"]);
  });

  it("leaves out a comment exactly at the read-through time", () => {
    const ids = newCommentIds(
      COMMENTS,
      {
        active: true,
        readThroughAt: "2026-11-19T10:10:00.000Z",
        createdAt: FIRST_ACTIVITY,
      },
      VIEWER
    );

    expect([...ids]).toEqual(["c4"]);
  });

  it("marks nothing for a row that was and is read", () => {
    const ids = newCommentIds(
      COMMENTS,
      { active: false, readThroughAt: null, createdAt: FIRST_ACTIVITY },
      VIEWER
    );

    expect(ids.size).toBe(0);
  });

  it("marks nothing while the viewer is unknown", () => {
    const ids = newCommentIds(
      COMMENTS,
      { active: true, readThroughAt: null, createdAt: FIRST_ACTIVITY },
      null
    );

    expect(ids.size).toBe(0);
  });

  it("marks nothing when the baseline is not a date", () => {
    const ids = newCommentIds(
      COMMENTS,
      { active: true, readThroughAt: "not a date", createdAt: FIRST_ACTIVITY },
      VIEWER
    );

    expect(ids.size).toBe(0);
  });
});
