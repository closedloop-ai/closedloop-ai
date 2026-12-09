import {
  SPEND_OUTCOME_LABELS,
  SPEND_OUTCOME_ORDER,
  SpendOutcome,
} from "@closedloop-ai/loops-api/insights";
import type { SpendOutcomeRow } from "@repo/api/src/types/session-analytics";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SpendByOutcome } from "../components/spend-by-outcome";
import { WidgetState } from "../components/widget-state";

const CAPTION_WITH_TOTAL = /of session cost in range/i;
const CAPTION_NO_TOTAL =
  /^Session cost in range, keyed on how each session ended/i;
const UNAVAILABLE_COPY = /the outcome split cannot be shown/i;
const BARE_84 = /^84$/;

function outcomeRow(
  outcome: SpendOutcome,
  usd: number,
  sessions = 2
): SpendOutcomeRow {
  return { outcome, sessions, usd };
}

describe("the spend-by-outcome split", () => {
  it("labels every legend entry in dollars rather than as a bare number", () => {
    render(
      <SpendByOutcome
        outcomes={[
          outcomeRow(SpendOutcome.Clean, 250),
          outcomeRow(SpendOutcome.Errored, 84),
          outcomeRow(SpendOutcome.Unknown, 60),
        ]}
        state={WidgetState.Ready}
        totalSpendUsd={394}
      />
    );

    expect(screen.getAllByText("$84").length).toBeGreaterThan(0);
    expect(screen.queryByText(BARE_84)).toBeNull();
  });

  it("keeps a sub-dollar bucket visible instead of rounding it out of the bar", () => {
    render(
      <SpendByOutcome
        outcomes={[
          outcomeRow(SpendOutcome.Clean, 500),
          outcomeRow(SpendOutcome.Errored, 0.4),
          outcomeRow(SpendOutcome.Unknown, 0),
        ]}
        state={WidgetState.Ready}
        totalSpendUsd={500.4}
      />
    );

    expect(screen.getAllByText("$0.40").length).toBeGreaterThan(0);
    expect(
      screen.getAllByText(SPEND_OUTCOME_LABELS[SpendOutcome.Errored]).length
    ).toBeGreaterThan(0);
    expect(screen.getAllByText("$0").length).toBeGreaterThan(0);
  });

  it("renders every outcome bucket even when the response omits one", () => {
    render(
      <SpendByOutcome
        outcomes={[outcomeRow(SpendOutcome.Errored, 120)]}
        state={WidgetState.Ready}
        totalSpendUsd={120}
      />
    );

    for (const outcome of SPEND_OUTCOME_ORDER) {
      expect(
        screen.getAllByText(SPEND_OUTCOME_LABELS[outcome]).length
      ).toBeGreaterThan(0);
    }
  });

  it("drops the total from the caption rather than claiming $0 when unavailable", () => {
    const { rerender } = render(
      <SpendByOutcome
        outcomes={undefined}
        state={WidgetState.Unavailable}
        totalSpendUsd={undefined}
      />
    );

    expect(screen.getByText(UNAVAILABLE_COPY)).toBeInTheDocument();
    expect(screen.queryByText(CAPTION_WITH_TOTAL)).toBeNull();
    expect(screen.getByText(CAPTION_NO_TOTAL)).toBeInTheDocument();

    rerender(
      <SpendByOutcome
        outcomes={undefined}
        state={WidgetState.Loading}
        totalSpendUsd={undefined}
      />
    );
    expect(screen.queryByText(UNAVAILABLE_COPY)).toBeNull();
  });

  it("reports a genuine zero as a measurement", () => {
    render(
      <SpendByOutcome
        outcomes={[
          outcomeRow(SpendOutcome.Clean, 0, 0),
          outcomeRow(SpendOutcome.Errored, 0, 0),
          outcomeRow(SpendOutcome.Unknown, 0, 0),
        ]}
        state={WidgetState.Ready}
        totalSpendUsd={0}
      />
    );

    expect(screen.queryByText(UNAVAILABLE_COPY)).toBeNull();
    expect(screen.getByText(CAPTION_WITH_TOTAL)).toBeInTheDocument();
  });
});
