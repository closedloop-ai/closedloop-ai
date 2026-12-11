import {
  ProjectArtifactPlacementKind,
  ProjectArtifactPlacementPosition,
  ProjectArtifactPlacementSource,
} from "@repo/api/src/types/project-artifact-placement";
import type {
  FixtureRequestContext,
  FixtureRoute,
} from "@repo/app/shared/storybook/fixture-fetch";
import { describe, expect, it } from "vitest";
import {
  projectDetailFixture,
  projectsRoutes,
} from "../stories/surfaces-v2/fixtures/projects-fixtures";

const DESTINATION = "11111111-1111-4111-8111-111111111111";
const SOURCE = "22222222-2222-4222-8222-222222222222";
const TARGET = "33333333-3333-4333-8333-333333333333";
const UNDONE = "44444444-4444-4444-8444-444444444444";

function placementRoute(): FixtureRoute {
  const route = projectsRoutes().find(
    (candidate) =>
      candidate.method === "POST" &&
      candidate.path ===
        `/projects/${projectDetailFixture.id}/artifacts/placement`
  );
  if (!route) {
    throw new Error("projectsRoutes lost its placement POST route");
  }
  return route;
}

function post(body: unknown): unknown {
  const context: FixtureRequestContext = {
    body,
    method: "POST",
    pathname: `/projects/${projectDetailFixture.id}/artifacts/placement`,
    search: "",
    searchParams: new URLSearchParams(),
  };
  return placementRoute().respond(context);
}

function place(position: ProjectArtifactPlacementPosition, target?: string) {
  return {
    destinationProjectId: DESTINATION,
    expectedProjectVersions: {},
    idempotencyKey: "key-1",
    kind: ProjectArtifactPlacementKind.Place,
    position,
    source: ProjectArtifactPlacementSource.Pointer,
    sourceArtifactIds: [SOURCE],
    ...(target ? { targetArtifactId: target } : {}),
  };
}

describe("projectsRoutes placement POST", () => {
  it("echoes the target artifact for a relative placement", () => {
    const result = post(place(ProjectArtifactPlacementPosition.Before, TARGET));
    expect(result).toMatchObject({
      affectedArtifactIds: [SOURCE],
      affectedProjectIds: [DESTINATION],
      placement: {
        destinationProjectId: DESTINATION,
        position: ProjectArtifactPlacementPosition.Before,
        sourceArtifactIds: [SOURCE],
        targetArtifactId: TARGET,
      },
      projectVersions: { [DESTINATION]: "story-version-next" },
    });
  });

  it("omits targetArtifactId for a root placement", () => {
    const result = post(place(ProjectArtifactPlacementPosition.Root)) as {
      placement: Record<string, unknown>;
    };
    expect(result.placement).not.toHaveProperty("targetArtifactId");
    expect(result.placement.position).toBe(
      ProjectArtifactPlacementPosition.Root
    );
  });

  it("refuses an undo request", () => {
    expect(() =>
      post({
        expectedProjectVersions: {},
        idempotencyKey: "key-2",
        kind: ProjectArtifactPlacementKind.Undo,
        source: ProjectArtifactPlacementSource.Undo,
        undoOfTransactionId: UNDONE,
      })
    ).toThrow("Project detail fixture accepts placement only");
  });
});
