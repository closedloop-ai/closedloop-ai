import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import {
  DEFAULT_SESSION_FACET_FILTERS,
  type SessionFacetFilters,
} from "../../../lib/session-filter-adapter";
import { createAgentSessionUsageSummaryFixture } from "../session-list-fixtures";
import { SessionsActiveFiltersBar } from "../sessions-active-filters-bar";

const { useOrganizationUsersMock } = vi.hoisted(() => ({
  useOrganizationUsersMock: vi.fn(),
}));

vi.mock("../../../../users/hooks/use-users", () => ({
  useOrganizationUsers: useOrganizationUsersMock,
}));

const IN_WINDOW_USER_ID = "user-ada";
const IN_WINDOW_USER_NAME = "Ada Lovelace";
const OUT_OF_WINDOW_USER_ID = "user-grace";
const OUT_OF_WINDOW_USER_NAME = "Grace Hopper";
const STRANGER_USER_ID = "user-not-in-this-org";
const NAMELESS_MEMBER_ID = "user-nameless";
const UNKNOWN_USER_PLACEHOLDER = /Unknown user/;

function orgUser(
  overrides: Partial<{
    id: string;
    firstName: string | null;
    lastName: string | null;
    email: string;
  }>
) {
  return {
    id: "user-x",
    clerkId: "clerk-x",
    organizationId: "org-1",
    email: "",
    firstName: null,
    lastName: null,
    avatarUrl: null,
    ...overrides,
  };
}

const ORG_ROSTER = [
  orgUser({
    id: OUT_OF_WINDOW_USER_ID,
    firstName: "Grace",
    lastName: "Hopper",
    email: "grace@closedloop.ai",
  }),
  orgUser({ id: NAMELESS_MEMBER_ID }),
];

function usageWithInWindowOwner() {
  return createAgentSessionUsageSummaryFixture(AgentSessionViewerScope.Self, {
    byUser: [
      {
        userId: IN_WINDOW_USER_ID,
        userName: IN_WINDOW_USER_NAME,
        userEmail: "ada@closedloop.ai",
        userAvatarUrl: null,
        sessionCount: 3,
        inputTokens: 0,
        outputTokens: 0,
        cacheReadTokens: 0,
        cacheWriteTokens: 0,
        estimatedCost: 0,
      },
    ],
  });
}

function renderBar({
  filters = DEFAULT_SESSION_FACET_FILTERS,
  scopeUserId,
}: {
  filters?: SessionFacetFilters;
  scopeUserId?: string;
} = {}) {
  return render(
    <AppCoreStoryProviders>
      <SessionsActiveFiltersBar
        filters={filters}
        onFiltersChange={vi.fn()}
        onRemoveScopeUser={scopeUserId ? vi.fn() : undefined}
        scopeUserId={scopeUserId}
        usage={usageWithInWindowOwner()}
      />
    </AppCoreStoryProviders>
  );
}

function rosterWasFetched(): boolean {
  return useOrganizationUsersMock.mock.calls.some(
    ([options]) => options?.enabled === true
  );
}

beforeEach(() => {
  useOrganizationUsersMock.mockReset();
  useOrganizationUsersMock.mockReturnValue({ data: ORG_ROSTER });
});

describe("Sessions Owner name resolution (ISS-4974)", () => {
  it("names an out-of-window owner from the org roster", () => {
    renderBar({
      filters: {
        ...DEFAULT_SESSION_FACET_FILTERS,
        userIds: [OUT_OF_WINDOW_USER_ID],
      },
    });

    expect(
      screen.getByText(`Owner: ${OUT_OF_WINDOW_USER_NAME}`)
    ).toBeInTheDocument();
    expect(screen.queryByText(`Owner: ${OUT_OF_WINDOW_USER_ID}`)).toBeNull();
  });

  it("resolves the ?userId= scope chip through the SAME rule as the facet chip", () => {
    renderBar({ scopeUserId: OUT_OF_WINDOW_USER_ID });

    expect(
      screen.getByText(`Owner: ${OUT_OF_WINDOW_USER_NAME}`)
    ).toBeInTheDocument();
  });

  it("falls back to the raw id for an id belonging to no org member", () => {
    renderBar({
      filters: {
        ...DEFAULT_SESSION_FACET_FILTERS,
        userIds: [STRANGER_USER_ID],
      },
    });

    expect(screen.getByText(`Owner: ${STRANGER_USER_ID}`)).toBeInTheDocument();
    expect(screen.queryByText(UNKNOWN_USER_PLACEHOLDER)).toBeNull();
  });

  it("falls back to the raw id for an org member with no name and no email", () => {
    renderBar({
      filters: {
        ...DEFAULT_SESSION_FACET_FILTERS,
        userIds: [NAMELESS_MEMBER_ID],
      },
    });

    expect(
      screen.getByText(`Owner: ${NAMELESS_MEMBER_ID}`)
    ).toBeInTheDocument();
    expect(screen.queryByText(UNKNOWN_USER_PLACEHOLDER)).toBeNull();
  });

  it("keeps the in-window label authoritative and never fetches the roster for it", () => {
    renderBar({
      filters: {
        ...DEFAULT_SESSION_FACET_FILTERS,
        userIds: [IN_WINDOW_USER_ID],
      },
    });

    expect(
      screen.getByText(`Owner: ${IN_WINDOW_USER_NAME}`)
    ).toBeInTheDocument();
    expect(rosterWasFetched()).toBe(false);
  });

  it("does not fetch the roster on the default unfiltered view", () => {
    renderBar();

    expect(rosterWasFetched()).toBe(false);
  });

  it("degrades to the raw id while the roster is unavailable", () => {
    useOrganizationUsersMock.mockReturnValue({ data: undefined });
    renderBar({
      filters: {
        ...DEFAULT_SESSION_FACET_FILTERS,
        userIds: [OUT_OF_WINDOW_USER_ID],
      },
    });

    expect(
      screen.getByText(`Owner: ${OUT_OF_WINDOW_USER_ID}`)
    ).toBeInTheDocument();
  });
});
