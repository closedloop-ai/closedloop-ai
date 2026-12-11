import { SESSION_DETAIL_LOADING_SLOT } from "@repo/app/agents/lib/session-detail-slots";
import { ApiError } from "@repo/app/shared/api/api-error";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { AppCoreStoryProviders } from "../../../../shared/storybook/decorators";
import { populatedAgentSessionDetailFixture } from "../agent-session-detail-fixtures";
import {
  classifySessionDetailError,
  SessionDetailErrorKind,
} from "../agent-session-detail-states";
import { AgentSessionShellView } from "../agent-session-shell-view";

const BACK_TO_SESSIONS_LINK_NAME = /back to sessions/i;
const SKELETON_SELECTOR = `[data-slot="${SESSION_DETAIL_LOADING_SLOT}"]`;

function renderState(ui: React.ReactElement) {
  return render(<AppCoreStoryProviders>{ui}</AppCoreStoryProviders>);
}

describe("AgentSessionShellView missing/errored states (FEA-3984)", () => {
  it("shows the skeleton for a genuine first load (pending, no row yet)", () => {
    renderState(<AgentSessionShellView backHref="/sessions" isLoading />);

    expect(document.querySelector(SKELETON_SELECTOR)).toBeInTheDocument();
    expect(screen.queryByText("Session not found")).not.toBeInTheDocument();
    expect(screen.queryByText("Session unavailable")).not.toBeInTheDocument();
  });

  it("shows not-found (no skeleton) once a missing-id read settles with a 404", () => {
    renderState(
      <AgentSessionShellView
        backHref="/sessions"
        errorKind={SessionDetailErrorKind.NotPresent}
        isError
        isLoading={false}
      />
    );

    expect(document.querySelector(SKELETON_SELECTOR)).not.toBeInTheDocument();
    expect(screen.getByText("Session not found")).toBeInTheDocument();
    expect(screen.queryByText("Session unavailable")).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: BACK_TO_SESSIONS_LINK_NAME })
    ).toHaveAttribute("href", "/sessions");
  });

  it("shows the unavailable variant (not not-found) for a non-404 provider error", () => {
    renderState(
      <AgentSessionShellView
        backHref="/sessions"
        errorKind={SessionDetailErrorKind.ProviderError}
        isError
        isLoading={false}
      />
    );

    expect(document.querySelector(SKELETON_SELECTOR)).not.toBeInTheDocument();
    expect(screen.getByText("Session unavailable")).toBeInTheDocument();
    expect(screen.queryByText("Session not found")).not.toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: BACK_TO_SESSIONS_LINK_NAME })
    ).toHaveAttribute("href", "/sessions");
  });

  it("keeps loaded content over a stray isLoading (no skeleton flash on refetch)", () => {
    renderState(
      <AgentSessionShellView
        backHref="/sessions"
        isLoading
        session={populatedAgentSessionDetailFixture}
      />
    );

    expect(document.querySelector(SKELETON_SELECTOR)).not.toBeInTheDocument();
    expect(screen.getByText("Session Trace")).toBeInTheDocument();
    expect(screen.queryByText("Session not found")).not.toBeInTheDocument();
  });
});

describe("classifySessionDetailError (FEA-3984)", () => {
  it("classifies a 404 ApiError as NotPresent", () => {
    expect(classifySessionDetailError(new ApiError("gone", 404))).toBe(
      SessionDetailErrorKind.NotPresent
    );
  });

  it("classifies a 5xx ApiError as ProviderError", () => {
    expect(classifySessionDetailError(new ApiError("boom", 503))).toBe(
      SessionDetailErrorKind.ProviderError
    );
  });

  it("classifies a non-ApiError (network throw) as ProviderError", () => {
    expect(classifySessionDetailError(new Error("network down"))).toBe(
      SessionDetailErrorKind.ProviderError
    );
    expect(classifySessionDetailError(undefined)).toBe(
      SessionDetailErrorKind.ProviderError
    );
  });
});
