import { PagedListLoading } from "@repo/app/shared/components/paged-list-loading";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { stubResponsiveNarrowViewport } from "@repo/app/test/mocks/responsive-narrow-viewport";
import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { PageUrlNavigation } from "../../../../../test-fixtures/page-url-navigation";
import { useGenericArtifactListController } from "../artifact-list-shell-controller";
import { GenericArtifactListView } from "../artifact-shells";

// ISS-14493 IL-2: a list's first load renders its skeleton outside the grid,
// so the skeleton takes the grid's own tracks and one-column state rather than
// equal-width table columns that jump when the rows arrive.

function FirstLoadHost({
  visibleColumnIds,
}: Readonly<{ visibleColumnIds: string[] }>) {
  const controller = useGenericArtifactListController({
    artifacts: [],
    controlledArtifacts: true,
    defaultVisibleColumnIds: visibleColumnIds,
    onOpenArtifact: vi.fn(),
  });
  return (
    <GenericArtifactListView
      controller={controller}
      host={{
        bulkActions: null,
        pagination: null,
        resultsState: <PagedListLoading label="Loading issues" />,
      }}
    />
  );
}

function firstSkeletonRow(): HTMLElement {
  const row = document.querySelector<HTMLElement>(
    "[data-paged-list-loading-row]"
  );
  if (!row) {
    throw new Error("Missing a first-load skeleton row");
  }
  return row;
}

const restores: Array<() => void> = [];

afterEach(() => {
  for (const restore of restores.splice(0)) {
    restore();
  }
});

function viewport(narrow: boolean, widthPx: number) {
  restores.push(
    stubResponsiveNarrowViewport(narrow).restore,
    stubContainerWidthPx(widthPx)
  );
}

describe("ISS-14493 IL-2 first-load skeleton shape", () => {
  it("draws one bar per grid column on the grid's tracks at desktop width", () => {
    viewport(false, 1440);
    render(<FirstLoadHost visibleColumnIds={["owner", "status"]} />, {
      wrapper: PageUrlNavigation,
    });
    const row = firstSkeletonRow();
    expect(row.style.gridTemplateColumns).not.toMatch(REPEATED_TRACKS);
    expect(row.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(3);
    const lead = row.querySelector<HTMLElement>(":scope > :first-child");
    expect(lead?.style.gridColumnStart).toBe("2");
  });

  it("draws the one-column list at phone width when no data column is shown", () => {
    viewport(true, 390);
    render(<FirstLoadHost visibleColumnIds={[]} />, {
      wrapper: PageUrlNavigation,
    });
    const row = firstSkeletonRow();
    expect(row.style.gridTemplateColumns).toBe("minmax(0, 1fr)");
    expect(row.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(1);
  });

  it("keeps the column bars at phone width while a data column is shown (ISS-14200)", () => {
    viewport(true, 390);
    render(<FirstLoadHost visibleColumnIds={["owner"]} />, {
      wrapper: PageUrlNavigation,
    });
    const row = firstSkeletonRow();
    expect(row.style.gridTemplateColumns).not.toBe("minmax(0, 1fr)");
    expect(row.querySelectorAll('[data-slot="skeleton"]')).toHaveLength(2);
  });
});

const REPEATED_TRACKS = /^repeat\(/;
