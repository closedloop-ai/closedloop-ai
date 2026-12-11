import {
  AgentSessionListCapability,
  type AgentSessionListPageInfo,
} from "@repo/api/src/types/agent-session-list-contract";
import { describe, expect, it } from "vitest";
import { resolveSessionsServedPage } from "../sessions-served-page";

const READER_PAGE_SIZE = 10;

function echo(
  overrides: Partial<AgentSessionListPageInfo> = {}
): AgentSessionListPageInfo {
  return {
    capability: AgentSessionListCapability.ServerPaginationV1,
    limit: READER_PAGE_SIZE,
    offset: 20,
    ...overrides,
  };
}

function servedPage(
  pageInfo: AgentSessionListPageInfo | null | undefined,
  overrides: {
    expectedLimit?: number;
    isPlaceholderPage?: boolean;
    isServerDriven?: boolean;
  } = {}
): number | null {
  return resolveSessionsServedPage({
    expectedLimit: overrides.expectedLimit ?? READER_PAGE_SIZE,
    isPlaceholderPage: overrides.isPlaceholderPage ?? false,
    isServerDriven: overrides.isServerDriven ?? true,
    pageInfo,
  });
}

describe("resolveSessionsServedPage", () => {
  it("reads the served page off the echo", () => {
    expect(servedPage(echo())).toBe(2);
  });

  it("defers to the caller's own derivation when there is no echo", () => {
    expect(servedPage(undefined)).toBeNull();
  });

  it("refuses the echo of the read a placeholder page is still holding", () => {
    expect(servedPage(echo(), { isPlaceholderPage: true })).toBeNull();
  });

  it("refuses an echo on a client-driven read, which has no producer", () => {
    expect(servedPage(echo(), { isServerDriven: false })).toBeNull();
  });

  it("refuses an echo whose capability this build does not understand", () => {
    expect(
      servedPage({
        ...echo(),
        capability: "cursor_v1" as AgentSessionListPageInfo["capability"],
      })
    ).toBeNull();
  });

  it("falls back rather than throwing on a null echo", () => {
    expect(servedPage(null)).toBeNull();
  });

  it("refuses an offset that names a row rather than a page", () => {
    expect(servedPage(echo({ offset: 23 }))).toBeNull();
  });

  it("refuses an echo paged in a size the reader is not paging in", () => {
    expect(
      servedPage(echo({ limit: 100, offset: 500 }), { expectedLimit: 250 })
    ).toBeNull();
  });

  it.each<[string, Partial<AgentSessionListPageInfo>]>([
    ["a zero limit", { limit: 0, offset: 0 }],
    ["a negative offset", { offset: -10 }],
    ["a non-finite limit", { limit: Number.NaN }],
    ["a fractional limit", { limit: 10.5, offset: 21 }],
  ])("refuses %s", (_label, overrides) => {
    expect(
      servedPage(echo(overrides), {
        expectedLimit: overrides.limit ?? READER_PAGE_SIZE,
      })
    ).toBeNull();
  });
});
