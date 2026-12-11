import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { TOTAL_ESTIMATED_COST_LABEL } from "@repo/api/src/types/total-estimated-cost-copy";
import type { SessionTableRow } from "@repo/app/agents/lib/session-list-row";
import { SessionRepositoryDisplayKind } from "@repo/app/agents/lib/session-repository-label";
import {
  SESSIONS_BRANCHES_COLUMN_ID,
  SESSIONS_MODEL_COLUMN_ID,
  SESSIONS_REPO_COLUMN_ID,
} from "@repo/app/agents/lib/sessions-table-columns";
import { artifactStatusFullLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { sessionStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import { tooltipMockModule } from "@repo/app/test/mocks/tooltip";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { SessionsTable } from "../session-detail-table";
import { createSessionTableRowFixture } from "../session-list-fixtures";
import { sessionsColumnLabel } from "./sessions-column-label.test-helpers";

vi.mock("@repo/design-system/components/ui/tooltip", () => tooltipMockModule);

const ROW: SessionTableRow = createSessionTableRowFixture({
  branch: "feature/auth-guard",
  model: "opus-4.8",
  repo: "acme/app",
});

function renderName(row: SessionTableRow, className: string) {
  return (
    <a className={className} href={`/sessions/${row.id}`}>
      {row.name}
    </a>
  );
}

describe("SessionsTable card fallback (FEA-3865)", () => {
  it("renders a card per row with status in the header and columns as a key/value body in compact mode", () => {
    render(
      <SessionsTable items={[ROW]} mode="compact" renderName={renderName} />
    );

    expect(
      screen.getByRole("link", { name: "agent/refactor-auth-guard" })
    ).toBeInTheDocument();
    expect(
      screen.getByLabelText(SESSION_ACTIVE_STATUS_NAME)
    ).toBeInTheDocument();

    const repoLabel = screen.getByText("Repository");
    expect(repoLabel.tagName).toBe("DT");
    const costLabel = screen.getByText(TOTAL_ESTIMATED_COST_LABEL);
    expect(costLabel.tagName).toBe("DT");
    const costValue = costLabel.nextElementSibling as HTMLElement;
    expect(costValue.tagName).toBe("DD");
    expect(within(costValue).getByText("$4.12")).toBeInTheDocument();
  });

  it("preserves detail cards when the list narrow-grid rollout is enabled", () => {
    render(
      <FeatureFlagAdapterProvider
        adapter={createStaticFeatureFlagAdapter({
          enabledFlags: [],
        })}
      >
        <SessionsTable items={[ROW]} mode="compact" renderName={renderName} />
      </FeatureFlagAdapterProvider>
    );

    expect(screen.queryByRole("grid")).toBeNull();
    expect(screen.getByText("Repository").tagName).toBe("DT");
    expect(screen.getByLabelText(SESSION_ACTIVE_STATUS_NAME)).toBeVisible();
  });

  it("renders the grid, not cards, in expanded mode", () => {
    render(
      <SessionsTable items={[ROW]} mode="expanded" renderName={renderName} />
    );

    expect(screen.getByText("Repository")).toBeInTheDocument();
    expect(
      screen.queryByRole("term", { name: TOTAL_ESTIMATED_COST_LABEL })
    ).not.toBeInTheDocument();
  });

  it("drops columns that render empty from the card body instead of listing dash lines", () => {
    const sparseRow: SessionTableRow = {
      ...ROW,
      id: "ses-sparse",
      repo: null,
      branch: null,
      model: null,
      pullRequestSummaryLabel: null,
      mergeStatusLabel: null,
    };
    render(
      <SessionsTable
        items={[sparseRow]}
        mode="compact"
        renderName={renderName}
      />
    );

    expect(screen.getByText(TOTAL_ESTIMATED_COST_LABEL)).toBeInTheDocument();
    expect(screen.getByText("Duration")).toBeInTheDocument();
    expect(
      screen.queryByText(sessionsColumnLabel(SESSIONS_BRANCHES_COLUMN_ID))
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(sessionsColumnLabel(SESSIONS_MODEL_COLUMN_ID))
    ).not.toBeInTheDocument();
  });

  it("drops the Repository row from the card when no remote was ever resolved (ISS-4996)", () => {
    const noRemoteRow: SessionTableRow = {
      ...ROW,
      id: "ses-no-remote",
      repo: null,
      repositoryDisplay: { kind: SessionRepositoryDisplayKind.Absent },
    };
    render(
      <SessionsTable
        items={[noRemoteRow]}
        mode="compact"
        renderName={renderName}
      />
    );

    expect(
      screen.queryByText(sessionsColumnLabel(SESSIONS_REPO_COLUMN_ID))
    ).not.toBeInTheDocument();
  });

  it("keeps the Repository row in the card body rendering Unknown when the stored value is malformed (ISS-4996)", () => {
    const malformedRepoRow: SessionTableRow = {
      ...ROW,
      id: "ses-malformed-repo",
      repo: null,
      repositoryDisplay: { kind: SessionRepositoryDisplayKind.Malformed },
    };
    render(
      <SessionsTable
        items={[malformedRepoRow]}
        mode="compact"
        renderName={renderName}
      />
    );

    const repoLabel = screen.getByText("Repository");
    expect(repoLabel.tagName).toBe("DT");
    const repoValue = repoLabel.nextElementSibling as HTMLElement;
    expect(repoValue.tagName).toBe("DD");
    expect(within(repoValue).getByText("Unknown")).toBeInTheDocument();
  });

  it("renders the subscription cost tooltip chip in a card", () => {
    const subscriptionRow: SessionTableRow = {
      ...ROW,
      id: "ses-sub",
      costLabel: "$3.50",
      costAvailability: "subscription",
      costTooltip: "Billed through your subscription",
    };
    render(
      <SessionsTable
        items={[subscriptionRow]}
        mode="compact"
        renderName={renderName}
      />
    );

    const costLabel = screen.getByText(TOTAL_ESTIMATED_COST_LABEL);
    expect(costLabel.tagName).toBe("DT");
    const costValue = costLabel.nextElementSibling as HTMLElement;
    expect(within(costValue).getByText("$3.50")).toBeInTheDocument();
  });

  it("drops the cost column from card body for no-usage rows", () => {
    const noUsageRow: SessionTableRow = {
      ...ROW,
      id: "ses-nousage",
      costLabel: "",
      costAvailability: "no_usage",
    };
    render(
      <SessionsTable
        items={[noUsageRow]}
        mode="compact"
        renderName={renderName}
      />
    );

    expect(
      screen.queryByText(TOTAL_ESTIMATED_COST_LABEL)
    ).not.toBeInTheDocument();
  });

  it("renders the host-supplied extra column in the card body", () => {
    render(
      <SessionsTable
        extraColumnLabel="Artifact"
        items={[ROW]}
        mode="compact"
        renderExtraColumn={(row) => (
          <a href={`/artifacts/${row.id}`}>plan.md</a>
        )}
        renderName={renderName}
      />
    );

    const extraLabel = screen.getByText("Artifact");
    expect(extraLabel.tagName).toBe("DT");
    const extraValue = extraLabel.nextElementSibling as HTMLElement;
    expect(extraValue.tagName).toBe("DD");
    expect(within(extraValue).getByText("plan.md")).toBeInTheDocument();
  });
});

const SESSION_ACTIVE_STATUS_NAME = artifactStatusFullLabel(
  sessionStatusView("status-label", SESSION_STATUS.ACTIVE)
);
