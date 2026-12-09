import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import {
  SessionSortDir,
  SessionSortKey,
} from "@repo/app/agents/lib/session-sort-group";
import { userScopedViewStateKey } from "@repo/app/shared/lib/org-scoped-view-state-key";
import { render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  resetSessionsPageTestState,
  useAgentSessionsMock,
} from "../../../__tests__/sessions-page-test-helpers";
import SessionsPage from "../page";
import { SessionsPageTestProviders } from "./sessions-page-test-providers";

const SESSIONS_WEB_SAVED_VIEW_KEY = userScopedViewStateKey(
  "sessions:saved-view:sessions:web",
  "user_test"
);

function enabledListScopes(): string[] {
  const scopes = new Set<string>();
  for (const [filters, options] of useAgentSessionsMock.mock.calls) {
    if (options?.enabled === true) {
      scopes.add(JSON.stringify(filters));
    }
  }
  return [...scopes];
}

describe("sessions page restored view (ISS-12286)", () => {
  beforeEach(() => {
    resetSessionsPageTestState("organization");
  });

  afterEach(() => {
    localStorage.clear();
  });

  it("opens the list read for the restored scope only", async () => {
    localStorage.setItem(
      SESSIONS_WEB_SAVED_VIEW_KEY,
      JSON.stringify({
        dateRange: "90d",
        sortDir: SessionSortDir.Asc,
        sortKey: SessionSortKey.Cost,
      })
    );

    render(<SessionsPage />, { wrapper: SessionsPageTestProviders });

    await waitFor(() => expect(enabledListScopes()).toHaveLength(1));
    const [scope] = enabledListScopes();
    expect(JSON.parse(scope ?? "{}")).toMatchObject({
      sortBy: SessionSortKey.Cost,
      sortDir: SessionSortDir.Asc,
    });
  });

  it("opens the list read under the remembered filters and owner scope on a bare URL", async () => {
    localStorage.setItem(
      SESSIONS_WEB_SAVED_VIEW_KEY,
      JSON.stringify({
        sortDir: SessionSortDir.Desc,
        sortKey: null,
        facetFilters: { statuses: [SESSION_STATUS.ERROR] },
        selectedUserId: "user-ada",
      })
    );

    render(<SessionsPage />, { wrapper: SessionsPageTestProviders });

    await waitFor(() => expect(enabledListScopes()).toHaveLength(1));
    const [scope] = enabledListScopes();
    expect(JSON.parse(scope ?? "{}")).toMatchObject({
      statuses: [SESSION_STATUS.ERROR],
      userId: "user-ada",
    });
  });
});
