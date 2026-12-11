import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { timelinePeakBucketLabel } from "@repo/app/shared/components/timeline-peak-bucket-fact";
import { formatTokenCount } from "@repo/app/shared/lib/format-utils";
import { TimelineScale } from "@repo/app/shared/lib/timeline-column-clock";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SESSION_TIMELINE_TOTAL_TOKENS_UNIT } from "../session-property-labels";
import {
  SessionTimelineSummary,
  type SessionTimelineSummarySession,
} from "../session-timeline-summary";

const DIGIT_RE = /\d/;

const BASE: SessionTimelineSummarySession = {
  billingMode: null,
  endedAt: "2026-06-10T11:00:00.000Z",
  estimatedCost: 1.5,
  inputTokens: 1000,
  lastActivityAt: "2026-06-10T11:00:00.000Z",
  outputTokens: 500,
  startedAt: "2026-06-10T10:00:00.000Z",
  status: SESSION_STATUS.INACTIVE,
  turns: 3,
};

function fact(unit: string): HTMLElement {
  const node = screen.getByText((_, element) => {
    const text = element?.textContent ?? "";
    return (
      (element?.tagName === "BUTTON" || element?.tagName === "SPAN") &&
      text.endsWith(` ${unit}`) &&
      element.querySelector("b") !== null
    );
  });
  return node;
}

function renderSummary(
  overrides: Partial<SessionTimelineSummarySession> = {},
  peakBucket?: Parameters<typeof SessionTimelineSummary>[0]["peakBucket"]
) {
  render(
    <SessionTimelineSummary
      peakBucket={peakBucket}
      session={{ ...BASE, ...overrides }}
    />
  );
}

describe("SessionTimelineSummary (direct)", () => {
  it("prints a priced cost, the summed tokens, and the elapsed span with no explanations", () => {
    renderSummary({ cacheReadTokens: 200, cacheWriteTokens: 300 });
    const cost = fact("cost");
    expect(cost.tagName).toBe("SPAN");
    expect(cost.textContent).toBe("$1.50 cost");
    const tokens = fact(SESSION_TIMELINE_TOTAL_TOKENS_UNIT);
    expect(tokens.tagName).toBe("SPAN");
    expect(tokens.textContent).toBe(
      `${formatTokenCount(2000)} ${SESSION_TIMELINE_TOTAL_TOKENS_UNIT}`
    );
    const elapsed = fact("elapsed");
    expect(elapsed.tagName).toBe("SPAN");
    expect(elapsed.textContent).toContain("1h");
  });

  it("treats absent cache counters as zero in the token sum", () => {
    renderSummary();
    expect(fact(SESSION_TIMELINE_TOTAL_TOKENS_UNIT).textContent).toBe(
      `${formatTokenCount(1500)} ${SESSION_TIMELINE_TOTAL_TOKENS_UNIT}`
    );
  });

  it("renders an explained dash for an uncomputable cost", () => {
    renderSummary({ estimatedCost: null });
    const cost = fact("cost");
    expect(cost.tagName).toBe("BUTTON");
    expect(cost.textContent).not.toContain("$");
  });

  it.each([
    { name: "a zero-token run", inputTokens: 0, outputTokens: 0 },
    { name: "a negative counter", inputTokens: -5000, outputTokens: 10 },
    { name: "a non-finite counter", inputTokens: Number.NaN, outputTokens: 10 },
  ])(
    "renders an explained dash for tokens on $name",
    ({ inputTokens, outputTokens }) => {
      renderSummary({ inputTokens, outputTokens });
      const tokens = fact(SESSION_TIMELINE_TOTAL_TOKENS_UNIT);
      expect(tokens.tagName).toBe("BUTTON");
      expect(tokens.textContent).not.toMatch(DIGIT_RE);
    }
  );

  it("renders an explained dash for duration when no start time is recorded", () => {
    renderSummary({ startedAt: null });
    const elapsed = fact("elapsed");
    expect(elapsed.tagName).toBe("BUTTON");
    expect(elapsed.textContent).not.toMatch(DIGIT_RE);
  });

  it("draws the peak-bucket fact only when a peak is supplied", () => {
    renderSummary({}, { costUsd: 0.25, scale: TimelineScale.FiveMinutes });
    expect(
      screen.getByText(timelinePeakBucketLabel(TimelineScale.FiveMinutes), {
        exact: false,
      })
    ).toBeInTheDocument();
  });

  it("omits the peak-bucket fact by default", () => {
    renderSummary();
    expect(
      screen.queryByText(timelinePeakBucketLabel(TimelineScale.FiveMinutes), {
        exact: false,
      })
    ).toBeNull();
  });
});
