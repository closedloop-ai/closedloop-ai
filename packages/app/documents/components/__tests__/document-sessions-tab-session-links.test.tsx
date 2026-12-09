import type { DocumentDetail } from "@repo/api/src/types/document";
import type { DocumentSessionsResponse } from "@repo/api/src/types/document-sessions";
import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TRACE_SESSION_LINKS_LABEL } from "../../../shared/components/sessions-timeline/trace-session-links";
import { AppCoreStoryProviders } from "../../../shared/storybook/decorators";
import {
  completeSessionsTrace,
  sessionsPanelDetail,
} from "../../../test/fixtures/sessions-timeline/panel-fixtures";
import { DocumentSessionsTab } from "../document-sessions-tab";

const RESPONSE: DocumentSessionsResponse = {
  detail: {
    id: "document-a",
    sessions: sessionsPanelDetail.sessions,
    mergedTrace: [],
    estimatedCostUsd: sessionsPanelDetail.estimatedCostUsd,
    attributedCostUsd: sessionsPanelDetail.estimatedCostUsd,
  },
  trace: completeSessionsTrace,
};

vi.mock("../../hooks/use-document-sessions", () => ({
  useDocumentSessions: () => ({
    data: RESPONSE,
    isError: false,
    isLoading: false,
    refetch: vi.fn(),
  }),
}));

const TWO_SESSIONS_RE = /2 sessions/;

describe("DocumentSessionsTab trace session links (ISS-14441)", () => {
  it("links each session in the trace to its org-scoped Session detail", async () => {
    render(
      <AppCoreStoryProviders>
        <DocumentSessionsTab
          document={{ id: "document-a" } as DocumentDetail}
        />
      </AppCoreStoryProviders>
    );

    await userEvent.click(
      screen.getByRole("button", { name: TWO_SESSIONS_RE })
    );
    const links = within(
      screen.getByRole("navigation", { name: TRACE_SESSION_LINKS_LABEL })
    ).getAllByRole("link");

    expect(links.map((link) => link.getAttribute("href"))).toEqual(
      sessionsPanelDetail.sessions.map(
        (session) => `/org-test/sessions/${session.sessionId}`
      )
    );
  });
});
