import { projectKeys } from "@repo/app/projects/hooks/project-keys";
import { projectTreeKeys } from "@repo/app/projects/hooks/project-tree-keys";
import { projectArtifactBoardPageKeys } from "@repo/app/projects/hooks/use-project-artifact-board-page";
import { QueryClient } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { documentKeys } from "../document-keys";
import { artifactLinkKeys } from "../use-artifact-links";
import { invalidateArtifactCaches } from "../use-documents";

const PROJECT_LIST_KEY = projectKeys.list({ teamId: "team-1" });
const PROJECT_ONE_BOARD_KEY = [
  ...projectArtifactBoardPageKeys.project("p1"),
  "status",
] as const;
const PROJECT_TWO_BOARD_KEY = [
  ...projectArtifactBoardPageKeys.project("p2"),
  "status",
] as const;

function seededClient(): QueryClient {
  const queryClient = new QueryClient();
  queryClient.setQueryData(documentKeys.list({ projectId: "p1" }), []);
  queryClient.setQueryData(projectTreeKeys.detail("p1"), {
    nodes: [],
    externalParents: [],
  });
  queryClient.setQueryData(projectTreeKeys.detail("p2"), {
    nodes: [],
    externalParents: [],
  });
  queryClient.setQueryData(PROJECT_ONE_BOARD_KEY, {
    pages: [],
    pageParams: [],
  });
  queryClient.setQueryData(PROJECT_TWO_BOARD_KEY, {
    pages: [],
    pageParams: [],
  });
  queryClient.setQueryData(PROJECT_LIST_KEY, []);
  return queryClient;
}

function isInvalidated(
  queryClient: QueryClient,
  queryKey: readonly unknown[]
): boolean {
  return queryClient.getQueryState(queryKey)?.isInvalidated === true;
}

describe("invalidateArtifactCaches", () => {
  it("invalidates document lists and the given project's tree, leaving other trees alone", () => {
    const queryClient = seededClient();

    invalidateArtifactCaches(queryClient, { projectId: "p1" });

    expect(
      isInvalidated(queryClient, documentKeys.list({ projectId: "p1" }))
    ).toBe(true);
    expect(isInvalidated(queryClient, projectTreeKeys.detail("p1"))).toBe(true);
    expect(isInvalidated(queryClient, projectTreeKeys.detail("p2"))).toBe(
      false
    );
    expect(isInvalidated(queryClient, PROJECT_ONE_BOARD_KEY)).toBe(true);
    expect(isInvalidated(queryClient, PROJECT_TWO_BOARD_KEY)).toBe(false);
    expect(isInvalidated(queryClient, PROJECT_LIST_KEY)).toBe(true);
  });

  it("invalidates every project tree when no projectId is known (batch mutations)", () => {
    const queryClient = seededClient();

    invalidateArtifactCaches(queryClient, {});

    expect(isInvalidated(queryClient, projectTreeKeys.detail("p1"))).toBe(true);
    expect(isInvalidated(queryClient, projectTreeKeys.detail("p2"))).toBe(true);
    expect(isInvalidated(queryClient, PROJECT_ONE_BOARD_KEY)).toBe(true);
    expect(isInvalidated(queryClient, PROJECT_TWO_BOARD_KEY)).toBe(true);
    expect(
      isInvalidated(queryClient, documentKeys.list({ projectId: "p1" }))
    ).toBe(true);
  });

  it("invalidates resolved artifact-link views and every tree when artifactId is given", () => {
    const queryClient = seededClient();
    const linkKey = artifactLinkKeys.list({ artifactId: "a1", resolved: true });
    queryClient.setQueryData(linkKey, [{ sourceId: "a1", targetId: "b1" }]);
    const unrelatedLinkKey = artifactLinkKeys.list({
      artifactId: "other",
      resolved: true,
    });
    queryClient.setQueryData(unrelatedLinkKey, [
      { sourceId: "other", targetId: "b2" },
    ]);

    invalidateArtifactCaches(queryClient, { artifactId: "a1" });

    expect(isInvalidated(queryClient, linkKey)).toBe(true);
    expect(isInvalidated(queryClient, unrelatedLinkKey)).toBe(false);
    expect(isInvalidated(queryClient, projectTreeKeys.detail("p1"))).toBe(true);
    expect(isInvalidated(queryClient, projectTreeKeys.detail("p2"))).toBe(true);
    expect(isInvalidated(queryClient, PROJECT_LIST_KEY)).toBe(true);
  });

  it("prefix-invalidates variant tree queries cached under the project's detail key", () => {
    const queryClient = seededClient();
    const variantKey = [...projectTreeKeys.detail("p1"), "with-details"];
    queryClient.setQueryData(variantKey, {
      nodes: [],
      externalParents: [],
      documents: [],
    });

    invalidateArtifactCaches(queryClient, { projectId: "p1" });

    expect(isInvalidated(queryClient, variantKey)).toBe(true);
  });
});
