import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { SESSION_FACET_FILTER_PARAMS } from "@repo/app/agents/lib/session-facet-filter-params";
import { SESSIONS_SEARCH_PARAM } from "@repo/app/agents/lib/session-url-scope-params";
import { render } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  lastSessionsTableCallArgs,
  resetSessionsPageTestState,
  setSessionsFacetQuery,
} from "../../../__tests__/sessions-page-test-helpers";
import SessionsPage from "../page";
import { SessionsPageTestProviders } from "./sessions-page-test-providers";

/**
 * ISS-13102 (operator ruling, 2026-10-26), AC-2: the Sessions list has no
 * search box, so a bookmarked `?search=` link loads the list unfiltered.
 */
const STATUS_PARAM = SESSION_FACET_FILTER_PARAMS.statuses;

describe("Sessions page with a retired ?search= link", () => {
  beforeEach(() => {
    resetSessionsPageTestState("organization");
    localStorage.clear();
    setSessionsFacetQuery(SESSIONS_SEARCH_PARAM, ["feature"]);
    setSessionsFacetQuery(STATUS_PARAM, [SESSION_STATUS.ACTIVE]);
  });

  it("SESSIONS-SEARCH-1 sends no search term to the list read", () => {
    render(<SessionsPage />, { wrapper: SessionsPageTestProviders });

    const args = lastSessionsTableCallArgs();
    expect(args?.search).toBeUndefined();
    expect(args?.listSearch).toBeUndefined();
  });
});
