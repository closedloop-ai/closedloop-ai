import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { GRID_TABLE_V2_FAVORITE_TRACK } from "@repo/design-system/lib/grid-table-v2-constants";
import { waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  currentProjectArtifactListView as currentView,
  firstId,
  mountProjectArtifactList as mount,
  projectArtifactListMocks,
  resetProjectArtifactListMocks,
} from "./support/project-artifact-list-live-harness";

const mocks = projectArtifactListMocks();

beforeEach(resetProjectArtifactListMocks);

function rowTracks(): string {
  const row = document.querySelector<HTMLElement>(
    `[data-grid-row-id="${firstId}"]`
  );
  return row?.style.gridTemplateColumns ?? "";
}

describe.each([
  ["tree", "group=none"],
  ["grouped", "group=owner"],
])("Project Detail Name track with %s (ISS-13043 C)", (_name, query) => {
  for (const width of [1280, 768]) {
    it(`keeps one rail track and the declared Name track at ${width}px`, async () => {
      const restoreWidth = stubContainerWidthPx(width);
      try {
        mocks.realView = true;
        mount(query);
        await waitFor(() => expect(rowTracks().length).toBeGreaterThan(2));

        const tracks = rowTracks();
        const declared = `${currentView().controller.artifactColumnWidth}px`;
        const prefix = `${GRID_TABLE_V2_FAVORITE_TRACK} `;
        expect(tracks).not.toContain(
          `${GRID_TABLE_V2_FAVORITE_TRACK} ${GRID_TABLE_V2_FAVORITE_TRACK}`
        );
        expect(
          tracks.startsWith(`${prefix}${declared} `) ||
            tracks.startsWith(`${prefix}calc(${declared} + `)
        ).toBe(true);
      } finally {
        restoreWidth();
      }
    });
  }
});
