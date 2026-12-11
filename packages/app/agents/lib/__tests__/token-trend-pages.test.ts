import type {
  TokenTrendPoint,
  TokenTrendResponse,
} from "@repo/api/src/types/agent-component-analytics";
import { describe, expect, it } from "vitest";
import {
  FIRST_TOKEN_TREND_PAGE,
  isRepeatedCursor,
  mergeTokenTrendPages,
  nextTokenTrendPageParam,
  type TokenTrendPageParam,
  type TokenTrendPageRequest,
} from "../token-trend-pages";

const SLUG = "skill::rtk";
const SINCE = "2026-06-08T12:00:00.000Z";
const UNTIL = "2026-09-06T12:00:00.000Z";
const LATER_PAGE_SINCE = "2026-01-01T00:00:00.000Z";

function point(
  sessionId: string,
  sessionStartedAt: string,
  model: string
): TokenTrendPoint {
  return {
    sessionId,
    sessionStartedAt,
    model,
    inputTokens: 100,
    outputTokens: 50,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
    estimatedCostUsd: 0.1,
    runtimeMs: 1000,
    componentInvocations: 1,
    componentErrorCount: 0,
  };
}

function page(overrides: Partial<TokenTrendResponse>): TokenTrendResponse {
  return { slug: SLUG, points: [], models: [], ...overrides };
}

describe("nextTokenTrendPageParam", () => {
  it("ends the walk on a page that offers no cursor", () => {
    const only = page({
      appliedWindow: { since: SINCE },
      points: [point("s1", SINCE, "opus")],
    });

    expect(nextTokenTrendPageParam(only, only, [FIRST_TOKEN_TREND_PAGE])).toBe(
      undefined
    );
  });

  it("replays PAGE ONE's window on every follow-up, with the page in hand's cursor", () => {
    const first = page({
      appliedWindow: { since: SINCE, until: UNTIL },
      nextCursor: "c1",
    });
    const second = page({
      appliedWindow: { since: LATER_PAGE_SINCE },
      nextCursor: "c2",
    });

    expect(
      nextTokenTrendPageParam(first, first, [FIRST_TOKEN_TREND_PAGE])
    ).toEqual({ cursor: "c1", since: SINCE, until: UNTIL });
    expect(
      nextTokenTrendPageParam(second, first, [
        FIRST_TOKEN_TREND_PAGE,
        { cursor: "c1", since: SINCE, until: UNTIL },
      ])
    ).toEqual({ cursor: "c2", since: SINCE, until: UNTIL });
  });

  it("omits `until` entirely when the applied window was unbounded above", () => {
    const first = page({ appliedWindow: { since: SINCE }, nextCursor: "c1" });

    const followUp = nextTokenTrendPageParam(first, first, [
      FIRST_TOKEN_TREND_PAGE,
    ]) as TokenTrendPageRequest;

    expect(followUp).toEqual({ cursor: "c1", since: SINCE });
    expect(Object.hasOwn(followUp, "until")).toBe(false);
  });

  it("stops at a page that offers a cursor but no window to pin", () => {
    const unfollowable = page({ nextCursor: "c1", truncated: true });

    expect(
      nextTokenTrendPageParam(unfollowable, unfollowable, [
        FIRST_TOKEN_TREND_PAGE,
      ])
    ).toBe(undefined);
  });

  it("refuses a position already read instead of requesting it again", () => {
    const first = page({ appliedWindow: { since: SINCE }, nextCursor: "c1" });
    const looping = page({
      appliedWindow: { since: SINCE },
      nextCursor: "c1",
    });

    const refusal = nextTokenTrendPageParam(looping, first, [
      FIRST_TOKEN_TREND_PAGE,
      { cursor: "c1", since: SINCE },
    ]);

    expect(refusal).toEqual({ repeatedCursor: "c1" });
    expect(isRepeatedCursor(refusal as TokenTrendPageParam)).toBe(true);
    expect(isRepeatedCursor({ cursor: "c1", since: SINCE })).toBe(false);
  });
});

