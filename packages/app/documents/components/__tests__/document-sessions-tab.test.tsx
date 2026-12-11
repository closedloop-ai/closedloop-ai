import type { DocumentSessionsResponse } from "@repo/api/src/types/document-sessions";
import { costStat } from "@repo/app/shared/components/sessions-timeline/__tests__/pr-activity-timeline-header-stats.test-helpers";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { formatCostPrecise } from "../../../shared/lib/format-utils";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import {
  completeSessionsTrace,
  partialSessionsTrace,
  sessionsPanelDetail,
} from "../../../test/fixtures/sessions-timeline/panel-fixtures";
import { DOCUMENT_SESSION_GROUP_LABELS } from "../../lib/document-session-contribution";
import {
  RELATED_SESSIONS_EMPTY_MESSAGE,
  RELATED_SESSIONS_ERROR_MESSAGE,
  RELATED_SESSIONS_LOADING_MESSAGE,
} from "../../lib/related-sessions-labels";
import { DocumentSessionsPanel } from "../document-sessions-tab";

const response: DocumentSessionsResponse = {
  detail: {
    id: "document-a",
    sessions: sessionsPanelDetail.sessions,
    mergedTrace: [],
    estimatedCostUsd: sessionsPanelDetail.estimatedCostUsd,
    attributedCostUsd: sessionsPanelDetail.estimatedCostUsd,
  },
  trace: completeSessionsTrace,
};

const allocatedResponse: DocumentSessionsResponse = {
  ...response,
  detail: {
    ...response.detail,
    sessions: sessionsPanelDetail.sessions.map((session, index) => ({
      ...session,
      evenSplitCostUsd: index === 0 ? 1 : 0.5,
    })),
    attributedCostUsd: 1.5,
  },
};

const mixedResponse: DocumentSessionsResponse = {
  ...allocatedResponse,
  detail: {
    ...allocatedResponse.detail,
    sessions: sessionsPanelDetail.sessions.map((session, index) => ({
      ...session,
      evenSplitCostUsd: index === 0 ? 1.5 : null,
    })),
    attributedCostUsd: null,
  },
};

function panel(
  data?: DocumentSessionsResponse,
  isError = false,
  onRetry = vi.fn()
) {
  return (
    <DocumentSessionsPanel
      data={data}
      isError={isError}
      isLoading={!(data || isError)}
      onRetry={onRetry}
    />
  );
}

