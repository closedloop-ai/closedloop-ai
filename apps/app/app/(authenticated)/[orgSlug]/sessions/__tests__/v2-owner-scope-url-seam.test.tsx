import { SESSION_FACET_FILTER_PARAMS } from "@repo/app/agents/lib/session-facet-filter-params";
import { SessionStatusFacetValue } from "@repo/app/agents/lib/session-status-filters";
import { SESSIONS_PROJECT_FACET_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  enableSessionsPageFeatureFlag,
  lastSessionsTableCallArgs,
  mockSessionsPageEmptyState,
  navigationReplaceMock,
  resetSessionsPageTestState,
  setSelectedSessionUser,
  setSessionsFacetQuery,
} from "../../../__tests__/sessions-page-test-helpers";
import SessionsPage from "../page";
import { SessionsPageTestProviders } from "./sessions-page-test-providers";

const SCOPED_USER_ID = "user-123";

const SCOPE_CHIP_REMOVE_LABEL = `Remove Owner: ${SCOPED_USER_ID} filter`;

const CLEAR_ALL_LABEL = "Clear all";

const SELECTED_USER_PARAM = "userId";

const STATUS_PARAM = SESSION_FACET_FILTER_PARAMS.statuses;

const OWNER_FACET_PARAM = SESSION_FACET_FILTER_PARAMS.userIds;

const PROJECT_FACET_PARAM = SESSION_FACET_FILTER_PARAMS.projectIds;

const SCOPED_PROJECT_ID = "project-abc";

const ANY_SCOPE_CHIP_REMOVE = /^Remove Owner:/;

let restoreContainerWidth: (() => void) | null = null;

function renderScopedV2Page() {
  restoreContainerWidth = stubContainerWidthPx(1440);
  setSelectedSessionUser(SCOPED_USER_ID);
  return render(<SessionsPage />, { wrapper: SessionsPageTestProviders });
}

function writtenUrls(): string[] {
  return navigationReplaceMock.mock.calls.map((call) => String(call[0]));
}

describe("Sessions page — v2 owner-scope URL seam", () => {
  beforeEach(() => {
    resetSessionsPageTestState("organization");
    localStorage.clear();
  });

  afterEach(() => {
    restoreContainerWidth?.();
    restoreContainerWidth = null;
  });

  it("names the ?userId= scope with a removable chip on the v2 surface", () => {
    renderScopedV2Page();

    expect(screen.getByLabelText(SCOPE_CHIP_REMOVE_LABEL)).toBeInTheDocument();
    expect(lastSessionsTableCallArgs()).toMatchObject({
      userId: SCOPED_USER_ID,
    });
  });

  it("shows no scope chip on an unscoped v2 mount", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    render(<SessionsPage />, { wrapper: SessionsPageTestProviders });

    expect(screen.queryByLabelText(SCOPE_CHIP_REMOVE_LABEL)).toBeNull();
    expect(screen.queryByRole("button", { name: CLEAR_ALL_LABEL })).toBeNull();
    expect(lastSessionsTableCallArgs()?.userId).toBeUndefined();
  });

  it("reads a scoped-away v2 list as filtered rather than genuinely empty", () => {
    mockSessionsPageEmptyState("organization");
    renderScopedV2Page();

    expect(screen.getByText("No matching sessions")).toBeInTheDocument();
    expect(screen.queryByText("No sessions yet")).toBeNull();
  });

  it("strips ?userId= when the scope chip is removed, keeping the facets", () => {
    setSessionsFacetQuery(STATUS_PARAM, [SessionStatusFacetValue.Active]);
    renderScopedV2Page();

    navigationReplaceMock.mockClear();
    fireEvent.click(screen.getByLabelText(SCOPE_CHIP_REMOVE_LABEL));

    const urls = writtenUrls();
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      expect(url).not.toContain(`${SELECTED_USER_PARAM}=`);
      expect(url).toContain(
        `${STATUS_PARAM}=${SessionStatusFacetValue.Active}`
      );
    }
  });

  it("strips ?userId= in every write Clear all makes, alongside the facets", () => {
    setSessionsFacetQuery(STATUS_PARAM, [SessionStatusFacetValue.Active]);
    renderScopedV2Page();

    navigationReplaceMock.mockClear();
    fireEvent.click(screen.getByRole("button", { name: CLEAR_ALL_LABEL }));

    const urls = writtenUrls();
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      expect(url).not.toContain(`${SELECTED_USER_PARAM}=`);
      expect(url).not.toContain(`${STATUS_PARAM}=`);
    }
  });

  it("strips ?userId= and the Owner facet in one write when the two are merged", () => {
    setSessionsFacetQuery(OWNER_FACET_PARAM, [SCOPED_USER_ID]);
    renderScopedV2Page();

    navigationReplaceMock.mockClear();
    fireEvent.click(screen.getByLabelText(SCOPE_CHIP_REMOVE_LABEL));

    const urls = writtenUrls();
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      expect(url).not.toContain(`${SELECTED_USER_PARAM}=`);
      expect(url).not.toContain(`${OWNER_FACET_PARAM}=`);
    }
  });
});

