import { ApiError } from "@repo/app/shared/api/api-error";
import { render, screen } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AppCoreStoryProviders } from "../../storybook/decorators";
import {
  classifyDetailError,
  DetailBackLink,
  DetailEmptyState,
  DetailErrorKind,
  DetailLoadingSkeleton,
  LoadingLiveStatus,
} from "../detail-state-shell";

const RE_LOADING = /loading it/i;

function renderState(ui: React.ReactElement) {
  return render(<AppCoreStoryProviders>{ui}</AppCoreStoryProviders>);
}

describe("classifyDetailError (FEA-3987)", () => {
  it("classifies a 404 ApiError as NotPresent", () => {
    expect(classifyDetailError(new ApiError("gone", 404))).toBe(
      DetailErrorKind.NotPresent
    );
  });

  it("classifies a 5xx ApiError as a transient ProviderError", () => {
    expect(classifyDetailError(new ApiError("boom", 503))).toBe(
      DetailErrorKind.ProviderError
    );
  });

  it("classifies a non-404 client ApiError as ProviderError", () => {
    expect(classifyDetailError(new ApiError("nope", 403))).toBe(
      DetailErrorKind.ProviderError
    );
  });

  it("classifies a non-ApiError network throw as ProviderError", () => {
    expect(classifyDetailError(new Error("network down"))).toBe(
      DetailErrorKind.ProviderError
    );
  });

  it("defaults a missing error (settled but empty read) to NotPresent", () => {
    expect(classifyDetailError(undefined)).toBe(DetailErrorKind.NotPresent);
    expect(classifyDetailError(null)).toBe(DetailErrorKind.NotPresent);
  });
});

describe("shared detail state building blocks (FEA-3987)", () => {
  it("announces the loading skeleton to screen readers and hides the slab", () => {
    renderState(<DetailLoadingSkeleton label="Loading it…" />);

    expect(screen.getByRole("status")).toHaveAccessibleName(RE_LOADING);
    expect(document.querySelector("[data-slot='skeleton']")).toHaveAttribute(
      "aria-hidden"
    );
  });

  it("draws a section's own placeholder shape, announced outside its busy region (ISS-14605)", () => {
    renderState(
      <DetailLoadingSkeleton label="Loading it…">
        <span data-testid="row-a" />
        <span data-testid="row-b" />
      </DetailLoadingSkeleton>
    );

    const status = screen.getByRole("status");
    expect(screen.getAllByRole("status")).toHaveLength(1);
    expect(status).toHaveTextContent(RE_LOADING);
    expect(status.closest("[aria-busy]")).toBeNull();
    const shape = screen.getByTestId("row-a").parentElement;
    expect(shape).toHaveAttribute("aria-hidden", "true");
    expect(shape).toContainElement(screen.getByTestId("row-b"));
    expect(shape?.closest("[aria-busy='true']")).toHaveClass(
      "list-loading-shimmer"
    );
  });

  it("mounts its live region empty and fills the label in after mount (ISS-14605)", () => {
    const firstPaint = document.createElement("div");
    firstPaint.innerHTML = renderToStaticMarkup(
      <LoadingLiveStatus label="Loading it…" />
    );
    const mounted = firstPaint.querySelector("[role='status']");
    expect(mounted).toHaveAttribute("aria-live", "polite");
    expect(mounted?.textContent).toBe("");

    renderState(<LoadingLiveStatus label="Loading it…" />);
    expect(screen.getByRole("status")).toHaveTextContent(RE_LOADING);
  });

  it("keeps the single slab when a conditional shape renders nothing (ISS-14605)", () => {
    renderState(
      <DetailLoadingSkeleton label="Loading it…">{null}</DetailLoadingSkeleton>
    );

    expect(screen.getByRole("status")).toHaveAccessibleName(RE_LOADING);
    expect(document.querySelector("[data-slot='skeleton']")).toHaveAttribute(
      "aria-hidden"
    );
  });

  it("renders the back link with its label as the accessible name + href", () => {
    renderState(<DetailBackLink href="/x/agents" label="Back to Agents" />);

    expect(
      screen.getByRole("link", { name: "Back to Agents" })
    ).toHaveAttribute("href", "/x/agents");
  });

  it("renders the empty state title, description, and back link", () => {
    renderState(
      <DetailEmptyState
        backHref="/x/agents"
        backLabel="Back to Agents"
        description="It hasn't synced yet."
        title="Component not found"
      />
    );

    expect(screen.getByText("Component not found")).toBeInTheDocument();
    expect(screen.getByText("It hasn't synced yet.")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Back to Agents" })
    ).toHaveAttribute("href", "/x/agents");
  });
});
