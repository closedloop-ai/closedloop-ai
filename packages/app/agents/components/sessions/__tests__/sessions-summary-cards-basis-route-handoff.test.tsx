import type { AgentSessionUsageSummary } from "@repo/api/src/types/agent-session";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { MergedLocPerDollarBasis } from "@repo/api/src/types/merged-loc-per-dollar-basis";
import { createHttpAgentSessionsDataSource } from "@repo/app/agents/data-source/agent-sessions-data-source";
import { cleanup, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { createAgentSessionUsageSummaryFixture } from "../session-list-fixtures";
import { SessionsSummaryCards } from "../sessions-summary-cards";

const USAGE_PATH = "/agent-sessions/usage";
const START_DATE = "2026-08-04T00:00:00.000Z";

const RATIO_TEXT = "3.50";

const SHIPPED_LABEL = "Merged LOC per $";
const SHIPPED_DETAIL = "across sessions in range";

const UNRECOGNIZED_LABEL = "Efficiency ratio";
const UNRECOGNIZED_DETAIL = "scope not stated";

const NEWER_SERVER_BODY = `{
  "mergedLocPerDollar": 3.5,
  "mergedLocPerDollarBasis": "pensero_points_over_total_cost"
}`;

async function readUsageFromRoute(
  body: Partial<AgentSessionUsageSummary>
): Promise<{ requestedPaths: string[]; usage: AgentSessionUsageSummary }> {
  const requestedPaths: string[] = [];
  const source = createHttpAgentSessionsDataSource({
    get: <T,>(path: string): Promise<T> => {
      requestedPaths.push(path);
      return Promise.resolve(
        createAgentSessionUsageSummaryFixture(
          AgentSessionViewerScope.Organization,
          {
            mergedPrCount: 7,
            totalEstimatedCost: 42,
            totalSessions: 12,
            ...body,
          }
        ) as T
      );
    },
  });

  const usage = await source.usage({ startDate: START_DATE });
  return { requestedPaths, usage };
}

function renderFromRoute(usage: AgentSessionUsageSummary) {
  render(
    <SessionsSummaryCards authenticated isLoading={false} usage={usage} />
  );
}

describe("ISS-9978 — the basis survives the /agent-sessions/usage handoff", () => {
  it("coarsens the label and the caption for a basis the route delivered from a newer server", async () => {
    const { requestedPaths, usage } = await readUsageFromRoute(
      JSON.parse(NEWER_SERVER_BODY)
    );

    renderFromRoute(usage);

    expect(requestedPaths.some((path) => path.startsWith(USAGE_PATH))).toBe(
      true
    );
    expect(screen.getByText(UNRECOGNIZED_LABEL)).toBeInTheDocument();
    expect(screen.getByText(UNRECOGNIZED_DETAIL)).toBeInTheDocument();
    expect(screen.queryByText(SHIPPED_LABEL)).not.toBeInTheDocument();
    expect(screen.queryByText(SHIPPED_DETAIL)).not.toBeInTheDocument();
  });

  it("still renders the ratio the route returned once the copy coarsens", async () => {
    const { requestedPaths, usage } = await readUsageFromRoute(
      JSON.parse(NEWER_SERVER_BODY)
    );

    renderFromRoute(usage);

    expect(requestedPaths.some((path) => path.startsWith(USAGE_PATH))).toBe(
      true
    );
    expect(screen.getByText(RATIO_TEXT)).toBeInTheDocument();
  });

  it.each([
    [
      "a basis this build knows",
      {
        mergedLocPerDollarBasis:
          MergedLocPerDollarBasis.MergedLinesOverTotalCost,
      },
    ],
    ["a producer that states none", {}],
  ])(
    "keeps the shipped label and caption for %s",
    async (_case, overrides: Partial<AgentSessionUsageSummary>) => {
      const { requestedPaths, usage } = await readUsageFromRoute({
        mergedLocPerDollar: 3.5,
        ...overrides,
      });

      renderFromRoute(usage);

      expect(requestedPaths.some((path) => path.startsWith(USAGE_PATH))).toBe(
        true
      );
      expect(screen.getByText(SHIPPED_LABEL)).toBeInTheDocument();
      expect(screen.getByText(SHIPPED_DETAIL)).toBeInTheDocument();
      expect(screen.queryByText(UNRECOGNIZED_LABEL)).not.toBeInTheDocument();
      expect(screen.queryByText(UNRECOGNIZED_DETAIL)).not.toBeInTheDocument();
      cleanup();
    }
  );
});