describe("Sessions page — v2 owner scope from a valueless ?userId=", () => {
  beforeEach(() => {
    resetSessionsPageTestState("organization");
    localStorage.clear();
  });

  afterEach(() => {
    restoreContainerWidth?.();
    restoreContainerWidth = null;
  });

  it("treats ?userId= with no value as unscoped on both paths", () => {
    restoreContainerWidth = stubContainerWidthPx(1440);
    setSelectedSessionUser("");
    render(<SessionsPage />, { wrapper: SessionsPageTestProviders });

    expect(screen.queryByLabelText(ANY_SCOPE_CHIP_REMOVE)).toBeNull();
    expect(screen.queryByRole("button", { name: CLEAR_ALL_LABEL })).toBeNull();
    expect(lastSessionsTableCallArgs()?.userId).toBeUndefined();
  });

  it("still scopes a ?userId= that names someone", () => {
    renderScopedV2Page();

    expect(screen.getByLabelText(SCOPE_CHIP_REMOVE_LABEL)).toBeInTheDocument();
    expect(lastSessionsTableCallArgs()?.userId).toBe(SCOPED_USER_ID);
  });
});

describe("Sessions page — v2 owner-scope write and the gated Project facet", () => {
  beforeEach(() => {
    resetSessionsPageTestState("organization");
    localStorage.clear();
  });

  afterEach(() => {
    restoreContainerWidth?.();
    restoreContainerWidth = null;
  });

  it("keeps an inert ?project= when the Project facet is gated off", () => {
    setSessionsFacetQuery(PROJECT_FACET_PARAM, [SCOPED_PROJECT_ID]);
    renderScopedV2Page();

    navigationReplaceMock.mockClear();
    fireEvent.click(screen.getByLabelText(SCOPE_CHIP_REMOVE_LABEL));

    const urls = writtenUrls();
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      expect(url).not.toContain(`${SELECTED_USER_PARAM}=`);
      expect(url).toContain(`${PROJECT_FACET_PARAM}=${SCOPED_PROJECT_ID}`);
    }
  });

  it("still removes ?project= when the reader clears it with the facet on", () => {
    setSessionsFacetQuery(PROJECT_FACET_PARAM, [SCOPED_PROJECT_ID]);
    enableSessionsPageFeatureFlag(SESSIONS_PROJECT_FACET_FEATURE_FLAG_KEY);
    renderScopedV2Page();

    navigationReplaceMock.mockClear();
    fireEvent.click(screen.getByRole("button", { name: CLEAR_ALL_LABEL }));

    const urls = writtenUrls();
    expect(urls.length).toBeGreaterThan(0);
    for (const url of urls) {
      expect(url).not.toContain(`${PROJECT_FACET_PARAM}=`);
      expect(url).not.toContain(`${SELECTED_USER_PARAM}=`);
    }
  });
});
