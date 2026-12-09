import { ARTIFACT_GROUP_NO_VALUE } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-grouping";
import {
  pagedListAppendsEndLoading,
  pagedListGroupLoadingSlots,
} from "@repo/app/shared/components/paged-list-group-loading";
import {
  pagedListUiCellId,
  pagedListUiCellIdFromKeys,
} from "@repo/app/shared/hooks/use-paged-list-cells";
import { render } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";

const LABEL = "Loading rows";
const TRACKS = { columnIds: ["lead", "status"] };
const LOADING_ROW = "[data-paged-list-loading-row]";

describe("ISS-13708 AC-3 pagedListAppendsEndLoading", () => {
  it("draws end-of-list rows only for a fetching source with rows that names no loading cells", () => {
    const flat = {
      isFetchingNextPage: true,
      loadingLabel: LABEL,
      rows: ["row-1"],
    };

    expect(pagedListAppendsEndLoading(flat)).toBe(true);
    expect(pagedListAppendsEndLoading(undefined)).toBe(false);
    expect(
      pagedListAppendsEndLoading({ ...flat, isFetchingNextPage: false })
    ).toBe(false);
    expect(pagedListAppendsEndLoading({ ...flat, rows: [] })).toBe(false);
    expect(
      pagedListAppendsEndLoading({ ...flat, loadingCellIds: new Set() })
    ).toBe(false);
    expect(
      pagedListAppendsEndLoading({
        ...flat,
        loadingCellIds: new Set([pagedListUiCellIdFromKeys("a")]),
      })
    ).toBe(false);
  });
});

describe("ISS-13708 AC-3 pagedListGroupLoadingSlots", () => {
  it("renders loading rows after only the band whose cell is loading, and leaves other bands' content as given", () => {
    const hostContent = <span>host row</span>;
    const slots = pagedListGroupLoadingSlots(
      source(pagedListUiCellId({ id: "", groupKey: "loading-band", count: 1 })),
      TRACKS,
      () => hostContent
    );

    expect(slots.renderAfterGroup({ key: "idle-band" })).toBe(hostContent);
    const loading = renderSlot(slots.renderAfterGroup({ key: "loading-band" }));
    expect(loading.getByText("host row")).toBeTruthy();
    expect(loading.container.querySelectorAll(LOADING_ROW)).toHaveLength(6);
    expect(loading.getByText(LABEL)).toBeTruthy();
  });

  it("names the no-value band by the key its cell carries", () => {
    const slots = pagedListGroupLoadingSlots(
      source(pagedListUiCellId({ id: "", groupKey: null, count: 1 })),
      TRACKS
    );

    expect(
      renderSlot(
        slots.renderAfterGroup({ key: ARTIFACT_GROUP_NO_VALUE })
      ).container.querySelectorAll(LOADING_ROW)
    ).toHaveLength(6);
    expect(slots.renderAfterGroup({ key: "other" })).toBeUndefined();
  });

  it("renders a sub-group's loading rows only under that sub-group, never under its band", () => {
    const slots = pagedListGroupLoadingSlots(
      source(
        pagedListUiCellId({
          id: "",
          groupKey: "band",
          secondaryGroupKey: "loading-sub",
          count: 1,
        })
      ),
      TRACKS
    );
    const band = { key: "band" };

    expect(
      renderSlot(
        slots.renderAfterSubgroup({ key: "loading-sub" }, band)
      ).container.querySelectorAll(LOADING_ROW)
    ).toHaveLength(6);
    expect(slots.renderAfterSubgroup({ key: "idle-sub" }, band)).toBeNull();
    expect(slots.renderAfterGroup(band)).toBeUndefined();
  });

  it("renders nothing for a list with no paged source", () => {
    const slots = pagedListGroupLoadingSlots(undefined, TRACKS);

    expect(slots.renderAfterGroup({ key: "band" })).toBeUndefined();
    expect(
      slots.renderAfterSubgroup({ key: "sub" }, { key: "band" })
    ).toBeNull();
  });
});

function source(...loadingCellIds: string[]) {
  return {
    isFetchingNextPage: true,
    loadingCellIds: new Set(loadingCellIds),
    loadingLabel: LABEL,
    rows: ["row-1"],
  };
}

function renderSlot(node: ReactNode) {
  return render(<div>{node}</div>);
}
