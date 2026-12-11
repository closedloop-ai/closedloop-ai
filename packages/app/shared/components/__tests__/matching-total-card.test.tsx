import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { KPI_NO_VALUE } from "../../lib/format-utils";
import {
  MATCHING_TOTAL_CAPTION,
  MATCHING_TOTAL_PENDING,
  MATCHING_TOTAL_UNAVAILABLE,
  MatchingTotalPhase,
} from "../../lib/matching-total";
import { MatchingTotalCard } from "../matching-total-card";

const LABEL = "Branches";

describe("MatchingTotalCard (ISS-14609)", () => {
  it("states the exact total under the shared caption", () => {
    render(
      <MatchingTotalCard
        label={LABEL}
        matchingTotal={{ phase: MatchingTotalPhase.Exact, total: 1234 }}
      />
    );
    expect(screen.getByText(LABEL)).toBeInTheDocument();
    expect(screen.getByText("1,234")).toBeInTheDocument();
    expect(screen.getByText(MATCHING_TOTAL_CAPTION)).toBeInTheDocument();
  });

  it("states a confirmed empty result as zero", () => {
    render(
      <MatchingTotalCard
        label={LABEL}
        matchingTotal={{ phase: MatchingTotalPhase.Exact, total: 0 }}
      />
    );
    expect(screen.getByText("0")).toBeInTheDocument();
    expect(screen.queryByText(KPI_NO_VALUE)).not.toBeInTheDocument();
  });

  it("shimmers the value while the total is pending, never a zero", () => {
    const { container } = render(
      <MatchingTotalCard label={LABEL} matchingTotal={MATCHING_TOTAL_PENDING} />
    );
    expect(screen.getByText(LABEL)).toBeInTheDocument();
    expect(screen.queryByText("0")).not.toBeInTheDocument();
    expect(
      container.querySelector('[data-slot="skeleton"]')
    ).toBeInTheDocument();
  });

  it("takes the shared no-data dash when the total is unavailable", () => {
    const { container } = render(
      <MatchingTotalCard
        label={LABEL}
        matchingTotal={MATCHING_TOTAL_UNAVAILABLE}
      />
    );
    expect(screen.getByText(KPI_NO_VALUE)).toBeInTheDocument();
    expect(screen.queryByText("0")).not.toBeInTheDocument();
    expect(
      container.querySelector('[data-slot="skeleton"]')
    ).not.toBeInTheDocument();
  });

  it("lets a host replace the caption with its own approved warning", () => {
    const warning = "Host warning";
    render(
      <MatchingTotalCard
        detail={warning}
        label={LABEL}
        matchingTotal={{ phase: MatchingTotalPhase.Exact, total: 3 }}
      />
    );
    expect(screen.getByText(warning)).toBeInTheDocument();
    expect(screen.queryByText(MATCHING_TOTAL_CAPTION)).not.toBeInTheDocument();
  });
});
