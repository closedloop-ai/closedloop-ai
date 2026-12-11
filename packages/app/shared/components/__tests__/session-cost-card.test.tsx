import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { KPI_NO_VALUE } from "../../lib/format-utils";
import {
  SESSION_COST_PENDING,
  SESSION_COST_UNAVAILABLE,
  SessionCostPhase,
  sessionCostCoverageCaption,
} from "../../lib/session-cost";
import { ATTRIBUTED_SESSION_COST_LABEL } from "../../lib/session-cost-labels";
import { SessionCostCard } from "../session-cost-card";

const COVERAGE = { measuredCount: 2, populationCount: 3 };

describe("SessionCostCard (ISS-14615)", () => {
  it("states a complete amount under the host's label", () => {
    render(
      <SessionCostCard
        label={ATTRIBUTED_SESSION_COST_LABEL}
        sessionCost={{ phase: SessionCostPhase.Complete, amountUsd: 12.5 }}
      />
    );
    expect(screen.getByText(ATTRIBUTED_SESSION_COST_LABEL)).toBeInTheDocument();
    expect(screen.getByText("$12.50")).toBeInTheDocument();
  });

  it("states a measured zero, not the dash", () => {
    render(
      <SessionCostCard
        label={ATTRIBUTED_SESSION_COST_LABEL}
        sessionCost={{ phase: SessionCostPhase.Complete, amountUsd: 0 }}
      />
    );
    expect(screen.getByText("$0.00")).toBeInTheDocument();
    expect(screen.queryByText(KPI_NO_VALUE)).not.toBeInTheDocument();
  });

  it("states a partial subtotal over the coverage caption", () => {
    render(
      <SessionCostCard
        label={ATTRIBUTED_SESSION_COST_LABEL}
        sessionCost={{
          phase: SessionCostPhase.Partial,
          amountUsd: 8,
          coverage: COVERAGE,
        }}
      />
    );
    expect(screen.getByText("$8.00")).toBeInTheDocument();
    expect(
      screen.getByText(sessionCostCoverageCaption(COVERAGE))
    ).toBeInTheDocument();
  });

  it("shimmers while pending, never a zero", () => {
    const { container } = render(
      <SessionCostCard
        label={ATTRIBUTED_SESSION_COST_LABEL}
        sessionCost={SESSION_COST_PENDING}
      />
    );
    expect(screen.queryByText("$0.00")).not.toBeInTheDocument();
    expect(
      container.querySelector('[data-slot="skeleton"]')
    ).toBeInTheDocument();
  });

  it("takes the shared no-data dash when unavailable", () => {
    render(
      <SessionCostCard
        label={ATTRIBUTED_SESSION_COST_LABEL}
        sessionCost={SESSION_COST_UNAVAILABLE}
      />
    );
    expect(screen.getByText(KPI_NO_VALUE)).toBeInTheDocument();
    expect(screen.queryByText("$0.00")).not.toBeInTheDocument();
  });
});
