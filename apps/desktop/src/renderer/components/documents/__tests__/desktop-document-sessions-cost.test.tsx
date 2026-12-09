import type { DocumentSessionsResponse } from "@repo/api/src/types/document-sessions";
import { DocumentSessionsPanel } from "@repo/app/documents/components/document-sessions-tab";
import { useDocumentSessions } from "@repo/app/documents/hooks/use-document-sessions";
import { costStat } from "@repo/app/shared/components/sessions-timeline/__tests__/pr-activity-timeline-header-stats.test-helpers";
import { formatCostPrecise } from "@repo/app/shared/lib/format-utils";
import { AppCoreStoryProviders } from "@repo/app/shared/storybook/decorators";
import {
  completeSessionsTrace,
  sessionsPanelDetail,
} from "@repo/app/test/fixtures/sessions-timeline/panel-fixtures";
import { render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  restoreDesktopApi,
  setupDesktopAppCoreApi,
} from "../../../shared-agent-sessions/__tests__/support/desktop-app-core-test-api";
import { DesktopAppCoreProvider } from "../../../shared-agent-sessions/desktop-app-core-provider";

const DOCUMENT_ID = "0199a1b2-0000-7000-8000-00000000d002";

const allocated: DocumentSessionsResponse = {
  detail: {
    id: DOCUMENT_ID,
    sessions: sessionsPanelDetail.sessions.map((session, index) => ({
      ...session,
      evenSplitCostUsd: index === 0 ? 1 : 0.5,
    })),
    mergedTrace: [],
    estimatedCostUsd: sessionsPanelDetail.estimatedCostUsd,
    attributedCostUsd: 1.5,
  },
  trace: completeSessionsTrace,
};

const mixed: DocumentSessionsResponse = {
  ...allocated,
  detail: {
    ...allocated.detail,
    sessions: sessionsPanelDetail.sessions.map((session, index) => ({
      ...session,
      evenSplitCostUsd: index === 0 ? 1.5 : null,
    })),
    attributedCostUsd: null,
  },
};

beforeEach(() => {
  vi.stubGlobal("matchMedia", (query: string) => ({
    addEventListener: () => undefined,
    addListener: () => undefined,
    dispatchEvent: () => false,
    matches: false,
    media: query,
    onchange: null,
    removeEventListener: () => undefined,
    removeListener: () => undefined,
  }));
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  restoreDesktopApi();
});

describe("the document Sessions tab's cost on Desktop (ISS-12863)", () => {
  it("shows each session's allocated cost and the allocated total", async () => {
    const { cloudApiFetch } = setupDesktopAppCoreApi((path) =>
      path === `/documents/${DOCUMENT_ID}/sessions` ? allocated : []
    );
    render(
      <AppCoreStoryProviders>
        <DesktopAppCoreProvider>
          <SessionsTab />
        </DesktopAppCoreProvider>
      </AppCoreStoryProviders>
    );

    await waitFor(() =>
      expect(
        within(costStat()).getByText(formatCostPrecise(1.5), { exact: true })
      ).toBeTruthy()
    );
    expect(cloudApiFetch).toHaveBeenCalledWith(
      expect.objectContaining({ path: `/documents/${DOCUMENT_ID}/sessions` })
    );
    expect(
      within(costStat()).queryByText(formatCostPrecise(4), { exact: true })
    ).toBeNull();
    expect(
      screen.getByTitle(`Fixture A · ${formatCostPrecise(1)}`)
    ).toBeTruthy();
    expect(
      screen.getByTitle(`Fixture B · ${formatCostPrecise(0.5)}`)
    ).toBeTruthy();
  });

  it("keeps a known session's allocated cost when the total is unknown", async () => {
    setupDesktopAppCoreApi((path) =>
      path === `/documents/${DOCUMENT_ID}/sessions` ? mixed : []
    );
    render(
      <AppCoreStoryProviders>
        <DesktopAppCoreProvider>
          <SessionsTab />
        </DesktopAppCoreProvider>
      </AppCoreStoryProviders>
    );

    await waitFor(() =>
      expect(
        screen.getByTitle(`Fixture A · ${formatCostPrecise(1.5)}`)
      ).toBeTruthy()
    );
    expect(
      within(costStat()).queryByText(formatCostPrecise(1.5), { exact: true })
    ).toBeNull();
  });

  it("draws no session table above the timeline when the server names contributing sessions (ISS-14441)", async () => {
    const [contributing] = sessionsPanelDetail.sessions;
    setupDesktopAppCoreApi((path) =>
      path === `/documents/${DOCUMENT_ID}/sessions`
        ? {
            ...allocated,
            contributingSessionIds: contributing
              ? [contributing.sessionId]
              : [],
          }
        : []
    );
    const { container } = render(
      <AppCoreStoryProviders>
        <DesktopAppCoreProvider>
          <SessionsTab />
        </DesktopAppCoreProvider>
      </AppCoreStoryProviders>
    );

    await waitFor(() =>
      expect(
        screen.getByText("Combined session trace", { exact: false }).textContent
      ).toContain("2 sessions")
    );
    expect(
      container
        .querySelector(".bq-sessions-main > div")
        ?.firstElementChild?.classList.contains("bq-timeline-sticky")
    ).toBe(true);
    expect(screen.queryByRole("columnheader")).toBeNull();
  });
});

function SessionsTab() {
  const query = useDocumentSessions(DOCUMENT_ID);
  return (
    <DocumentSessionsPanel
      data={query.data}
      isError={query.isError}
      isLoading={query.isLoading}
      onRetry={() => query.refetch()}
    />
  );
}
