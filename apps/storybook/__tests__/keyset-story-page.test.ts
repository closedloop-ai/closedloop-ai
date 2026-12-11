import { LIST_PAGE_CAPABILITY } from "@repo/api/src/types/list-page-contract";
import { describe, expect, it } from "vitest";
import {
  keysetStoryPage,
  keysetStoryPageInfo,
} from "../stories/surfaces-v2/fixtures/keyset-story-page";

const NOW = "2026-01-01T00:00:00.000Z";
const ROWS = ["a", "b", "c"] as const;

function params(query: string) {
  return new URLSearchParams(query);
}

describe("keysetStoryPageInfo", () => {
  it("returns the request's limit at the story's now", () => {
    expect(keysetStoryPageInfo("Things", params("limit=1"), NOW)).toEqual({
      capability: LIST_PAGE_CAPABILITY,
      limit: 1,
      now: NOW,
    });
  });

  it.each([
    "",
    "limit=0",
    "limit=-2",
    "limit=1.5",
    "limit=abc",
    "limit=9007199254740993",
  ])("refuses page size %j, naming the list", (query) => {
    expect(() => keysetStoryPageInfo("Things", params(query), NOW)).toThrow(
      "Invalid Things keyset story page size"
    );
  });
});

describe("keysetStoryPage", () => {
  const info = keysetStoryPageInfo("Things", params("limit=2"), NOW);

  it("starts at offset 0 and promises the next offset while rows remain", () => {
    expect(keysetStoryPage("Things", ROWS, params(""), info)).toEqual({
      items: ["a", "b"],
      total: 3,
      hasMore: true,
      nextCursor: "2",
      pageInfo: info,
    });
  });

  it("omits nextCursor on the last page", () => {
    const page = keysetStoryPage("Things", ROWS, params("cursor=2"), info);
    expect(page).toEqual({
      items: ["c"],
      total: 3,
      hasMore: false,
      pageInfo: info,
    });
    expect(Object.hasOwn(page, "nextCursor")).toBe(false);
  });

  it("ends exactly at the row count without promising more", () => {
    const exact = keysetStoryPageInfo("Things", params("limit=3"), NOW);
    const page = keysetStoryPage("Things", ROWS, params("cursor=0"), exact);
    expect(page.items).toEqual(ROWS);
    expect(page.hasMore).toBe(false);
  });

  it("answers an offset past the end with an empty page", () => {
    expect(
      keysetStoryPage("Things", ROWS, params("cursor=9"), info)
    ).toMatchObject({ items: [], hasMore: false, total: 3 });
  });

  it.each(["cursor=-1", "cursor=0.5", "cursor=x"])(
    "refuses cursor %j, naming the list",
    (query) => {
      expect(() =>
        keysetStoryPage("Things", ROWS, params(query), info)
      ).toThrow("Invalid Things keyset story cursor");
    }
  );
});
