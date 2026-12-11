import {
  currentProjectArtifactListView as currentView,
  mountProjectArtifactList as mount,
  OWNER_CHIP,
  OWNER_ID,
  ownedTree,
  projectArtifactListMocks,
  resetProjectArtifactListMocks,
} from "@repo/app/projects/components/__tests__/support/project-artifact-list-live-harness";
import type { MemoryNavigation } from "@repo/navigation/memory-adapter";
import { act, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeHashHost } from "../../../navigation/__tests__/hash-host-fixture";
import {
  createDesktopNavigation,
  type DesktopNavigation,
} from "../../../navigation/desktop-adapter";

const mocks = projectArtifactListMocks();
const UI_TEST_TIMEOUT_MS = 30_000;
let desktop: DesktopNavigation | undefined;

function desktopNavigation(initialPath: string): MemoryNavigation {
  desktop = createDesktopNavigation(createFakeHashHost(`#${initialPath}`));
  const navigation = desktop;
  return {
    adapter: navigation.adapter,
    getCurrentHref: navigation.getHref,
    getHistory: navigation.getHistory,
    getRefreshCount: () => 0,
    navigate: unusedNavigationWrite,
    replace: unusedNavigationWrite,
  };
}

function unusedNavigationWrite(): never {
  throw new Error("The desktop list writes through its navigation adapter");
}

beforeEach(() => {
  resetProjectArtifactListMocks();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      disconnect = vi.fn();
      observe = vi.fn();
      unobserve = vi.fn();
    }
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  desktop?.dispose();
  desktop = undefined;
});

describe("ISS-15210 Desktop Project Details Owner chip across artifact-type tabs", {
  timeout: UI_TEST_TIMEOUT_MS,
}, () => {
  it("keeps the owner's name on the chip and its remove control after switching from All Artifacts to a PRDs tab with no matching rows", () => {
    mocks.realView = true;
    const view = mount(
      `group=none&owners=${OWNER_ID}`,
      ownedTree,
      "all",
      desktopNavigation
    );
    expect(
      screen.getByRole("button", { name: `Remove ${OWNER_CHIP} filter` })
    ).toBeTruthy();

    act(() => view.rerender("documents"));

    expect(currentView().controller.filters.owners).toEqual([OWNER_ID]);
    expect(currentView().controller.matchingArtifacts).toHaveLength(0);
    expect(
      screen.getByRole("button", { name: `Remove ${OWNER_CHIP} filter` })
    ).toBeTruthy();
    expect(screen.queryByText(new RegExp(OWNER_ID))).toBeNull();
  });
});
