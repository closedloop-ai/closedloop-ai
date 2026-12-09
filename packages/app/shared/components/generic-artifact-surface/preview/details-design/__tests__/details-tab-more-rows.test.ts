import { describe, expect, it } from "vitest";
import { DetailsTabFieldId } from "../details-tab-model";
import {
  branchMoreRows,
  codexRows,
  rowsWhen,
  sessionsRow,
} from "../details-tab-more-rows";

describe("branchMoreRows", () => {
  it("draws no rows for an empty branch", () => {
    expect(branchMoreRows({})).toEqual([]);
  });

  it("adds the merged-at and merge-commit rows only when present", () => {
    const rows = branchMoreRows({
      mergeCommit: "abc123",
      prMergedAt: "2026-09-25T10:00:00.000Z",
    });
    expect(rows.map((r) => [r.id, r.label])).toEqual([
      [DetailsTabFieldId.PrMergedAt, "Merged at"],
      [DetailsTabFieldId.MergeCommit, "Merge commit"],
    ]);
  });
});

describe("rowsWhen", () => {
  it("keeps a falsy but present value", () => {
    expect(
      rowsWhen(0, (n) => branchMoreRows({ filesChanged: n })).map((r) => r.id)
    ).toEqual([DetailsTabFieldId.FilesChanged]);
  });
});

describe("codexRows", () => {
  it("keeps only the first two rate limits as primary and secondary", () => {
    const rows = codexRows({
      contextWindow: "200k",
      latestTurnTokens: "12k",
      rateLimits: [
        { label: "5h", value: "10%" },
        { label: "Week", value: "40%" },
        { label: "Month", value: "90%" },
      ],
    });
    expect(rows.map((r) => [r.id, r.label])).toEqual([
      [DetailsTabFieldId.ContextWindow, "Context window"],
      [DetailsTabFieldId.LatestTurnTokens, "Latest turn tokens"],
      [DetailsTabFieldId.RateLimitPrimary, "5h"],
      [DetailsTabFieldId.RateLimitSecondary, "Week"],
    ]);
  });
});

describe("sessionsRow", () => {
  it("states the wrote and reviewed split when participation is known", () => {
    expect(sessionsRow(1200, { reviewed: 2, wrote: 5 }).value).toEqual({
      kind: "text",
      mono: false,
      text: "1,200 · 5 wrote, 2 reviewed",
    });
  });

  it("falls back to a plain count row without participation", () => {
    const field = sessionsRow(3, undefined);
    expect(field.id).toBe(DetailsTabFieldId.LinkedSessions);
    expect(field.value.kind).toBe("custom");
  });
});
