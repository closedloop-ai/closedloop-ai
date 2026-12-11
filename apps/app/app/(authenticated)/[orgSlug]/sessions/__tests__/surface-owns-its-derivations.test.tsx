import { sessionPriorWindowLabel } from "@repo/app/agents/lib/session-summary-deltas";
import { DEFAULT_DATE_RANGE } from "@repo/app/shared/lib/format-utils";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  resetSessionsPageTestState,
  useAgentSessionUsageMock,
} from "../../../__tests__/sessions-page-test-helpers";
import SessionsPage from "../page";
import { SessionsPageTestProviders } from "./sessions-page-test-providers";

const V1_PRIOR_WINDOW_CAPTION = sessionPriorWindowLabel(DEFAULT_DATE_RANGE);
const V2_CADENCE_CAPTION = sessionPriorWindowLabel(DEFAULT_DATE_RANGE, true);

function serveSettledComparison(): void {
  useAgentSessionUsageMock.mockImplementation(() => ({
    data: {
      comparison: {
        priorStartDate: "2026-07-01T00:00:00.000Z",
        priorEndDate: "2026-07-31T23:59:59.999Z",
        deltas: { sessions: 12.5 },
      },
    },
    isLoading: false,
    isLoadingError: false,
  }));
}

beforeEach(() => {
  resetSessionsPageTestState("organization");
  localStorage.clear();
});

describe("Sessions surfaces — the comparison gate (FEA-4202)", () => {
  it("captions the strip with the cadence word", async () => {
    serveSettledComparison();
    render(<SessionsPage />, { wrapper: SessionsPageTestProviders });

    expect(
      await screen.findByText(V2_CADENCE_CAPTION as string)
    ).toBeInTheDocument();
    expect(screen.queryByText(V1_PRIOR_WINDOW_CAPTION as string)).toBeNull();
  });
});
