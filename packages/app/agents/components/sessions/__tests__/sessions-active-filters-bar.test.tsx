import { SESSION_CHANGE_PRESENCE_OPTIONS } from "@repo/api/src/agent-session-filters";
import { AgentSessionViewerScope } from "@repo/api/src/types/agent-session";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import {
  DEFAULT_SESSION_FACET_FILTERS,
  type SessionFacetFilters,
} from "../../../lib/session-filter-adapter";
import { createAgentSessionUsageSummaryFixture } from "../session-list-fixtures";
import { SessionsActiveFiltersBar } from "../sessions-active-filters-bar";

const OWNER_USER_ID = "user-ada";
const STATUS_CHIP_TEXT = /Status:/;
const OWNER_CHIP_TEXT = /Owner:/;
const STATUS_CHIP_LABEL = "Status: Completed";
const SCOPE_OWNER_CHIP_LABEL = "Owner: Ada Lovelace";
const UNRESOLVED_SCOPE_USER_ID_TEXT = /^Owner: user-not-in-usage$/;
const RETIRED_SCOPE_PLACEHOLDER_TEXT = /Selected user/;
const PROJECT_ID = "019f8008-1969-74f9-b056-99c13cca9a07";
const PROJECT_NAME = "ClosedLoop AI";
const PROJECT_CHIP_LABEL = `Project: ${PROJECT_NAME}`;
const PROJECT_CHIP_TEXT = /Project:/;

