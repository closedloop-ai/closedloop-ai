import { DocumentType } from "@repo/api/src/types/document";
import { TABLE_FILTER_DEFAULT_LABELS } from "@repo/design-system/components/ui/filter-popover";
import { TABLE_DATE_RANGE_TOGGLE_DEFAULT_LABEL } from "@repo/design-system/components/ui/table-toolbar-toggles-v2";
import { screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY } from "../../../shared/lib/feature-flags";
import { DateRange } from "../../../shared/lib/format-utils";
import {
  mountProjectArtifactList,
  projectArtifactListMocks,
  resetProjectArtifactListMocks,
  tree,
} from "./support/project-artifact-list-live-harness";

const mocks = projectArtifactListMocks();
const formerProjectRangeKey = "shared:date-range:project-summary-costs";

beforeEach(() => {
  resetProjectArtifactListMocks();
  mocks.realView = true;
  localStorage.clear();
});

describe("ISS-13527 Project Detail cost range", () => {
  it.each([{ category: "all" as const }, { category: "issues" as const }])(
    "AC-1 AC-4 mounts $category without a day filter",
    ({ category }) => {
      const mounted = mountProjectArtifactList(
        "group=none",
        tree,
        category,
        undefined,
        [ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY]
      );

      expect(mocks.costs).toHaveBeenCalled();
      expect(
        screen.queryByRole("radiogroup", {
          name: TABLE_DATE_RANGE_TOGGLE_DEFAULT_LABEL,
        })
      ).not.toBeInTheDocument();

      mounted.unmount();
    }
  );

  it("AC-2 AC-3 ignores the saved Project range and reads all-time costs", () => {
    localStorage.setItem(
      formerProjectRangeKey,
      JSON.stringify(DateRange.Last30Days)
    );
    const mounted = mountProjectArtifactList(
      "group=none",
      tree,
      "all",
      undefined,
      [ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY]
    );

    expect(mocks.costs.mock.lastCall?.[0]).toEqual({});
    expect(mocks.costs.mock.lastCall?.[1]).toEqual(
      expect.objectContaining({ enabled: true })
    );
    expect(
      screen.queryByRole("radiogroup", {
        name: TABLE_DATE_RANGE_TOGGLE_DEFAULT_LABEL,
      })
    ).not.toBeInTheDocument();

    mounted.unmount();
  });

  it("ISS-13831 prices the Issues tab by its subtype, with no toolbar filter", async () => {
    const mounted = mountProjectArtifactList(
      "group=none",
      tree,
      "issues",
      undefined,
      [ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY]
    );

    await userEvent.click(
      await screen.findByRole("button", {
        name: `Remove ${TABLE_FILTER_DEFAULT_LABELS.hideCompletedItems} filter`,
      })
    );

    await waitFor(() =>
      expect(mocks.costs.mock.lastCall?.[2]).not.toHaveProperty(
        "allArtifactTypes"
      )
    );
    expect(mocks.costs.mock.lastCall?.[2]).toEqual(
      expect.objectContaining({ types: [DocumentType.Feature] })
    );
    expect(mocks.costs.mock.lastCall?.[2]).not.toHaveProperty(
      "allArtifactTypes"
    );

    mounted.unmount();
  });
});
