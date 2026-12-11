import { ARTIFACT_STATUS_DETAIL } from "@repo/api/src/types/artifact-status";
import {
  ARTIFACT_STATUS_DETAIL_LABELS,
  ARTIFACT_STATUS_UNKNOWN_TOOLTIP,
  UNKNOWN_ARTIFACT_STATUS_DISPLAY,
} from "@repo/api/src/types/artifact-status-display";
import { SESSION_STATUS } from "@repo/api/src/types/session-status";
import { artifactStatusLabel } from "@repo/app/shared/components/artifact-status/artifact-status-presentation";
import { sessionStatusView } from "@repo/app/shared/lib/artifact-status-adapter";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import {
  createAgentSessionDetailFixture,
  populatedAgentSessionDetailFixture,
  unknownStateAgentSessionDetailFixture,
} from "../agent-session-detail-fixtures";
import { AgentSessionShellView } from "../agent-session-shell-view";

const UNKNOWN_STATUS_LABEL = "Unknown";

afterEach(() => vi.useRealTimers());

describe("AgentSessionShellView unknown session state (ISS-4654)", () => {
  it("renders the Active badge instead of crashing on a state this build does not know", () => {
    const { container } = render(
      <AppCoreStoryProviders>
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={unknownStateAgentSessionDetailFixture}
        />
      </AppCoreStoryProviders>
    );

    expect(screen.getByText("Session Trace")).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Details" }), {
      button: 0,
      ctrlKey: false,
    });
    expect(statusRow(container)).toHaveTextContent(SESSION_ACTIVE_LABEL);
  });

  it("still renders a known state with its own label", () => {
    render(
      <AppCoreStoryProviders>
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={populatedAgentSessionDetailFixture}
        />
      </AppCoreStoryProviders>
    );

    expect(screen.getByText("Session Trace")).toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole("tab", { name: "Details" }), {
      button: 0,
      ctrlKey: false,
    });
    expect(screen.queryByText(UNKNOWN_STATUS_LABEL)).not.toBeInTheDocument();
  });

  it("renders an unparsable status as plain Active, with no leftover Unknown disclosure", () => {
    const { container } = render(
      <AppCoreStoryProviders>
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={unknownStateAgentSessionDetailFixture}
        />
      </AppCoreStoryProviders>
    );

    fireEvent.mouseDown(screen.getByRole("tab", { name: "Details" }), {
      button: 0,
      ctrlKey: false,
    });
    const row = statusRow(container);
    expect(row).toHaveTextContent(SESSION_ACTIVE_LABEL);
  });

  it("reads a future raw status as Running under the champion", () => {
    const { container } = render(
      <AppCoreStoryProviders>
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={unknownStateAgentSessionDetailFixture}
        />
      </AppCoreStoryProviders>
    );

    fireEvent.mouseDown(screen.getByRole("tab", { name: "Details" }), {
      button: 0,
      ctrlKey: false,
    });
    const row = statusRow(container);
    expect(row).toHaveTextContent(
      ARTIFACT_STATUS_DETAIL_LABELS[ARTIFACT_STATUS_DETAIL.SessionRunning]
    );
    expect(row).not.toHaveTextContent(UNKNOWN_STATUS_LABEL);
    expect(screen.queryByTitle(ARTIFACT_STATUS_UNKNOWN_TOOLTIP)).toBeNull();
    expect(
      screen.queryByRole("img", {
        name: UNKNOWN_ARTIFACT_STATUS_DISPLAY.accessibleName,
      })
    ).toBeNull();
  });

  it("leaves a recognized status unexplained on the expanded row", () => {
    const { container } = render(
      <AppCoreStoryProviders>
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={populatedAgentSessionDetailFixture}
        />
      </AppCoreStoryProviders>
    );

    fireEvent.mouseDown(screen.getByRole("tab", { name: "Details" }), {
      button: 0,
      ctrlKey: false,
    });
    const row = statusRow(container);
    expect(row).toHaveTextContent(SESSION_INACTIVE_LABEL);
  });

  it("keeps the Properties status aligned with the header once staleness stopped folding it", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-09-17T12:00:00.000Z"));
    const { container, unmount } = render(
      <AppCoreStoryProviders>
        <AgentSessionShellView
          backHref="/sessions"
          isLoading={false}
          session={createAgentSessionDetailFixture({
            endedAt: null,
            lastActivityAt: new Date("2026-09-15T12:00:00.000Z"),
            startedAt: new Date("2026-09-15T11:00:00.000Z"),
            status: SESSION_STATUS.ACTIVE,
          })}
        />
      </AppCoreStoryProviders>
    );

    fireEvent.mouseDown(screen.getByRole("tab", { name: "Details" }), {
      button: 0,
      ctrlKey: false,
    });
    expect(statusRow(container)).toHaveTextContent(SESSION_ACTIVE_LABEL);
    unmount();
  });
});

function statusRow(container: HTMLElement): HTMLElement {
  const row = container.querySelector<HTMLElement>(
    '[data-details-field="status"]'
  );
  if (!row) {
    throw new Error("Details rendered no Status row");
  }
  return row;
}

const SESSION_ACTIVE_LABEL = artifactStatusLabel(
  sessionStatusView("status-label", SESSION_STATUS.ACTIVE)
);
const SESSION_INACTIVE_LABEL = artifactStatusLabel(
  sessionStatusView("status-label", SESSION_STATUS.INACTIVE)
);
