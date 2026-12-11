import { HierarchyAvailability } from "@repo/api/src/types/project-tree";
import { fireEvent, screen, within } from "@testing-library/react";
import { beforeEach, expect, it, vi } from "vitest";
import { PROJECT_ARTIFACT_LIST_RETRY_LABEL } from "../../lib/project-artifact-list-copy";
import type { ProjectTreeChildLoad } from "../project-tree-expansion-pages";
import { ProjectTreeChildLoadState } from "../project-tree-expansion-pages";
import {
  firstId,
  mountProjectArtifactList,
  projectArtifactListMocks,
  resetProjectArtifactListMocks,
  secondId,
  tree,
} from "./support/project-artifact-list-live-harness";

const readState = vi.hoisted(() => ({
  current: new Map<string, ProjectTreeChildLoad>(),
}));

vi.mock("../project-tree-expansion-pages", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../project-tree-expansion-pages")>();
  return {
    ...actual,
    useProjectHierarchyLoading: (
      ...args: Parameters<typeof actual.useProjectHierarchyLoading>
    ) => ({
      ...actual.useProjectHierarchyLoading(...args),
      childLoadByParentId: readState.current,
    }),
  };
});

const mocks = projectArtifactListMocks();

beforeEach(() => {
  resetProjectArtifactListMocks();
  readState.current = new Map();
  mocks.realView = true;
});

it("keeps loading, error/retry, restricted and complete parent reads on the mounted All Artifacts tree", () => {
  const retry = vi.fn();
  readState.current = new Map([
    [firstId, { state: ProjectTreeChildLoadState.Loading, retry }],
  ]);
  const source = {
    ...tree,
    nodes: [
      {
        ...tree.nodes[0]!,
        hierarchy: {
          availability: HierarchyAvailability.PermissionHidden,
          childCount: 0,
        },
      },
      {
        ...tree.nodes[1]!,
        hierarchy: {
          availability: HierarchyAvailability.Complete,
          childCount: 0,
        },
      },
    ],
  };
  const mounted = mountProjectArtifactList("group=none", source);
  const parent = () =>
    screen
      .getByRole("treegrid")
      .querySelector<HTMLElement>(`[data-grid-row-id="${firstId}"]`);
  const unaffected = () =>
    screen
      .getByRole("treegrid")
      .querySelector<HTMLElement>(`[data-grid-row-id="${secondId}"]`);
  expect(
    parent()?.querySelector('[data-cell-value-state="loading"]')
  ).not.toBeNull();
  expect(unaffected()?.querySelector("[data-cell-value-state]")).toBeNull();

  readState.current = new Map([
    [firstId, { state: ProjectTreeChildLoadState.Error, retry }],
  ]);
  mounted.rerender();
  expect(
    parent()?.querySelector('[data-cell-value-state="error"]')
  ).not.toBeNull();
  if (!parent()) {
    throw new Error("Expected the affected parent row");
  }
  fireEvent.click(
    within(parent()!).getByRole("button", {
      name: PROJECT_ARTIFACT_LIST_RETRY_LABEL,
    })
  );
  expect(retry).toHaveBeenCalledOnce();
  expect(unaffected()?.querySelector("[data-cell-value-state]")).toBeNull();

  readState.current = new Map();
  mounted.rerender();
  expect(
    parent()?.querySelector('[data-cell-value-state="forbidden"]')
  ).not.toBeNull();
  expect(unaffected()?.querySelector("[data-cell-value-state]")).toBeNull();
});
