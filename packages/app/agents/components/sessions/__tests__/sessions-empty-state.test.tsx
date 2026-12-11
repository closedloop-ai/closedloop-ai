import type { ListEmptyStateSignals } from "@repo/api/src/list-empty-state";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import {
  SESSIONS_CLEAR_FILTERS_LABEL,
  SessionsEmptyState,
} from "../sessions-empty-state";

const RETRY_BUTTON_NAME = "Retry";

const HYDRATED_EMPTY: ListEmptyStateSignals = {
  isUnavailable: false,
  hasActiveFilters: false,
};

describe("SessionsEmptyState (FEA-4181)", () => {
  it("filtered-empty (active filter, zero visible) names the situation and offers Clear filters", () => {
    const onClearFilters = vi.fn();
    render(
      <SessionsEmptyState
        onClearFilters={onClearFilters}
        signals={{
          isUnavailable: false,
          hasActiveFilters: true,
        }}
      />
    );

    expect(screen.getByText("No matching sessions")).toBeInTheDocument();
    expect(
      screen.getByText(
        "No sessions match the current filters. Try clearing or widening a filter."
      )
    ).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(onClearFilters).toHaveBeenCalledTimes(1);
  });

  it("filtered by the window alone offers Show all time instead of Clear filters", () => {
    const onClearFilters = vi.fn();
    const onShowAllTime = vi.fn();
    render(
      <SessionsEmptyState
        onClearFilters={onClearFilters}
        onShowAllTime={onShowAllTime}
        signals={{ isUnavailable: false, hasActiveFilters: true }}
      />
    );

    expect(screen.getByText("No matching sessions")).toBeInTheDocument();
    expect(
      screen.getByText("No sessions were active in the selected date range.")
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: SESSIONS_CLEAR_FILTERS_LABEL })
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Show all time" }));
    expect(onShowAllTime).toHaveBeenCalledTimes(1);
    expect(onClearFilters).not.toHaveBeenCalled();
  });

  it("genuinely-empty (no rows, no filters) renders the onboarding zero-state, not a filters message", () => {
    render(<SessionsEmptyState signals={HYDRATED_EMPTY} />);

    expect(screen.getByText("No sessions yet")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Sessions appear here once your connected compute targets sync their agent history."
      )
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Clear filters" })
    ).not.toBeInTheDocument();
  });

  it("genuinely-empty with no connected agent renders the connect-a-compute-target onboarding CTA", () => {
    render(
      <SessionsEmptyState
        hasConnectedAgent={false}
        onboardingAction={
          <button type="button">Connect a compute target</button>
        }
        signals={HYDRATED_EMPTY}
      />
    );

    expect(screen.getByText("No sessions synced yet")).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Connect a compute target" })
    ).toBeInTheDocument();
  });

  it("unavailable+errored with only onRetry (no recovery Link) falls back to a lone Retry, never a false 'no sessions'", () => {
    const onRetry = vi.fn();
    render(
      <SessionsEmptyState
        onRetry={onRetry}
        signals={{ isUnavailable: true, hasActiveFilters: false }}
      />
    );

    expect(screen.getByText("Couldn't load sessions")).toBeInTheDocument();
    expect(screen.queryByText("No sessions yet")).not.toBeInTheDocument();
    expect(screen.queryByText("No matching sessions")).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: RETRY_BUTTON_NAME }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it("unavailable+syncing renders the quiet holding message with no error chrome and no Retry", () => {
    const onRetry = vi.fn();
    render(
      <SessionsEmptyState
        isSyncing
        onRetry={onRetry}
        signals={{ isUnavailable: true, hasActiveFilters: false }}
      />
    );

    expect(screen.getByText("Getting your sessions ready")).toBeInTheDocument();
    expect(
      screen.queryByText("Couldn't load sessions")
    ).not.toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: RETRY_BUTTON_NAME })
    ).not.toBeInTheDocument();
    expect(onRetry).not.toHaveBeenCalled();
  });

  it("unavailable+errored renders the recovery affordance as the single action, replacing Retry", () => {
    const onRetry = vi.fn();
    render(
      <SessionsEmptyState
        errorRecoveryAction={<a href="/sessions">Clear filters and reload</a>}
        onRetry={onRetry}
        signals={{ isUnavailable: true, hasActiveFilters: false }}
      />
    );

    expect(screen.getByText("Couldn't load sessions")).toBeInTheDocument();
    const recovery = screen.getByRole("link", {
      name: "Clear filters and reload",
    });
    expect(recovery).toBeInTheDocument();
    expect(recovery).toHaveAttribute("href", "/sessions");
    expect(
      screen.queryByRole("button", { name: RETRY_BUTTON_NAME })
    ).not.toBeInTheDocument();
  });

  it("renders the recovery affordance even without an onRetry", () => {
    render(
      <SessionsEmptyState
        errorRecoveryAction={<a href="/sessions">Clear filters and reload</a>}
        signals={{ isUnavailable: true, hasActiveFilters: false }}
      />
    );

    expect(
      screen.getByRole("link", { name: "Clear filters and reload" })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: RETRY_BUTTON_NAME })
    ).not.toBeInTheDocument();
  });

  it("does not render the recovery affordance in the syncing (non-errored) state", () => {
    render(
      <SessionsEmptyState
        errorRecoveryAction={<a href="/sessions">Clear filters and reload</a>}
        isSyncing
        signals={{ isUnavailable: true, hasActiveFilters: false }}
      />
    );

    expect(screen.getByText("Getting your sessions ready")).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Clear filters and reload" })
    ).not.toBeInTheDocument();
  });

  it("unavailable wins over active filters — an errored read is never reclassified as filtered", () => {
    render(
      <SessionsEmptyState
        signals={{
          isUnavailable: true,
          hasActiveFilters: true,
        }}
      />
    );

    expect(screen.getByText("Couldn't load sessions")).toBeInTheDocument();
    expect(screen.queryByText("No matching sessions")).not.toBeInTheDocument();
  });
});
