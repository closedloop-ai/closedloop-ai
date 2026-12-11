import { ARTIFACT_STATUS_ROOT } from "@repo/api/src/types/artifact-status";
import { act, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { ArtifactListRememberedViewOptions } from "../../../shared/components/generic-artifact-surface/preview/components/artifact-list-remembered-view";
import type { ArtifactListFilters } from "../../../shared/components/generic-artifact-surface/preview/components/artifact-list-route-state";
import type { ArtifactListShellController } from "../../../shared/components/generic-artifact-surface/preview/components/artifact-list-shell-content";
import { rosterCoverage } from "../../../shared/remembered-view/facet-list-field";
import { RememberedUniverseStatus } from "../../../shared/remembered-view/remembered-view-field";
import {
  currentProjectArtifactListView as currentView,
  mountProjectArtifactList as mount,
  projectArtifactListMocks,
  projectId,
  resetProjectArtifactListMocks,
} from "./support/project-artifact-list-live-harness";

const mocks = projectArtifactListMocks();
const seen = vi.hoisted(() => ({
  boardController: undefined as ArtifactListShellController | undefined,
  boundUniverses: undefined as ArtifactListRememberedViewOptions["universes"],
}));

vi.mock(
  "../../../shared/components/generic-artifact-surface/preview/components/artifact-list-toolbar",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../shared/components/generic-artifact-surface/preview/components/artifact-list-toolbar")
      >();
    return {
      ...actual,
      ArtifactListToolbar: (
        props: Parameters<typeof actual.ArtifactListToolbar>[0]
      ) => {
        seen.boardController = props.controller;
        return null;
      },
    };
  }
);
vi.mock(
  "../../../shared/components/generic-artifact-surface/preview/components/artifact-list-remembered-view",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("../../../shared/components/generic-artifact-surface/preview/components/artifact-list-remembered-view")
      >();
    return {
      ...actual,
      useArtifactListRememberedView: (
        options: Parameters<typeof actual.useArtifactListRememberedView>[0]
      ) => {
        seen.boundUniverses = options.universes;
        return actual.useArtifactListRememberedView(options);
      },
    };
  }
);

beforeEach(() => {
  resetProjectArtifactListMocks();
  globalThis.localStorage.clear();
  seen.boardController = undefined;
  seen.boundUniverses = undefined;
});

describe("Project detail's remembered view", () => {
  it("PLN-2273 AC-004 fits its remembered owner and tag filters to the org rosters it reads", () => {
    mocks.rosterUniverses = {
      filters: {
        members: new Set([rosterCoverage<ArtifactListFilters>("owners")]),
        status: RememberedUniverseStatus.Complete,
      },
    };

    mount("group=none");

    expect(seen.boundUniverses).toBe(mocks.rosterUniverses);
  });

  it("shows a remembered Board flat when a link names only the filters", async () => {
    const navigation = mount("group=none");
    act(() => currentView().controller.setArtifactListLayout("board"));
    await waitFor(() => expect(seen.boardController?.layout).toBe("board"));

    act(() =>
      navigation.navigate(
        `/teams/team/projects/${projectId}?statuses=${ARTIFACT_STATUS_ROOT.InReview}`
      )
    );

    await waitFor(() =>
      expect(seen.boardController?.filters.statuses).toEqual([
        ARTIFACT_STATUS_ROOT.InReview,
      ])
    );
    expect(seen.boardController?.layout).toBe("board");
    expect(seen.boardController?.hierarchyView.enabled).toBe(false);
    expect(seen.boardController?.manualOrderingActive).toBe(false);
  });
});
