import { GITHUB_BUNDLED_PULL_REQUESTS_DEFAULT_PAGE_SIZE } from "@repo/api/src/github-read-model";
import { describe, expect, it } from "vitest";
import {
  PULL_REQUEST_BACKFILL_MAX_ITEMS,
  PULL_REQUEST_BACKFILL_MAX_PAGES,
} from "../backfill-service";

describe("bundled-read budgets reach the items they claim", () => {
  it.each([
    {
      lane: "backfill self-heal",
      pages: PULL_REQUEST_BACKFILL_MAX_PAGES,
      items: PULL_REQUEST_BACKFILL_MAX_ITEMS,
    },
  ])("$lane", ({ pages, items }) => {
    expect(
      pages * GITHUB_BUNDLED_PULL_REQUESTS_DEFAULT_PAGE_SIZE
    ).toBeGreaterThanOrEqual(items);
  });
});
