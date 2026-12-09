import { LIST_TOOLBAR_SEARCH_LABEL } from "@repo/app/shared/components/list-toolbar-copy";
import { cleanup, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ARTIFACT_DATE_FILTER_LABEL } from "../../../shared/components/generic-artifact-surface/preview/components/artifact-date-dimension";
import { DATE_RANGES } from "../../../shared/components/generic-artifact-surface/preview/components/artifact-list-model";
import { DEFAULT_DATE_RANGE } from "../../../shared/lib/format-utils";
import { render } from "../../../shared/test-fixtures/render-with-nav";
import { ProjectList } from "../project-list";

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ navigate: vi.fn() }),
}));

afterEach(cleanup);

const LAST_90_DAYS = DATE_RANGES[3];

describe("ProjectList toolbar", () => {
  it("PPS-LIST-2 renders the search box on a list read with no window", () => {
    render(<ProjectList rows={[]} />);
    expect(
      screen.getByRole("textbox", { name: LIST_TOOLBAR_SEARCH_LABEL })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("radiogroup", { name: ARTIFACT_DATE_FILTER_LABEL })
    ).not.toBeInTheDocument();
  });

  it("renders the Documents range toggle in place of the search box (ISS-14412)", async () => {
    const setRange = vi.fn();
    render(
      <ProjectList
        dateRange={{ range: DEFAULT_DATE_RANGE, setRange }}
        rows={[]}
      />
    );

    expect(
      screen.getByRole("radiogroup", { name: ARTIFACT_DATE_FILTER_LABEL })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("textbox", { name: LIST_TOOLBAR_SEARCH_LABEL })
    ).not.toBeInTheDocument();
    await userEvent.click(
      screen.getByRole("radio", { name: LAST_90_DAYS.label })
    );
    expect(setRange).toHaveBeenCalledWith(LAST_90_DAYS.value);
  });

  it("reads an empty chosen window as narrowed, and an empty default window as a team with no projects (FEA-4181)", () => {
    const createLabel = "Create from empty state";
    const listFor = (range: string) => (
      <ProjectList
        dateRange={{ range, setRange: vi.fn() }}
        emptyStateAction={<button type="button">{createLabel}</button>}
        rows={[]}
      />
    );
    const { rerender } = render(listFor(LAST_90_DAYS.value));
    expect(
      screen.queryByRole("button", { name: createLabel })
    ).not.toBeInTheDocument();

    for (const range of [DEFAULT_DATE_RANGE, DATE_RANGES[4].value]) {
      rerender(listFor(range));
      expect(screen.getByRole("button", { name: createLabel })).toBeVisible();
    }
  });
});