function usageWithOwner() {
  return createAgentSessionUsageSummaryFixture(AgentSessionViewerScope.Self, {
    byUser: [
      {
        userId: OWNER_USER_ID,
        userName: "Ada Lovelace",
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

describe("SessionsActiveFiltersBar", () => {
  it("renders nothing when no facet is active", () => {
    const { container } = render(
      <AppCoreStoryProviders>
        <SessionsActiveFiltersBar
          filters={DEFAULT_SESSION_FACET_FILTERS}
          onFiltersChange={vi.fn()}
        />
      </AppCoreStoryProviders>
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("renders one labeled chip per active facet value using the facet label map", () => {
    render(
      <AppCoreStoryProviders>
        <SessionsActiveFiltersBar
          filters={{
            ...DEFAULT_SESSION_FACET_FILTERS,
            statuses: [SESSION_STATUS.INACTIVE],
            userIds: [OWNER_USER_ID],
          }}
          onFiltersChange={vi.fn()}
          usage={usageWithOwner()}
        />
      </AppCoreStoryProviders>
    );

    expect(screen.getByText(STATUS_CHIP_LABEL)).toBeVisible();
    expect(screen.getByText("Owner: Ada Lovelace")).toBeVisible();
  });

  it("renders a removable chip for a Changes selection from the URL", async () => {
    const user = userEvent.setup();
    const changeOptionLabel = SESSION_CHANGE_PRESENCE_OPTIONS[0].label;
    render(
      <AppCoreStoryProviders>
        <ActiveFiltersHarness
          initial={{
            ...DEFAULT_SESSION_FACET_FILTERS,
            changePresence: [SESSION_CHANGE_PRESENCE_OPTIONS[0].id],
          }}
          usage={usageWithOwner()}
        />
      </AppCoreStoryProviders>
    );

    expect(screen.getByText(`Changes: ${changeOptionLabel}`)).toBeVisible();

    await user.click(screen.getByRole("button", { name: "Clear all" }));
    expect(
      screen.queryByText(`Changes: ${changeOptionLabel}`)
    ).not.toBeInTheDocument();
  });

  it("removing a chip clears just that facet value", async () => {
    const user = userEvent.setup();
    render(
      <AppCoreStoryProviders>
        <ActiveFiltersHarness
          initial={{
            ...DEFAULT_SESSION_FACET_FILTERS,
            statuses: [SESSION_STATUS.INACTIVE],
            userIds: [OWNER_USER_ID],
          }}
          usage={usageWithOwner()}
        />
      </AppCoreStoryProviders>
    );

    await user.click(
      screen.getByRole("button", { name: "Remove Owner: Ada Lovelace filter" })
    );

    expect(screen.queryByText("Owner: Ada Lovelace")).not.toBeInTheDocument();
    expect(screen.getByText(STATUS_CHIP_LABEL)).toBeVisible();
  });

  it("clear-all resets every facet", async () => {
    const user = userEvent.setup();
    render(
      <AppCoreStoryProviders>
        <ActiveFiltersHarness
          initial={{
            ...DEFAULT_SESSION_FACET_FILTERS,
            statuses: [SESSION_STATUS.INACTIVE],
            userIds: [OWNER_USER_ID],
          }}
          usage={usageWithOwner()}
        />
      </AppCoreStoryProviders>
    );

    await user.click(screen.getByRole("button", { name: "Clear all" }));

    expect(screen.queryByText(STATUS_CHIP_TEXT)).not.toBeInTheDocument();
    expect(screen.queryByText(OWNER_CHIP_TEXT)).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Clear all" })
    ).not.toBeInTheDocument();
  });

  it("delegates Clear all to onClearAll (the host's total clear) when provided", async () => {
    const user = userEvent.setup();
    const onClearAll = vi.fn();
    const onFiltersChange = vi.fn();
    render(
      <AppCoreStoryProviders>
        <SessionsActiveFiltersBar
          filters={{
            ...DEFAULT_SESSION_FACET_FILTERS,
            statuses: [SESSION_STATUS.INACTIVE],
          }}
          onClearAll={onClearAll}
          onFiltersChange={onFiltersChange}
          usage={usageWithOwner()}
        />
      </AppCoreStoryProviders>
    );

    await user.click(screen.getByRole("button", { name: "Clear all" }));

    expect(onClearAll).toHaveBeenCalledTimes(1);
    expect(onFiltersChange).not.toHaveBeenCalled();
  });
});

describe("SessionsActiveFiltersBar selected-user scope (ISS-4728)", () => {
  it("names the `?userId` scope as an Owner chip using the Owner facet's own label", () => {
    render(
      <AppCoreStoryProviders>
        <SessionsActiveFiltersBar
          filters={DEFAULT_SESSION_FACET_FILTERS}
          onFiltersChange={vi.fn()}
          onRemoveScopeUser={vi.fn()}
          scopeUserId={OWNER_USER_ID}
          usage={usageWithOwner()}
        />
      </AppCoreStoryProviders>
    );

    expect(screen.getByText(SCOPE_OWNER_CHIP_LABEL)).toBeInTheDocument();
  });

  it("removes ONLY the scope — the host's URL-param strip, not a facet toggle", async () => {
    const user = userEvent.setup();
    const onRemoveScopeUser = vi.fn();
    const onFiltersChange = vi.fn();
    render(
      <AppCoreStoryProviders>
        <SessionsActiveFiltersBar
          filters={DEFAULT_SESSION_FACET_FILTERS}
          onFiltersChange={onFiltersChange}
          onRemoveScopeUser={onRemoveScopeUser}
          scopeUserId={OWNER_USER_ID}
          usage={usageWithOwner()}
        />
      </AppCoreStoryProviders>
    );

    await user.click(
      screen.getByRole("button", {
        name: `Remove ${SCOPE_OWNER_CHIP_LABEL} filter`,
      })
    );

    expect(onRemoveScopeUser).toHaveBeenCalledTimes(1);
    expect(onRemoveScopeUser).toHaveBeenCalledWith(
      DEFAULT_SESSION_FACET_FILTERS
    );
    expect(onFiltersChange).not.toHaveBeenCalled();
  });

  it("collapses into ONE chip when the same user is also a selected Owner facet, and removing it undoes both", async () => {
    const user = userEvent.setup();
    const onRemoveScopeUser = vi.fn();
    const onFiltersChange = vi.fn();
    render(
      <AppCoreStoryProviders>
        <SessionsActiveFiltersBar
          filters={{
            ...DEFAULT_SESSION_FACET_FILTERS,
            userIds: [OWNER_USER_ID],
          }}
          onFiltersChange={onFiltersChange}
          onRemoveScopeUser={onRemoveScopeUser}
          scopeUserId={OWNER_USER_ID}
          usage={usageWithOwner()}
        />
      </AppCoreStoryProviders>
    );

    expect(screen.getAllByText(SCOPE_OWNER_CHIP_LABEL)).toHaveLength(1);

    await user.click(
      screen.getByRole("button", {
        name: `Remove ${SCOPE_OWNER_CHIP_LABEL} filter`,
      })
    );

    expect(onRemoveScopeUser).toHaveBeenCalledTimes(1);
    expect(onRemoveScopeUser).toHaveBeenCalledWith(
      expect.objectContaining({ userIds: [] })
    );
    expect(onFiltersChange).not.toHaveBeenCalled();
  });

  it("keeps every OTHER facet selection when the merged chip is removed", async () => {
    const user = userEvent.setup();
    const onRemoveScopeUser = vi.fn();
    render(
      <AppCoreStoryProviders>
        <SessionsActiveFiltersBar
          filters={{
            ...DEFAULT_SESSION_FACET_FILTERS,
            statuses: ["completed"],
            userIds: [OWNER_USER_ID],
          }}
          onFiltersChange={vi.fn()}
          onRemoveScopeUser={onRemoveScopeUser}
          scopeUserId={OWNER_USER_ID}
          usage={usageWithOwner()}
        />
      </AppCoreStoryProviders>
    );

    await user.click(
      screen.getByRole("button", {
        name: `Remove ${SCOPE_OWNER_CHIP_LABEL} filter`,
      })
    );

    expect(onRemoveScopeUser).toHaveBeenCalledWith(
      expect.objectContaining({ statuses: ["completed"], userIds: [] })
    );
  });

  it("falls back to the raw user id, the same treatment a dropped-out-of-range Owner facet value gets", () => {
    render(
      <AppCoreStoryProviders>
        <SessionsActiveFiltersBar
          filters={DEFAULT_SESSION_FACET_FILTERS}
          onFiltersChange={vi.fn()}
          onRemoveScopeUser={vi.fn()}
          scopeUserId="user-not-in-usage"
          usage={usageWithOwner()}
        />
      </AppCoreStoryProviders>
    );

    expect(screen.getByText(UNRESOLVED_SCOPE_USER_ID_TEXT)).toBeInTheDocument();
    expect(
      screen.queryByText(RETIRED_SCOPE_PLACEHOLDER_TEXT)
    ).not.toBeInTheDocument();
  });

  it("stays inert for a surface with no such scope (desktop passes neither prop)", () => {
    const { container } = render(
      <AppCoreStoryProviders>
        <SessionsActiveFiltersBar
          filters={DEFAULT_SESSION_FACET_FILTERS}
          onFiltersChange={vi.fn()}
          usage={usageWithOwner()}
        />
      </AppCoreStoryProviders>
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("renders no chip when the scope has no way to be removed", () => {
    const { container } = render(
      <AppCoreStoryProviders>
        <SessionsActiveFiltersBar
          filters={DEFAULT_SESSION_FACET_FILTERS}
          onFiltersChange={vi.fn()}
          scopeUserId={OWNER_USER_ID}
          usage={usageWithOwner()}
        />
      </AppCoreStoryProviders>
    );

    expect(container).toBeEmptyDOMElement();
  });

  it("renders a Project chip for a selection arriving from a deep link", () => {
    render(
      <AppCoreStoryProviders>
        <ActiveFiltersHarness
          includeProjectFilter={true}
          initial={{
            ...DEFAULT_SESSION_FACET_FILTERS,
            projectIds: [PROJECT_ID],
          }}
          usage={usageWithProject()}
        />
      </AppCoreStoryProviders>
    );

    expect(screen.getByText(PROJECT_CHIP_LABEL)).toBeVisible();
  });

  it("clearing the Project chip restores the unfiltered set", async () => {
    const user = userEvent.setup();
    render(
      <AppCoreStoryProviders>
        <ActiveFiltersHarness
          includeProjectFilter={true}
          initial={{
            ...DEFAULT_SESSION_FACET_FILTERS,
            projectIds: [PROJECT_ID],
            statuses: [SESSION_STATUS.INACTIVE],
          }}
          usage={usageWithProject()}
        />
      </AppCoreStoryProviders>
    );

    await user.click(
      screen.getByRole("button", {
        name: `Remove ${PROJECT_CHIP_LABEL} filter`,
      })
    );

    expect(screen.queryByText(PROJECT_CHIP_LABEL)).not.toBeInTheDocument();
    expect(screen.getByText(STATUS_CHIP_LABEL)).toBeVisible();
  });

  it("renders no Project chip on a surface that does not offer the facet", () => {
    render(
      <AppCoreStoryProviders>
        <ActiveFiltersHarness
          initial={{
            ...DEFAULT_SESSION_FACET_FILTERS,
            projectIds: [PROJECT_ID],
            statuses: [SESSION_STATUS.INACTIVE],
          }}
          usage={usageWithProject()}
        />
      </AppCoreStoryProviders>
    );

    expect(screen.queryByText(PROJECT_CHIP_TEXT)).not.toBeInTheDocument();
    expect(screen.getByText(STATUS_CHIP_LABEL)).toBeVisible();
  });
});

function ActiveFiltersHarness({
  initial,
  usage,
  includeProjectFilter,
}: {
  initial: SessionFacetFilters;
  usage: ReturnType<typeof usageWithOwner>;
  includeProjectFilter?: boolean;
}) {
  const [filters, setFilters] = useState<SessionFacetFilters>(initial);
  return (
    <SessionsActiveFiltersBar
      filters={filters}
      includeProjectFilter={includeProjectFilter}
      onFiltersChange={setFilters}
      usage={usage}
    />
  );
}

function usageWithProject() {
  return createAgentSessionUsageSummaryFixture(AgentSessionViewerScope.Self, {
    byProject: [
      {
        projectId: PROJECT_ID,
        projectName: PROJECT_NAME,
        sessionCount: 9,
      },
    ],
  });
}
