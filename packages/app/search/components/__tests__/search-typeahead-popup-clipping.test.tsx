import type { SearchHit } from "@repo/api/src/types/search";
import { SearchEntityType } from "@repo/api/src/types/search-entity-kind";
import { SidebarContent } from "@repo/design-system/components/ui/sidebar";
import { SidebarCollapsibleSection } from "@repo/design-system/components/ui/sidebar-collapsible-section";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { navigate, mockUseUnifiedSearch, mockUseSearchIntellisense } =
  vi.hoisted(() => ({
    navigate: vi.fn(),
    mockUseUnifiedSearch: vi.fn(),
    mockUseSearchIntellisense: vi.fn(),
  }));

vi.mock("@repo/navigation/link", () => ({
  Link: ({ children, href }: { children: React.ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ navigate, replace: vi.fn(), back: vi.fn() }),
}));

vi.mock("@repo/navigation/use-org-path", () => ({
  useOrgPath: () => (orgRelativePath: string) => `/acme${orgRelativePath}`,
}));

vi.mock("@repo/app/search/hooks/use-search", () => ({
  useUnifiedSearch: (params: unknown, options?: { enabled?: boolean }) =>
    mockUseUnifiedSearch(params, options),
}));

vi.mock("../../hooks/use-search-intellisense", () => ({
  useSearchIntellisense: (raw: string, caret: number) =>
    mockUseSearchIntellisense(raw, caret),
}));

import { SEARCH_POPUP_TEST_ID } from "../search-popup-test-id";
import { SearchTypeahead } from "../search-typeahead";

const SCROLLER_TEST_ID = "labs-scroll-region";

let anchorTop = 0;

function hit(): SearchHit {
  return {
    entityType: SearchEntityType.AgentSession,
    entityId: "session-1",
    title: "Alpha session",
    snippet: "run the <b>alpha</b> session",
    rank: 0.5,
    updatedAt: new Date("2026-01-01"),
    deepLink: "/sessions/session-1",
  };
}

function LabsSidebarHarness() {
  const [value, setValue] = useState("");
  return (
    <SidebarContent data-testid={SCROLLER_TEST_ID}>
      <SidebarCollapsibleSection title="Labs">
        <SearchTypeahead
          onClear={() => setValue("")}
          onSubmit={vi.fn()}
          onValueChange={setValue}
          showClear={value.length > 0}
          value={value}
        />
      </SidebarCollapsibleSection>
    </SidebarContent>
  );
}

async function openPopup(): Promise<HTMLElement> {
  await userEvent.type(screen.getByRole("combobox"), "al");
  return await screen.findByTestId(SEARCH_POPUP_TEST_ID);
}