describe("mergeTokenTrendPages", () => {
  it("orders every page's points ascending by session start", () => {
    const pages: TokenTrendResponse[] = [
      page({ points: [point("s3", "2026-08-03T00:00:00.000Z", "opus")] }),
      page({
        points: [
          point("s1", "2026-08-01T00:00:00.000Z", "opus"),
          point("s2", "2026-08-02T00:00:00.000Z", "opus"),
        ],
      }),
    ];

    const merged = mergeTokenTrendPages(pages);

    expect(merged.points.map((p) => p.sessionId)).toEqual(["s1", "s2", "s3"]);
    expect(merged.slug).toBe(SLUG);
  });

  it("breaks a shared session start on session id, not on which page carried it", () => {
    const shared = "2026-08-05T00:00:00.000Z";
    const pages: TokenTrendResponse[] = [
      page({ points: [point("sess-b", shared, "opus")] }),
      page({ points: [point("sess-a", shared, "opus")] }),
    ];

    const merged = mergeTokenTrendPages(pages);

    expect(merged.points.map((p) => p.sessionId)).toEqual(["sess-a", "sess-b"]);
  });

  it("keeps one session's per-model points in the order the page listed them", () => {
    const at = "2026-08-06T00:00:00.000Z";
    const pages: TokenTrendResponse[] = [
      page({
        points: [
          point("s1", at, "sonnet"),
          point("s1", at, "haiku"),
          point("s1", at, "opus"),
        ],
      }),
    ];

    const merged = mergeTokenTrendPages(pages);

    expect(merged.points.map((p) => p.model)).toEqual([
      "sonnet",
      "haiku",
      "opus",
    ]);
  });

  it("returns the deduped, sorted union of every page's models", () => {
    const pages: TokenTrendResponse[] = [
      page({ models: ["opus", "sonnet"] }),
      page({ models: ["haiku", "opus"] }),
    ];

    expect(mergeTokenTrendPages(pages).models).toEqual([
      "haiku",
      "opus",
      "sonnet",
    ]);
  });

  it("takes the window from page one and truncation from the last page alone", () => {
    const pages: TokenTrendResponse[] = [
      page({
        appliedWindow: { since: SINCE, until: UNTIL },
        truncated: true,
        nextCursor: "c1",
      }),
      page({ appliedWindow: { since: LATER_PAGE_SINCE } }),
    ];

    const merged = mergeTokenTrendPages(pages);

    expect(merged.appliedWindow).toEqual({ since: SINCE, until: UNTIL });
    expect(Object.hasOwn(merged, "truncated")).toBe(false);
  });

  it("carries a last page's own truncation, for a producer that sends one without a cursor", () => {
    const pages: TokenTrendResponse[] = [
      page({ appliedWindow: { since: SINCE }, nextCursor: "c1" }),
      page({ truncated: true }),
    ];

    expect(mergeTokenTrendPages(pages).truncated).toBe(true);
  });

  it("never re-offers a cursor: the merged response is a whole read", () => {
    const pages: TokenTrendResponse[] = [
      page({ nextCursor: "c1" }),
      page({ nextCursor: "c2" }),
    ];

    expect(Object.hasOwn(mergeTokenTrendPages(pages), "nextCursor")).toBe(
      false
    );
  });

  it("states truncation while the last page still offers a cursor", () => {
    const pages: TokenTrendResponse[] = [
      page({ points: [point("s1", SINCE, "opus")], nextCursor: "c1" }),
    ];

    const merged = mergeTokenTrendPages(pages);

    expect(merged.truncated).toBe(true);
    expect(Object.hasOwn(merged, "nextCursor")).toBe(false);
  });

  it("refuses an empty page set rather than inventing a trend", () => {
    expect(() => mergeTokenTrendPages([])).toThrow(
      "no token-trend page to merge"
    );
  });
});
