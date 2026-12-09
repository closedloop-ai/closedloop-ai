import {
  DESKTOP_HOST,
  runBothHostContract,
} from "@repo/app/shared/testing/both-host-render-contract";
import { NavigationProvider } from "@repo/navigation/provider";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";

const { docsSearchMock, surfaceResultsMock } = vi.hoisted(() => ({
  docsSearchMock: vi.fn(),
  surfaceResultsMock: vi.fn(),
}));

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: (key: string) => typeof key === "string" && key !== "",
}));

vi.mock("../use-docs-command-search", () => ({
  useDocsCommandSearch: docsSearchMock,
}));

vi.mock("../docs-search-surface-results", () => ({
  docsHitsToSurfaceResults: surfaceResultsMock,
}));

import {
  CONTRACT_READY_READ,
  SEARCH_SURFACE_BOTH_HOST_CONTRACT,
  type SearchSurfaceBothHostFixture,
} from "@repo/app/search/components/__tests__/search-surface-both-host-contract";
import { createDesktopNavigation } from "../../../navigation/desktop-adapter";
import { CommandPalette } from "../command-palette";
import { installPaletteJsdomShims } from "./palette-jsdom-shims";

let restoreJsdomShims: (() => void) | undefined;
let navigation: ReturnType<typeof createDesktopNavigation> | undefined;

beforeEach(() => {
  docsSearchMock.mockReset();
  surfaceResultsMock.mockReset();
  restoreJsdomShims = installPaletteJsdomShims();
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    configurable: true,
    value: () => undefined,
    writable: true,
  });
});

afterEach(() => {
  navigation?.dispose();
  navigation = undefined;
  restoreJsdomShims?.();
});

runBothHostContract<SearchSurfaceBothHostFixture>({
  contract: SEARCH_SURFACE_BOTH_HOST_CONTRACT,
  host: DESKTOP_HOST,
  mount: (fixture) => {
    docsSearchMock.mockReturnValue({
      hits: fixture.results.map(() => ({})),
      isSearching: CONTRACT_READY_READ.isLoading,
      hasFailed: CONTRACT_READY_READ.isUnavailable,
      retry: vi.fn(),
    });
    surfaceResultsMock.mockReturnValue([...fixture.results]);

    navigation = createDesktopNavigation();
    render(
      <NavigationProvider adapter={navigation.adapter}>
        <CommandPalette />
      </NavigationProvider>
    );
    fireEvent.keyDown(window, { key: "k", metaKey: true });
    fireEvent.change(screen.getByPlaceholderText("Search documentation…"), {
      target: { value: "alpha" },
    });
  },
});