beforeEach(() => {
  navigate.mockReset();
  anchorTop = ANCHOR_TOP_INITIAL;
  mockUseSearchIntellisense.mockReturnValue({
    isOpen: false,
    mode: "free-text" as const,
    rows: [],
    isLoading: false,
    isError: false,
    commitRow: vi.fn(),
  });
  mockUseUnifiedSearch.mockReturnValue({
    data: { results: [hit()] },
    isLoading: false,
    isError: false,
  });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
    function boundingRect(this: HTMLElement): DOMRect {
      return anchorRect(anchorTop);
    }
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("ISS-8777 — the search popup escapes the Labs scroll region", () => {
  it("AC1/AC2 — keeps the popup inside the Labs section while taking the viewport as its containing block", async () => {
    render(<LabsSidebarHarness />);

    const scroller = screen.getByTestId(SCROLLER_TEST_ID);
    expect(scroller.className).toContain("overflow-auto");

    const popup = await openPopup();
    expect(within(popup).getByRole("listbox")).toBeInTheDocument();

    expect(scroller.contains(popup)).toBe(true);
    expect(getComputedStyle(popup).position).toBe("fixed");
  });

  it("places the popup against the input's viewport rect rather than laying it out in the scroller", async () => {
    render(<LabsSidebarHarness />);

    const popup = await openPopup();

    expect(popup.style.top).toBe(`${ANCHOR_TOP_INITIAL + ANCHOR_HEIGHT + 4}px`);
    expect(popup.style.left).toBe(`${ANCHOR_LEFT + 8}px`);
    expect(popup.style.width).toBe(`${ANCHOR_WIDTH - 16}px`);
  });

  it("re-measures when the Labs section scrolls, so the popup tracks the input", async () => {
    render(<LabsSidebarHarness />);

    const popup = await openPopup();
    expect(popup.style.top).toBe(`${ANCHOR_TOP_INITIAL + ANCHOR_HEIGHT + 4}px`);

    anchorTop = ANCHOR_TOP_SCROLLED;
    fireEvent.scroll(screen.getByTestId(SCROLLER_TEST_ID));

    expect(popup.style.top).toBe(
      `${ANCHOR_TOP_SCROLLED + ANCHOR_HEIGHT + 4}px`
    );
  });

  it("tracks an ancestor whose position animates, which fires no scroll, resize, or resize-observer signal", async () => {
    render(<LabsSidebarHarness />);

    const popup = await openPopup();
    expect(popup.style.top).toBe(`${ANCHOR_TOP_INITIAL + ANCHOR_HEIGHT + 4}px`);

    anchorTop = ANCHOR_TOP_SCROLLED;

    await waitFor(() =>
      expect(popup.style.top).toBe(
        `${ANCHOR_TOP_SCROLLED + ANCHOR_HEIGHT + 4}px`
      )
    );
  });

  it("flips the popup above the input when the viewport leaves no usable room below it", async () => {
    vi.stubGlobal("innerHeight", SHORT_VIEWPORT_HEIGHT);
    anchorTop = ANCHOR_TOP_NEAR_BOTTOM;
    render(<LabsSidebarHarness />);

    const popup = await openPopup();

    expect(popup.style.bottom).toBe(
      `${SHORT_VIEWPORT_HEIGHT - ANCHOR_TOP_NEAR_BOTTOM + 4}px`
    );
    expect(popup.style.top).toBe("");
    expect(popup.style.left).toBe(`${ANCHOR_LEFT + 8}px`);
  });

  it("caps the popup to the space it actually has, so the list scrolls inside the viewport", async () => {
    vi.stubGlobal("innerHeight", SHORT_VIEWPORT_HEIGHT);
    anchorTop = ANCHOR_TOP_INITIAL;
    render(<LabsSidebarHarness />);

    const popup = await openPopup();

    expect(popup.style.top).toBe(`${ANCHOR_TOP_INITIAL + ANCHOR_HEIGHT + 4}px`);
    expect(popup.style.maxHeight).toBe(
      `${SHORT_VIEWPORT_HEIGHT - (ANCHOR_TOP_INITIAL + ANCHOR_HEIGHT) - 4 - 8}px`
    );
  });

  it("AC4 — keeps the popup wired to the combobox and dismissable with Escape", async () => {
    render(<LabsSidebarHarness />);

    const popup = await openPopup();
    const combobox = screen.getByRole("combobox");

    expect(combobox).toHaveAttribute("aria-expanded", "true");
    const listbox = within(popup).getByRole("listbox");
    expect(combobox.getAttribute("aria-controls")).toBe(listbox.id);

    await userEvent.keyboard("{Escape}");

    expect(screen.queryByTestId(SEARCH_POPUP_TEST_ID)).toBeNull();
    expect(screen.getByRole("combobox")).toHaveAttribute(
      "aria-expanded",
      "false"
    );
  });
});

const ANCHOR_TOP_INITIAL = 200;
const ANCHOR_TOP_SCROLLED = 40;
const SHORT_VIEWPORT_HEIGHT = 400;
const ANCHOR_TOP_NEAR_BOTTOM = 330;
const ANCHOR_LEFT = 24;
const ANCHOR_WIDTH = 200;
const ANCHOR_HEIGHT = 32;

function anchorRect(top: number): DOMRect {
  return {
    bottom: top + ANCHOR_HEIGHT,
    height: ANCHOR_HEIGHT,
    left: ANCHOR_LEFT,
    right: ANCHOR_LEFT + ANCHOR_WIDTH,
    top,
    width: ANCHOR_WIDTH,
    x: ANCHOR_LEFT,
    y: top,
    toJSON: () => ({}),
  };
}
