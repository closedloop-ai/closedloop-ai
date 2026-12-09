import {
  SESSION_DATE_FROM_PARAM,
  SESSION_DATE_TO_PARAM,
} from "@repo/app/agents/lib/session-custom-date-window";
import { SESSION_FACET_FILTER_PARAMS } from "@repo/app/agents/lib/session-facet-filter-params";
import { SessionStatusFacetValue } from "@repo/app/agents/lib/session-status-filters";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  navigationReplaceMock,
  resetSessionsPageTestState,
  setSessionsFacetQuery,
} from "../../../__tests__/sessions-page-test-helpers";
import SessionsPage from "../page";
import { SessionsPageTestProviders } from "./sessions-page-test-providers";

const WINDOW_FROM = "2026-01-01";
const WINDOW_TO = "2026-01-08";

const STATUS_PARAM = SESSION_FACET_FILTER_PARAMS.statuses;

const CLEAR_ALL_LABEL = "Clear all";

let restoreContainerWidth: (() => void) | null = null;

function renderWindowedV2Page() {
  restoreContainerWidth = stubContainerWidthPx(1440);
  setSessionsFacetQuery(SESSION_DATE_FROM_PARAM, [WINDOW_FROM]);
  setSessionsFacetQuery(SESSION_DATE_TO_PARAM, [WINDOW_TO]);
  return render(<SessionsPage />, { wrapper: SessionsPageTestProviders });
}

function writtenUrls(): string[] {
  return navigationReplaceMock.mock.calls.map((call) => String(call[0]));
}

describe("Sessions page — v2 leaves an inbound from/to window alone", () => {
  beforeEach(() => {
    resetSessionsPageTestState("organization");
    localStorage.clear();
  });

  afterEach(() => {
    restoreContainerWidth?.();
    restoreContainerWidth = null;
  });

  it("leaves ?from= and ?to= standing through Clear all", () => {
    setSessionsFacetQuery(STATUS_PARAM, [SessionStatusFacetValue.Active]);
    renderWindowedV2Page();

    navigationReplaceMock.mockClear();
    fireEvent.click(screen.getByRole("button", { name: CLEAR_ALL_LABEL }));

    const urls = writtenUrls();
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      expect(url).toContain(`${SESSION_DATE_FROM_PARAM}=${WINDOW_FROM}`);
      expect(url).toContain(`${SESSION_DATE_TO_PARAM}=${WINDOW_TO}`);
      expect(url).not.toContain(`${STATUS_PARAM}=`);
    }
  });
});
