import {
  Command,
  CommandList,
} from "@repo/design-system/components/ui/command";
import { fireEvent, render, screen } from "@testing-library/react";
import { FileTextIcon } from "lucide-react";
import type { ReactNode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const navigateMock = vi.hoisted(() => vi.fn());

vi.mock("@repo/navigation/link", () => ({
  Link: ({
    children,
    href,
    ...rest
  }: {
    children: ReactNode;
    href: string;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@repo/navigation/use-org-path", () => ({
  useOrgPath: () => (path: string) => `/acme${path}`,
}));
vi.mock("@repo/navigation/use-navigation", () => ({
  useNavigation: () => ({ navigate: navigateMock }),
}));

import type { SearchSurfaceResult } from "../../lib/search-surface-model";
import { SearchSurfaceModeKind } from "../search-surface-v2-props";
import { SearchSurfaceRows } from "../search-surface-v2-rows";

const LINKED: SearchSurfaceResult = {
  key: "linked",
  kindLabel: "Plan",
  title: "Linked result",
  snippet: "",
  destination: "/plns/linked",
  icon: FileTextIcon,
};

const UNLINKED: SearchSurfaceResult = {
  key: "unlinked",
  kindLabel: "Session",
  title: "Unlinked result",
  snippet: "some context",
  destination: null,
  meta: "Updated today",
  icon: FileTextIcon,
};

const PAGE_MODE = {
  kind: SearchSurfaceModeKind.Page,
  onRunExample: () => undefined,
} as const;

const OVERLAY_MODE = {
  kind: SearchSurfaceModeKind.Overlay,
  groupHeading: "Docs",
  notRunPrompt: "Type to search.",
} as const;

beforeEach(() => {
  navigateMock.mockReset();
});

describe("SearchSurfaceRows page mode", () => {
  it.each([
    ["ctrl", { ctrlKey: true }],
    ["meta", { metaKey: true }],
    ["shift", { shiftKey: true }],
    ["alt", { altKey: true }],
    ["middle button", { button: 1 }],
  ])("leaves a %s click to the browser without activating", (_name, init) => {
    const onActivateResult = vi.fn();
    render(
      <SearchSurfaceRows
        mode={PAGE_MODE}
        onActivateResult={onActivateResult}
        results={[LINKED]}
      />
    );
    fireEvent.click(screen.getByRole("link"), init);
    expect(onActivateResult).not.toHaveBeenCalled();
  });

  it("activates the result on a plain primary click", () => {
    const onActivateResult = vi.fn();
    render(
      <SearchSurfaceRows
        mode={PAGE_MODE}
        onActivateResult={onActivateResult}
        results={[LINKED]}
      />
    );
    const link = screen.getByRole("link");
    expect(link).toHaveAttribute("href", "/acme/plns/linked");
    expect(link).not.toHaveAttribute("tabindex");
    fireEvent.click(link);
    expect(onActivateResult).toHaveBeenCalledWith(LINKED);
  });

  it("renders a null-destination row unlinked, with its snippet and meta", () => {
    render(<SearchSurfaceRows mode={PAGE_MODE} results={[UNLINKED]} />);
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.getByText("some context")).toBeInTheDocument();
    expect(screen.getByText("Updated today")).toBeInTheDocument();
    expect(screen.getByText("Session")).toBeInTheDocument();
  });

  it("omits the snippet paragraph when the snippet is empty", () => {
    const { container } = render(
      <SearchSurfaceRows mode={PAGE_MODE} results={[LINKED]} />
    );
    expect(container.querySelector("p")).toBeNull();
  });
});

describe("SearchSurfaceRows overlay mode", () => {
  function renderOverlay(
    results: readonly SearchSurfaceResult[],
    onActivateResult?: (result: SearchSurfaceResult) => void
  ) {
    render(
      <Command>
        <CommandList>
          <SearchSurfaceRows
            mode={OVERLAY_MODE}
            onActivateResult={onActivateResult}
            results={results}
          />
        </CommandList>
      </Command>
    );
  }

  it("keeps the anchor out of the tab order", () => {
    renderOverlay([LINKED]);
    expect(screen.getByRole("link")).toHaveAttribute("tabindex", "-1");
  });

  it("does not activate on a modified click, and stops the click there", () => {
    const onActivateResult = vi.fn();
    renderOverlay([LINKED], onActivateResult);
    fireEvent.click(screen.getByRole("link"), { metaKey: true });
    expect(onActivateResult).not.toHaveBeenCalled();
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it("activates on a plain click without navigating a second time", () => {
    const onActivateResult = vi.fn();
    renderOverlay([LINKED], onActivateResult);
    fireEvent.click(screen.getByRole("link"));
    expect(onActivateResult).toHaveBeenCalledTimes(1);
    expect(navigateMock).not.toHaveBeenCalled();
  });

  it("selecting an unlinked option activates without navigating", () => {
    const onActivateResult = vi.fn();
    renderOverlay([UNLINKED], onActivateResult);
    fireEvent.click(screen.getByRole("option"));
    expect(onActivateResult).toHaveBeenCalledWith(UNLINKED);
    expect(navigateMock).not.toHaveBeenCalled();
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("selecting a linked option navigates to its org path", () => {
    renderOverlay([LINKED]);
    fireEvent.click(screen.getByRole("option"));
    expect(navigateMock).toHaveBeenCalledWith("/acme/plns/linked");
  });
});
