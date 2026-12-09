import { ArtifactCostCardKey } from "@repo/app/artifacts/components/artifact-cost-cards";
import { ARTIFACT_COST_PER_ARTIFACT_KEY } from "@repo/app/artifacts/components/artifact-list-model";
import { beforeEach, describe, expect, it } from "vitest";
import {
  currentProjectArtifactListView as currentView,
  mountProjectArtifactList as mount,
  resetProjectArtifactListMocks,
} from "./support/project-artifact-list-live-harness";

beforeEach(resetProjectArtifactListMocks);

// The key a Project metrics list held before ISS-14621, so a literal.
const RETIRED_TOTAL_KEY = "estimated-total-cost";

describe("ISS-14621: Project metrics linked before the per-artifact card", () => {
  it("widens the retired total key to the total and the per-artifact card", () => {
    mount(`group=none&metrics=artifact-count,${RETIRED_TOTAL_KEY}`);

    expect([...currentView().controller.visibleMetricKeys]).toEqual([
      "artifact-count",
      ArtifactCostCardKey.Total,
      ARTIFACT_COST_PER_ARTIFACT_KEY,
    ]);
  });
});
