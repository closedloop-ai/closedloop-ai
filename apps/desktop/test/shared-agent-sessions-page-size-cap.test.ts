import { TABLE_PAGE_SIZE_MAX } from "@repo/api/src/types/table-page-size-limits";
import { describe, expect, it } from "vitest";
import {
  clampLimit,
  DEFAULT_LIST_LIMIT,
  MAX_LIST_IDS,
  MAX_LIST_LIMIT,
} from "../src/main/session/shared-agent-sessions-list-bounds.js";
import { sanitizeQuery } from "../src/main/session/shared-agent-sessions-query.js";
import { SESSIONS_SURFACE_DATE_WINDOW_FIELD } from "../src/shared/session-date-window-contract.js";

const RENDERER_QUERY_BASE = { offset: 0 } as const;

describe("local Sessions paging bounds", () => {
  it("serves the largest offered page size unclamped", () => {
    const query = sanitizeQuery(
      { ...RENDERER_QUERY_BASE, limit: TABLE_PAGE_SIZE_MAX },
      SESSIONS_SURFACE_DATE_WINDOW_FIELD
    );

    expect(query.limit).toBe(TABLE_PAGE_SIZE_MAX);
  });

  it("pages the second window of the largest offered page size", () => {
    const query = sanitizeQuery(
      {
        limit: TABLE_PAGE_SIZE_MAX,
        offset: TABLE_PAGE_SIZE_MAX,
      },
      SESSIONS_SURFACE_DATE_WINDOW_FIELD
    );

    expect(query.offset).toBe(TABLE_PAGE_SIZE_MAX);
    expect(query.limit).toBe(TABLE_PAGE_SIZE_MAX);
  });

  it("still bounds a limit past the largest offered page size", () => {
    expect(clampLimit(TABLE_PAGE_SIZE_MAX + 1)).toBe(TABLE_PAGE_SIZE_MAX);
  });

  it("still falls back to the default for a non-numeric limit", () => {
    expect(clampLimit("500")).toBe(DEFAULT_LIST_LIMIT);
  });

  it("keeps the explicit-id bound independent of the page-size ladder", () => {
    expect(MAX_LIST_IDS).toBe(100);
    expect(MAX_LIST_IDS).not.toBe(MAX_LIST_LIMIT);
    expect(MAX_LIST_LIMIT).toBe(TABLE_PAGE_SIZE_MAX);
  });
});
