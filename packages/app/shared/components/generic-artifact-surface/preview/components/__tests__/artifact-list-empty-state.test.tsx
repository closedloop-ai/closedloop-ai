import {
  ArtifactListEmptyStateKind,
  noResultsDescription,
  noResultsTitle,
  staleNoResultsDescription,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-empty-copy";
import {
  ArtifactListEmptyState,
  withArtifactListEmptyState,
} from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-empty-state";
import { fireEvent, render, screen } from "@testing-library/react";
import { CopyCheckIcon } from "lucide-react";
import { describe, expect, it, vi } from "vitest";

const NOUNS = ["documents", "issues"] as const;

describe("ArtifactListEmptyState filtered copy (ISS-13121)", () => {
  for (const noun of NOUNS) {
    it(`renders the no-results copy for ${noun}`, () => {
      render(
        <ArtifactListEmptyState
          noun={noun}
          onRetry={() => undefined}
          state={ArtifactListEmptyStateKind.NoResults}
        />
      );
      expect(screen.getByText(noResultsTitle(noun))).toBeTruthy();
      expect(screen.getByText(noResultsDescription(noun))).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
    });

    it(`renders the stale no-results copy for ${noun} with a retry`, () => {
      render(
        <ArtifactListEmptyState
          noun={noun}
          onRetry={() => undefined}
          state={ArtifactListEmptyStateKind.StaleNoResults}
        />
      );
      expect(screen.getByText(noResultsTitle(noun))).toBeTruthy();
      expect(screen.getByText(staleNoResultsDescription(noun))).toBeTruthy();
      expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
    });
  }
});

const FIRST_USE_DOCUMENTS_DESCRIPTION =
  "Create one with New Document above. Documents your agent sessions produce show up here too.";

describe("AC-2: ArtifactListEmptyState per list noun (ISS-14150)", () => {
  it("AC-2: Documents first-use keeps its title and description, no action", () => {
    render(
      <ArtifactListEmptyState
        noun="documents"
        onRetry={() => undefined}
        state={ArtifactListEmptyStateKind.FirstUseEmpty}
      />
    );
    expect(screen.getByText("No documents yet")).toBeTruthy();
    expect(screen.getByText(FIRST_USE_DOCUMENTS_DESCRIPTION)).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("AC-2: Issues first-use keeps its title with no description or action", () => {
    render(
      <ArtifactListEmptyState
        noun="issues"
        onRetry={() => undefined}
        state={ArtifactListEmptyStateKind.FirstUseEmpty}
      />
    );
    expect(screen.getByText("No issues yet")).toBeTruthy();
    expect(screen.queryByText(FIRST_USE_DOCUMENTS_DESCRIPTION)).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("AC-2: Project Details first-use reads artifacts with no Documents description", () => {
    render(
      <ArtifactListEmptyState
        noun="artifacts"
        onRetry={() => undefined}
        state={ArtifactListEmptyStateKind.FirstUseEmpty}
      />
    );
    expect(screen.getByText("No artifacts yet")).toBeTruthy();
    expect(screen.queryByText(FIRST_USE_DOCUMENTS_DESCRIPTION)).toBeNull();
  });

  it("AC-2: Project Details no-results reads artifacts", () => {
    render(
      <ArtifactListEmptyState
        noun="artifacts"
        onRetry={() => undefined}
        state={ArtifactListEmptyStateKind.NoResults}
      />
    );
    expect(screen.getByText(noResultsTitle("artifacts"))).toBeTruthy();
    expect(screen.getByText(noResultsDescription("artifacts"))).toBeTruthy();
  });

  for (const noun of ["documents", "issues", "artifacts"] as const) {
    it(`AC-2: the load failure for ${noun} offers Try again, which retries`, () => {
      const retry = vi.fn();
      render(
        <ArtifactListEmptyState
          noun={noun}
          onRetry={retry}
          state={ArtifactListEmptyStateKind.BlockingError}
        />
      );
      expect(screen.getByText(`Couldn't load ${noun}`)).toBeTruthy();
      expect(
        screen.getByText(
          `We couldn't load your ${noun}. Check your connection and try again.`
        )
      ).toBeTruthy();
      fireEvent.click(screen.getByRole("button", { name: "Try again" }));
      expect(retry).toHaveBeenCalledTimes(1);
    });
  }
});

// ISS-14495: each list's first-use icon is the one its sidebar entry shows;
// only first-use changes, failure and filtered states keep their own icons.
describe("ISS-14495: the first-use icon is the list's sidebar icon", () => {
  const cases = [
    ["documents", "lucide-file-text"],
    ["issues", "lucide-square-check"],
    ["artifacts", "lucide-layers-2"],
  ] as const;
  for (const [noun, iconClass] of cases) {
    it(`AC-1: ${noun} first-use shows ${iconClass}`, () => {
      const { container } = render(
        <ArtifactListEmptyState
          noun={noun}
          onRetry={() => undefined}
          state={ArtifactListEmptyStateKind.FirstUseEmpty}
        />
      );
      expect(container.querySelector(`svg.${iconClass}`)).not.toBeNull();
    });

    it(`AC-1: ${noun} failure and filtered states keep their icons`, () => {
      const iconOf = (state: ArtifactListEmptyStateKind) => {
        const { container, unmount } = render(
          <ArtifactListEmptyState
            noun={noun}
            onRetry={() => undefined}
            state={state}
          />
        );
        const svg = container.querySelector("svg");
        unmount();
        return svg?.getAttribute("class") ?? "";
      };
      expect(iconOf(ArtifactListEmptyStateKind.BlockingError)).toContain(
        "lucide-triangle-alert"
      );
      expect(iconOf(ArtifactListEmptyStateKind.NoResults)).toContain(
        "lucide-funnel-x"
      );
      expect(iconOf(ArtifactListEmptyStateKind.StaleNoResults)).toContain(
        "lucide-funnel-x"
      );
    });
  }
});

describe("ISS-14495: a list whose sidebar icon is not its noun's passes its own", () => {
  it("AC-1: an icon override replaces the noun's first-use icon (My Artifacts)", () => {
    const { container } = render(
      <ArtifactListEmptyState
        icon={CopyCheckIcon}
        noun="artifacts"
        onRetry={() => undefined}
        state={ArtifactListEmptyStateKind.FirstUseEmpty}
      />
    );
    expect(container.querySelector("svg.lucide-copy-check")).not.toBeNull();
    expect(container.querySelector("svg.lucide-layers-2")).toBeNull();
    expect(screen.getByText("No artifacts yet")).toBeTruthy();
  });

  it("AC-1: the override leaves the failure and filtered icons alone", () => {
    for (const [state, iconClass] of [
      [ArtifactListEmptyStateKind.BlockingError, "lucide-triangle-alert"],
      [ArtifactListEmptyStateKind.NoResults, "lucide-funnel-x"],
      [ArtifactListEmptyStateKind.StaleNoResults, "lucide-funnel-x"],
    ] as const) {
      const { container, unmount } = render(
        <ArtifactListEmptyState
          icon={CopyCheckIcon}
          noun="artifacts"
          onRetry={() => undefined}
          state={state}
        />
      );
      expect(container.querySelector(`svg.${iconClass}`)).not.toBeNull();
      expect(container.querySelector("svg.lucide-copy-check")).toBeNull();
      unmount();
    }
  });

  it("AC-1: the shell's port carries the override to the rendered state", () => {
    const host = withArtifactListEmptyState({
      emptyState: {
        icon: CopyCheckIcon,
        noun: "artifacts",
        onRetry: vi.fn(),
        state: ArtifactListEmptyStateKind.FirstUseEmpty,
      },
    });
    const { container } = render(<div>{host.resultsState}</div>);
    expect(container.querySelector("svg.lucide-copy-check")).not.toBeNull();
  });
});

describe("AC-2: artifacts copy pinned to the approved strings (ISS-13121, ISS-14150)", () => {
  it("AC-2: the artifacts no-results title and description", () => {
    expect(noResultsTitle("artifacts")).toBe("No matching artifacts");
    expect(noResultsDescription("artifacts")).toBe(
      "No artifacts match the current filters. Try clearing or widening a filter."
    );
  });
});

describe("AC-2 B-16: the shell's zero-row port (ISS-14150)", () => {
  it("B-16: a host's own results state (filter evidence) is kept when it passes no empty state", () => {
    const resultsState = <div>evidence pending</div>;
    const host = withArtifactListEmptyState({ resultsState });
    expect(host.resultsState).toBe(resultsState);
    expect("pagination" in host).toBe(false);
  });

  it("B-16: an empty state replaces the rows and hides the pager", () => {
    const host = withArtifactListEmptyState({
      emptyState: {
        noun: "artifacts",
        onRetry: vi.fn(),
        state: ArtifactListEmptyStateKind.NoResults,
      },
      pagination: <div>pager</div>,
    });
    expect(host.pagination).toBeNull();
    render(<div>{host.resultsState}</div>);
    expect(screen.getByText("No matching artifacts")).toBeTruthy();
  });
});
