import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import {
  ProjectDetailArtifactsLoading,
  projectDetailLoadingTracks,
} from "../project-detail-artifacts-loading";
import {
  firstId,
  mountProjectArtifactList as mount,
  projectArtifactListMocks,
  resetProjectArtifactListMocks,
} from "./support/project-artifact-list-live-harness";

const mocks = projectArtifactListMocks();

beforeEach(resetProjectArtifactListMocks);

describe("Project Detail loading tracks (ISS-14605)", () => {
  it("match the loaded list's resolved row tracks", async () => {
    const restoreWidth = stubContainerWidthPx(1280);
    try {
      mocks.realView = true;
      mount("group=none");
      const rowTracks = () =>
        document.querySelector<HTMLElement>(`[data-grid-row-id="${firstId}"]`)
          ?.style.gridTemplateColumns ?? "";
      await waitFor(() => expect(rowTracks().length).toBeGreaterThan(2));
      const [beforeStatus, afterStatus] = projectDetailLoadingTracks(
        STATUS_SENTINEL_PX
      ).split(`${STATUS_SENTINEL_PX}px`);
      const loaded = rowTracks();
      expect(loaded.startsWith(beforeStatus)).toBe(true);
      expect(loaded.endsWith(afterStatus)).toBe(true);
      expect(
        loaded.slice(beforeStatus.length, loaded.length - afterStatus.length)
      ).toMatch(PX_TRACK);
    } finally {
      restoreWidth();
    }
  });
});

describe.each([
  [640, true],
  [1280, false],
])("Project Detail loading rows at %ipx (ISS-14605)", (width, compact) => {
  it(compact ? "draws the compact card rows" : "draws the grid rows", () => {
    const restoreWidth = stubContainerWidthPx(width);
    try {
      render(<ProjectDetailArtifactsLoading tabs={null} />);
      const loading = screen.getByTestId("project-page-loading");
      const tracked = loading.querySelector("[style*='grid-template-columns']");
      const rows = loading.querySelectorAll<HTMLElement>(
        "[data-paged-list-loading-row]"
      );
      if (compact) {
        expect(rows.length).toBeGreaterThan(0);
        for (const row of rows) {
          expect(row.style.gridTemplateColumns).toBe("minmax(0, 1fr)");
        }
      } else {
        expect(rows).toHaveLength(0);
        expect(tracked?.getAttribute("style")).toContain(
          projectDetailLoadingTracks()
        );
      }
    } finally {
      restoreWidth();
    }
  });
});

const STATUS_SENTINEL_PX = 9173;
const PX_TRACK = /^\d+px$/;
