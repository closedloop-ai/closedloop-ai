import type { LostWorkCauseRow } from "@repo/api/src/types/session-analytics";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  BEHAVIORAL_CAUSES_UNAVAILABLE_REASON,
  CAUSE_FALLBACK_BASIS_NOTE,
  LossCauses,
  SYSTEMIC_CAUSES_UNAVAILABLE_REASON,
} from "../components/loss-causes";

const EMPTY_COPY = /no loss of this kind was recorded in range/i;

function causeRow(overrides: Partial<LostWorkCauseRow> = {}): LostWorkCauseRow {
  return {
    key: "usage_limit",
    label: "Usage limit",
    minutes: 60,
    sessions: 3,
    ...overrides,
  };
}

const SYSTEMIC_ROWS: LostWorkCauseRow[] = [
  causeRow(),
  causeRow({ key: "api_error", label: "Provider API error", minutes: 40 }),
];

const BEHAVIORAL_ROWS: LostWorkCauseRow[] = [
  causeRow({ key: "abandoned", label: "Abandoned mid-run", minutes: 30 }),
];

describe("the loss-cause columns", () => {
  it("ranks against the class total without a basis note when the totals rollup loaded", () => {
    render(
      <LossCauses
        behavioralCauses={BEHAVIORAL_ROWS}
        behavioralClassMinutes={120}
        loading={false}
        systemicCauses={SYSTEMIC_ROWS}
        systemicClassMinutes={200}
      />
    );

    expect(screen.getByText("30%")).toBeInTheDocument();
    expect(screen.queryByText(CAUSE_FALLBACK_BASIS_NOTE)).toBeNull();
  });

  it("says so when the percentages fall back to the rows on screen", () => {
    render(
      <LossCauses
        behavioralCauses={BEHAVIORAL_ROWS}
        behavioralClassMinutes={120}
        loading={false}
        systemicCauses={SYSTEMIC_ROWS}
        systemicClassMinutes={null}
      />
    );

    expect(screen.getByText("60%")).toBeInTheDocument();
    const notes = screen.getAllByText(CAUSE_FALLBACK_BASIS_NOTE);
    expect(notes).toHaveLength(1);
  });

  it("keeps the two columns' states independent", () => {
    render(
      <LossCauses
        behavioralCauses={BEHAVIORAL_ROWS}
        behavioralClassMinutes={120}
        loading={false}
        systemicCauses={null}
        systemicClassMinutes={null}
      />
    );

    expect(
      screen.getByText(SYSTEMIC_CAUSES_UNAVAILABLE_REASON)
    ).toBeInTheDocument();
    expect(screen.queryByText(BEHAVIORAL_CAUSES_UNAVAILABLE_REASON)).toBeNull();
    expect(screen.getByText("Abandoned mid-run")).toBeInTheDocument();
    expect(screen.queryByText(CAUSE_FALLBACK_BASIS_NOTE)).toBeNull();
  });

  it("distinguishes a column with no loss from a column that failed to load", () => {
    render(
      <LossCauses
        behavioralCauses={BEHAVIORAL_ROWS}
        behavioralClassMinutes={120}
        loading={false}
        systemicCauses={[]}
        systemicClassMinutes={0}
      />
    );

    expect(screen.getByText(EMPTY_COPY)).toBeInTheDocument();
    expect(screen.queryByText(SYSTEMIC_CAUSES_UNAVAILABLE_REASON)).toBeNull();
  });

  it("shows neither empty copy nor a basis note while still loading", () => {
    render(
      <LossCauses
        behavioralCauses={null}
        behavioralClassMinutes={null}
        loading={true}
        systemicCauses={null}
        systemicClassMinutes={null}
      />
    );

    expect(screen.queryByText(EMPTY_COPY)).toBeNull();
    expect(screen.queryByText(CAUSE_FALLBACK_BASIS_NOTE)).toBeNull();
    expect(screen.queryByText(SYSTEMIC_CAUSES_UNAVAILABLE_REASON)).toBeNull();
  });
});
