import { SESSION_DATE_RANGE_PARAM } from "@repo/app/agents/lib/session-date-range-param";
import { SessionSortDir } from "@repo/app/agents/lib/session-sort-group";
import { userScopedViewStateKey } from "@repo/app/shared/lib/org-scoped-view-state-key";
import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  resetSessionsPageTestState,
  setSessionsFacetQuery,
} from "../../../__tests__/sessions-page-test-helpers";
import SessionsPage from "../page";
import { SessionsPageTestProviders } from "./sessions-page-test-providers";

const { setViewContextProperty } = vi.hoisted(() => ({
  setViewContextProperty: vi.fn(),
}));

vi.mock("@datadog/browser-rum", () => ({
  datadogRum: { setViewContextProperty },
}));

const SESSIONS_WEB_SAVED_VIEW_KEY = userScopedViewStateKey(
  "sessions:saved-view:sessions:web",
  "user_test"
);
const SAVED_VIEW_RANGE = "90d";

describe("sessions page RUM range attribute (ISS-7250)", () => {
  beforeEach(() => {
    resetSessionsPageTestState("organization");
    setViewContextProperty.mockReset();
  });

  afterEach(() => {
    localStorage.clear();
  });

  it("tags the view with the default window on load", () => {
    render(<SessionsPage />, {
      wrapper: SessionsPageTestProviders,
    });

    expect(setViewContextProperty).toHaveBeenCalledWith("range_days", "7");
  });

  it("tags the view with the URL window rather than the saved one", () => {
    setSessionsFacetQuery(SESSION_DATE_RANGE_PARAM, ["90d"]);

    render(<SessionsPage />, {
      wrapper: SessionsPageTestProviders,
    });

    expect(setViewContextProperty).toHaveBeenCalledWith("range_days", "90");
    expect(setViewContextProperty).not.toHaveBeenCalledWith("range_days", "7");
  });

  it("writes no range at all until the saved 90d view has restored", () => {
    localStorage.setItem(
      SESSIONS_WEB_SAVED_VIEW_KEY,
      JSON.stringify({
        sortDir: SessionSortDir.Desc,
        dateRange: SAVED_VIEW_RANGE,
      })
    );

    render(<SessionsPage />, {
      wrapper: SessionsPageTestProviders,
    });

    expect(setViewContextProperty.mock.calls).toEqual([["range_days", "90"]]);
  });
});
