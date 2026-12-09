import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { SessionsEmptyState } from "../../../agents/components/sessions/sessions-empty-state";
import { renderSessionsListLoading } from "../../../agents/components/sessions/sessions-list-loading-body";
import {
  BranchesEmptyState,
  BranchesEmptyVariant,
} from "../../../branches/components/branches-empty-state";
import { ListReadErrorAlert } from "../list-read-error-alert";

describe("ListReadErrorAlert (ISS-7521)", () => {
  it("renders error-variant alert chrome with a title, a description and the host's action", () => {
    render(
      <ListReadErrorAlert
        action={<button type="button">Retry</button>}
        description="Something went wrong loading your things."
        title="Couldn't load things"
      />
    );

    const alert = screen.getByRole("alert");
    expect(alert).toHaveAttribute("data-slot", "alert");
    expect(screen.getByText("Couldn't load things")).toBeInTheDocument();
    expect(
      screen.getByText("Something went wrong loading your things.")
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });

  it("renders without an action rather than inventing one", () => {
    render(
      <ListReadErrorAlert
        description="Something went wrong loading your things."
        title="Couldn't load things"
      />
    );

    expect(screen.getByRole("alert")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
  });

  it("renders a title and recovery action when the host has no detail copy", () => {
    render(
      <ListReadErrorAlert
        action={<button type="button">Retry</button>}
        title="Couldn't load the summary metrics."
      />
    );

    expect(screen.getByRole("alert")).toHaveAttribute("data-slot", "alert");
    expect(
      screen.getByText("Couldn't load the summary metrics.")
    ).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
  });
});

describe("Sessions and Branches errored empties share one alert (ISS-7521)", () => {
  function erroredAlertChrome(container: HTMLElement): {
    alertClass: string | null;
    descriptionClass: string | null;
    iconCount: number;
  } {
    const alert = container.querySelector('[role="alert"]');
    const description = container.querySelector(
      '[data-slot="alert-description"]'
    );
    return {
      alertClass: alert?.getAttribute("class") ?? null,
      descriptionClass: description?.getAttribute("class") ?? null,
      iconCount: alert?.querySelectorAll("svg").length ?? 0,
    };
  }

  it("renders identical alert chrome on both errored empties", () => {
    const sessions = render(
      <SessionsEmptyState
        onRetry={() => undefined}
        signals={{ isUnavailable: true, hasActiveFilters: false }}
      />
    );
    const sessionsChrome = erroredAlertChrome(sessions.container);
    sessions.unmount();

    const branches = render(
      <BranchesEmptyState
        onRetry={() => undefined}
        variant={BranchesEmptyVariant.Unavailable}
      />
    );
    const branchesChrome = erroredAlertChrome(branches.container);
    branches.unmount();

    expect(sessionsChrome.alertClass).not.toBeNull();
    expect(sessionsChrome.descriptionClass).not.toBeNull();
    expect(sessionsChrome.iconCount).toBe(1);
    expect(branchesChrome).toEqual(sessionsChrome);
  });

  it("keeps a stalled load out of the error alert entirely (ISS-11204)", () => {
    const { container } = render(
      <div>
        {renderSessionsListLoading({
          hasData: false,
          isLoading: true,
          loadingLabel: undefined,
          stallPhase: "hard",
        })}
      </div>
    );

    expect(screen.getByRole("status")).toBeInTheDocument();
    expect(screen.getByText("Loading sessions...")).toBeInTheDocument();

    expect(container.querySelector('[role="alert"]')).toBeNull();
    expect(
      screen.queryByText("Sessions are temporarily unavailable")
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText("Couldn't load sessions")
    ).not.toBeInTheDocument();
  });

  it("keeps each surface naming its own noun, never the other's", () => {
    const sessions = render(
      <SessionsEmptyState
        signals={{ isUnavailable: true, hasActiveFilters: false }}
      />
    );
    expect(screen.getByText("Couldn't load sessions")).toBeInTheDocument();
    expect(
      screen.getByText("Something went wrong loading your sessions.")
    ).toBeInTheDocument();
    sessions.unmount();

    render(<BranchesEmptyState variant={BranchesEmptyVariant.Unavailable} />);
    expect(screen.getByText("Couldn't load branches")).toBeInTheDocument();
    expect(
      screen.getByText("Something went wrong loading your branches.")
    ).toBeInTheDocument();
  });
});
