import { SEARCH_SURFACE_V2_TEST_ID } from "@repo/app/search/components/search-surface-v2";
import { PORTABLE_SEARCH_SURFACE_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { docsSearchMock, flagMock } = vi.hoisted(() => ({
  docsSearchMock: vi.fn(),
  flagMock: vi.fn(),
}));

vi.mock("@repo/app/shared/feature-flags/use-feature-flag-enabled", () => ({
  useFeatureFlagEnabled: flagMock,
}));

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ navigate: vi.fn() }),
}));

vi.mock("@repo/navigation/use-org-path", () => ({
  useOrgPath: () => (path: string) => path,
}));

vi.mock("@repo/navigation/link", () => ({
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock("../use-docs-command-search", () => ({
  useDocsCommandSearch: docsSearchMock,
}));

import { DESKTOP_DOCS_HELP_FEATURE_FLAG_KEY } from "../../../../shared/desktop-docs-help-flag";
import { DESKTOP_LABS_NAV_FEATURE_FLAG_KEY } from "../../../../shared/feature-flags-labs-detail";
import { CommandPalette } from "../command-palette";
import { installPaletteJsdomShims } from "./palette-jsdom-shims";

let restoreJsdomShims: (() => void) | undefined;

function gates({
  docsCorpus,
  portableSurface,
}: {
  docsCorpus: boolean;
  portableSurface: boolean;
}) {
  flagMock.mockImplementation((key: string) => {
    if (key === PORTABLE_SEARCH_SURFACE_FEATURE_FLAG_KEY) {
      return portableSurface;
    }
    if (
      key === DESKTOP_DOCS_HELP_FEATURE_FLAG_KEY ||
      key === DESKTOP_LABS_NAV_FEATURE_FLAG_KEY
    ) {
      return docsCorpus;
    }
    return false;
  });
}

function openPaletteWithQuery(): HTMLElement | null {
  render(<CommandPalette />);
  fireEvent.keyDown(window, { key: "k", metaKey: true });
  const input = screen.queryByPlaceholderText("Search documentation…");
  if (input !== null) {
    fireEvent.change(input, { target: { value: "alpha" } });
  }
  return input;
}

beforeEach(() => {
  flagMock.mockReset();
  docsSearchMock.mockReset();
  docsSearchMock.mockReturnValue({
    hits: [],
    isSearching: false,
    hasFailed: false,
    retry: vi.fn(),
  });
  restoreJsdomShims = installPaletteJsdomShims();
  Object.defineProperty(Element.prototype, "scrollIntoView", {
    configurable: true,
    value: () => undefined,
    writable: true,
  });
});

afterEach(() => {
  restoreJsdomShims?.();
});

function legacyEmptySlot(): Element | null {
  return document.querySelector('[data-slot="command-empty"]');
}

describe("desktop command palette surface gate (AC4)", () => {
  it("mounts the shared surface when the key is on", () => {
    gates({ docsCorpus: true, portableSurface: true });

    expect(openPaletteWithQuery()).not.toBeNull();

    expect(screen.queryByTestId(SEARCH_SURFACE_V2_TEST_ID)).not.toBeNull();
    expect(legacyEmptySlot()).toBeNull();
  });

  it("keeps the palette on its own Docs group when the key is off", () => {
    gates({ docsCorpus: true, portableSurface: false });

    expect(openPaletteWithQuery()).not.toBeNull();

    expect(legacyEmptySlot()).not.toBeNull();
    expect(screen.queryByTestId(SEARCH_SURFACE_V2_TEST_ID)).toBeNull();
  });

  it("does not open a palette at all while the docs corpus is withdrawn", () => {
    gates({ docsCorpus: false, portableSurface: true });

    const input = openPaletteWithQuery();

    expect(input).toBeNull();
    expect(screen.queryByTestId(SEARCH_SURFACE_V2_TEST_ID)).toBeNull();
    expect(legacyEmptySlot()).toBeNull();
  });
});