describe("DocumentSessionsPanel", () => {
  it("renders shared timeline and combined trace without inventing branch or PR context", () => {
    render(panel(response));
    expect(
      screen.getByText("Combined session trace", { exact: false })
    ).toHaveTextContent("2 sessions");
    expect(
      screen.getByText("Sessions", { exact: false, selector: ".bq-act-title" })
    ).toBeVisible();
    expect(screen.queryByText("PR timeline")).not.toBeInTheDocument();
    expect(screen.queryByText("LOC/$")).not.toBeInTheDocument();
  });

  it("keeps unknown population visible as incomplete instead of claiming empty", () => {
    render(
      panel({
        ...response,
        trace: { ...completeSessionsTrace, qualifyingSessionCount: null },
      })
    );
    expect(
      screen.getByText("Combined session trace", { exact: false })
    ).toBeVisible();
    expect(
      screen.getByText("Combined session trace", { exact: false })
    ).not.toHaveTextContent("sessions");
    expect(
      screen.getByText("Sessions", { exact: false, selector: ".bq-act-title" })
    ).not.toHaveTextContent("2 sessions");
    expect(
      screen.queryByText(RELATED_SESSIONS_EMPTY_MESSAGE)
    ).not.toBeInTheDocument();
  });

  it("shows the approved empty state only for a known empty population", () => {
    render(
      panel({
        ...response,
        trace: {
          ...completeSessionsTrace,
          qualifyingSessionCount: 0,
          sessions: [],
          items: [],
        },
      })
    );
    expect(screen.getByText(RELATED_SESSIONS_EMPTY_MESSAGE)).toBeVisible();
    expect(
      screen.queryByText("Combined session trace", { exact: false })
    ).not.toBeInTheDocument();
  });

  it("keeps unavailable trace evidence scoped to sessions without a branch claim", () => {
    render(
      panel({ ...response, trace: { ...partialSessionsTrace, items: [] } })
    );
    expect(screen.getByText("Session trace unavailable")).toBeVisible();
    expect(
      screen.queryByText("Linked Sessions remain part of this Branch", {
        exact: false,
      })
    ).not.toBeInTheDocument();
  });

  it("keeps related sessions visible when every hydration fails", () => {
    render(
      panel({
        ...response,
        detail: { ...response.detail, sessions: [] },
        trace: { ...partialSessionsTrace, items: [] },
      })
    );
    expect(screen.getByText("Session trace unavailable")).toBeVisible();
    expect(
      screen.getByText("Combined session trace", { exact: false })
    ).toHaveTextContent("0 of 2 sessions rendered");
    expect(
      screen.getByText("Sessions", { exact: false, selector: ".bq-act-title" })
    ).toHaveTextContent("0 of 2 sessions");
    expect(
      screen.queryByText("No sessions on this branch yet")
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(RELATED_SESSIONS_EMPTY_MESSAGE)
    ).not.toBeInTheDocument();
  });

  it("renders a complete empty trace without a fabricated branch description", () => {
    render(
      panel({ ...response, trace: { ...completeSessionsTrace, items: [] } })
    );
    expect(screen.getByText("No merged trace")).toBeVisible();
    expect(
      screen.queryByText("No trace captured for this branch yet.")
    ).not.toBeInTheDocument();
  });

  it("shows loading separately from empty", () => {
    render(panel());
    expect(
      screen.getByRole("status", { name: RELATED_SESSIONS_LOADING_MESSAGE })
    ).toBeVisible();
    expect(
      screen.queryByText(RELATED_SESSIONS_EMPTY_MESSAGE)
    ).not.toBeInTheDocument();
  });

  it("shows each session's allocated cost and the allocated total", () => {
    render(panel(allocatedResponse));
    expect(
      within(costStat()).getByText(formatCostPrecise(1.5), { exact: true })
    ).toBeVisible();
    expect(
      within(costStat()).queryByText(formatCostPrecise(4), { exact: true })
    ).not.toBeInTheDocument();
    expect(
      screen.getByTitle(`Fixture A · ${formatCostPrecise(1)}`)
    ).toBeInTheDocument();
    expect(
      screen.getByTitle(`Fixture B · ${formatCostPrecise(0.5)}`)
    ).toBeInTheDocument();
  });

  it("keeps a known session's allocated cost when the total is unknown", () => {
    render(panel(mixedResponse));
    expect(
      screen.getByTitle(`Fixture A · ${formatCostPrecise(1.5)}`)
    ).toBeInTheDocument();
    expect(
      within(costStat()).queryByText(formatCostPrecise(1.5), { exact: true })
    ).not.toBeInTheDocument();
  });

  it("shows a failed read and retries rather than exposing cached success", async () => {
    const retry = vi.fn();
    render(panel(response, true, retry));
    expect(screen.getByRole("alert")).toHaveTextContent(
      RELATED_SESSIONS_ERROR_MESSAGE
    );
    expect(
      screen.queryByText("Combined session trace", { exact: false })
    ).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(retry).toHaveBeenCalledOnce();
  });

  it("draws no session table above the timeline when the server names contributing sessions (ISS-14441)", () => {
    const [contributing] = sessionsPanelDetail.sessions;
    const { container } = render(
      <AppCoreStoryProviders>
        {panel({
          ...response,
          contributingSessionIds: contributing ? [contributing.sessionId] : [],
        })}
      </AppCoreStoryProviders>
    );
    expect(
      container.querySelector(".bq-sessions-main > div")?.firstElementChild
    ).toHaveClass("bq-timeline-sticky");
    expect(screen.queryByRole("columnheader")).not.toBeInTheDocument();
    expect(
      screen.getByText("Combined session trace", { exact: false })
    ).toHaveTextContent("2 sessions");
  });

  describe("group toggle (ISS-14403)", () => {
    const [first, second] = sessionsPanelDetail.sessions;
    const grouped: DocumentSessionsResponse = {
      ...response,
      contributingSessionIds: first ? [first.sessionId] : [],
    };

    function toggle() {
      return screen.getByRole("radiogroup", { name: "Sessions" });
    }

    it("offers All, Contributing only and Related only with their counts", () => {
      render(<AppCoreStoryProviders>{panel(grouped)}</AppCoreStoryProviders>);
      const options = within(toggle()).getAllByRole("radio");
      expect(options.map((option) => option.textContent)).toEqual([
        "All 2",
        "Contributing only 1",
        "Related only 1",
      ]);
      expect(
        within(toggle()).getByRole("radio", { name: "All 2" })
      ).toBeChecked();
    });

    it("names both groups in the bar legend, so colour is not the only cue", () => {
      render(<AppCoreStoryProviders>{panel(grouped)}</AppCoreStoryProviders>);
      expect(
        screen.getByText(DOCUMENT_SESSION_GROUP_LABELS.contributing, {
          selector: ".bq-lg-name",
        })
      ).toBeVisible();
      expect(
        screen.getByText(DOCUMENT_SESSION_GROUP_LABELS.related, {
          selector: ".bq-lg-name",
        })
      ).toBeVisible();
    });

    it("narrows the timeline and combined trace to the picked group", async () => {
      render(<AppCoreStoryProviders>{panel(grouped)}</AppCoreStoryProviders>);
      await userEvent.click(
        within(toggle()).getByRole("radio", { name: "Contributing only 1" })
      );
      expect(
        screen.getByText("Combined session trace", { exact: false })
      ).toHaveTextContent("1 session");
      expect(
        screen.queryByText(DOCUMENT_SESSION_GROUP_LABELS.related, {
          selector: ".bq-lg-name",
        })
      ).not.toBeInTheDocument();
      await userEvent.click(
        within(toggle()).getByRole("radio", { name: "All 2" })
      );
      expect(
        screen.getByText("Combined session trace", { exact: false })
      ).toHaveTextContent("2 sessions");
    });

    it("keeps an empty group in the toggle with its 0, not pickable", () => {
      render(
        <AppCoreStoryProviders>
          {panel({
            ...response,
            contributingSessionIds: [
              first?.sessionId ?? "",
              second?.sessionId ?? "",
            ],
          })}
        </AppCoreStoryProviders>
      );
      expect(
        within(toggle()).getByRole("radio", { name: "Related only 0" })
      ).toBeDisabled();
    });

    it("counts and discloses a group's session that failed to load", async () => {
      const partial: DocumentSessionsResponse = {
        ...grouped,
        detail: {
          ...grouped.detail,
          sessions: grouped.detail.sessions.filter(
            (session) => session.sessionId === first?.sessionId
          ),
        },
        trace: partialSessionsTrace,
      };
      render(<AppCoreStoryProviders>{panel(partial)}</AppCoreStoryProviders>);
      expect(
        within(toggle()).getByRole("radio", { name: "All 2" })
      ).toBeChecked();
      const related = within(toggle()).getByRole("radio", {
        name: "Related only 1",
      });
      expect(related).toBeEnabled();
      await userEvent.click(related);
      expect(
        screen.getByText("Combined session trace", { exact: false })
      ).toHaveTextContent("0 of 1");
    });

    it("stays on All after an emptied group is refilled by a refetch", async () => {
      const { rerender } = render(
        <AppCoreStoryProviders>{panel(grouped)}</AppCoreStoryProviders>
      );
      await userEvent.click(
        within(toggle()).getByRole("radio", { name: "Related only 1" })
      );
      rerender(
        <AppCoreStoryProviders>
          {panel({
            ...response,
            contributingSessionIds: [
              first?.sessionId ?? "",
              second?.sessionId ?? "",
            ],
          })}
        </AppCoreStoryProviders>
      );
      expect(
        within(toggle()).getByRole("radio", { name: "All 2" })
      ).toBeChecked();
      rerender(<AppCoreStoryProviders>{panel(grouped)}</AppCoreStoryProviders>);
      expect(
        within(toggle()).getByRole("radio", { name: "All 2" })
      ).toBeChecked();
      expect(
        screen.getByText("Combined session trace", { exact: false })
      ).toHaveTextContent("2 sessions");
    });

    it("draws no toggle for a server that names no groups", () => {
      render(<AppCoreStoryProviders>{panel(response)}</AppCoreStoryProviders>);
      expect(
        screen.queryByRole("radiogroup", { name: "Sessions" })
      ).not.toBeInTheDocument();
    });
  });
});
