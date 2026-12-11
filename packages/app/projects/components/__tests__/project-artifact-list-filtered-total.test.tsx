import { HierarchyAvailability } from "@repo/api/src/types/project-tree";
import {
  createMemoryNavigation,
  type MemoryNavigation,
} from "@repo/navigation/memory-adapter";
import type {
  NavigationActions,
  ReadonlySearchParams,
} from "@repo/navigation/navigation-adapter";
import { act, waitFor } from "@testing-library/react";
import { useMemo, useSyncExternalStore } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  artifact,
  currentProjectArtifactListView as currentView,
  firstId,
  mountProjectArtifactList as mount,
  projectId,
  resetProjectArtifactListMocks,
  secondId,
  tree,
} from "./support/project-artifact-list-live-harness";

const projectPath = `/teams/team/projects/${projectId}`;
const sharedQuery = "group=none&mine=true&hideCompleted=true";
let hrefBefore = "";

beforeEach(() => {
  resetProjectArtifactListMocks();
  hrefBefore = globalThis.location.href;
});

afterEach(() => {
  globalThis.history.replaceState(null, "", hrefBefore);
});

describe("ISS-13985 Project Detail shared link restoration", () => {
  it("restores a shared link's filters while the router's first snapshot is still empty", async () => {
    globalThis.history.replaceState(null, "", `${projectPath}?${sharedQuery}`);
    let reconciling: ReturnType<typeof createReconcilingNavigation> | undefined;
    mount(sharedQuery, tree, "all", (initialPath) => {
      reconciling = createReconcilingNavigation(initialPath);
      return reconciling;
    });
    if (!reconciling) {
      throw new Error("The reconciling navigation was not created");
    }
    const navigation = reconciling;

    await waitFor(() =>
      expect(currentView().controller.filters.mineOnly).toBe(true)
    );
    act(() => navigation.hydrate());

    const landed = new URLSearchParams(
      navigation.getCurrentHref().split("?")[1]
    );
    expect(landed.get("mine")).toBe("true");
    expect(landed.get("hideCompleted")).toBe("true");
    expect(currentView().controller.filters).toMatchObject({
      hideCompleted: true,
      mineOnly: true,
    });
  });
});

describe("ISS-13985 Project Detail hierarchy footer total", () => {
  it("marks the match total a floor while a loaded parent still omits children", () => {
    const partialTree = {
      ...tree,
      nodes: [
        {
          root: artifact(firstId, "First"),
          children: [],
          hierarchy: {
            availability: HierarchyAvailability.Partial,
            childCount: 3,
          },
        },
        { root: artifact(secondId, "Second"), children: [] },
      ],
    };
    const completeTree = {
      ...partialTree,
      nodes: partialTree.nodes.map((node) => ({
        ...node,
        hierarchy: {
          availability: HierarchyAvailability.Complete,
          childCount: 0,
        },
      })),
    };

    const partial = mount("group=none", partialTree);
    expect(currentView().host?.isHierarchyTotalPartial).toBe(true);
    partial.unmount();

    mount("group=none", completeTree);
    expect(currentView().host?.isHierarchyTotalPartial).toBe(false);
  });
});

function createReconcilingNavigation(
  initialPath: string
): MemoryNavigation & { hydrate: () => void } {
  const memory = createMemoryNavigation({ initialPath, orgSlug: "org" });
  let hydrated = false;
  const queued: string[] = [];
  const listeners = new Set<() => void>();
  const subscribe = (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  };
  const readHydrated = () => hydrated;
  const actions: NavigationActions = {
    navigate: memory.navigate,
    back: noop,
    forward: noop,
    refresh: noop,
    replace: (href: string) => {
      if (hydrated) {
        memory.replace(href);
      } else {
        queued.push(href);
      }
    },
  };
  return {
    ...memory,
    adapter: {
      ...memory.adapter,
      useNavigationActions: () => actions,
      useSearchParamsSnapshot: (): ReadonlySearchParams => {
        const snapshot = memory.adapter.useSearchParamsSnapshot();
        const isHydrated = useSyncExternalStore(
          subscribe,
          readHydrated,
          readHydrated
        );
        return useMemo(
          () => (isHydrated ? snapshot : new URLSearchParams()),
          [isHydrated, snapshot]
        );
      },
    },
    hydrate: () => {
      hydrated = true;
      const newest = queued.splice(0).at(-1);
      if (newest !== undefined) {
        memory.replace(newest);
      }
      for (const listener of listeners) {
        listener();
      }
    },
  };
}

function noop() {
  return undefined;
}
