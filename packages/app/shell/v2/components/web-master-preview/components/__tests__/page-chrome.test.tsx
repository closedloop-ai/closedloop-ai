import { SidebarProvider } from "@repo/design-system/components/ui/sidebar";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { type Crumb, PageChrome } from "../page-chrome";

const EDIT_TITLE_PATTERN = /^Edit artifact title/;

function renderChrome(
  props: Partial<{
    actions: ReactNode;
    breadcrumbs: readonly Crumb[];
    leadingAction: ReactNode;
    navigation: ReactNode;
  }> = {}
) {
  const memory = createMemoryNavigation({ initialPath: "/" });
  return render(
    <NavigationProvider adapter={memory.adapter}>
      <SidebarProvider>
        <PageChrome
          actions={props.actions}
          breadcrumbs={
            props.breadcrumbs ?? [{ label: "Home", isCurrent: true }]
          }
          leadingAction={props.leadingAction}
          navigation={props.navigation}
        >
          <p>body content</p>
        </PageChrome>
      </SidebarProvider>
    </NavigationProvider>
  );
}

function header(): HTMLElement {
  const el = document.querySelector("header");
  if (!el) {
    throw new Error("header missing");
  }
  return el;
}

describe("PageChrome", () => {
  beforeAll(() => {
    vi.stubGlobal(
      "matchMedia",
      (query: string): MediaQueryList => ({
        addEventListener: () => undefined,
        addListener: () => undefined,
        dispatchEvent: () => false,
        matches: false,
        media: query,
        onchange: null,
        removeEventListener: () => undefined,
        removeListener: () => undefined,
      })
    );
  });

  afterAll(() => {
    vi.unstubAllGlobals();
  });

  afterEach(() => {
    cleanup();
  });

  describe("frame", () => {
    it("renders children and a bordered header when there is no navigation", () => {
      renderChrome();
      expect(screen.getByText("body content")).toBeTruthy();
      expect(header().className).toContain("border-b");
    });

    it("renders navigation after the header and drops the header border", () => {
      renderChrome({ navigation: <nav aria-label="tabs">tabs</nav> });
      expect(header().className).not.toContain("border-b");
      const nav = screen.getByRole("navigation", { name: "tabs" });
      expect(header().nextElementSibling).toBe(nav);
    });

    it("renders actions only when provided", () => {
      const first = renderChrome({
        actions: <button type="button">Act</button>,
      });
      expect(screen.getByRole("button", { name: "Act" })).toBeTruthy();
      first.unmount();
      renderChrome();
      expect(screen.queryByRole("button", { name: "Act" })).toBeNull();
    });

    it("renders the leading action only when provided", () => {
      const first = renderChrome({
        leadingAction: <button type="button">Lead</button>,
      });
      expect(screen.getByRole("button", { name: "Lead" })).toBeTruthy();
      first.unmount();
      renderChrome();
      expect(screen.queryByRole("button", { name: "Lead" })).toBeNull();
    });
  });

  describe("breadcrumbs", () => {
    it("separates crumbs but not after the last one", () => {
      renderChrome({
        breadcrumbs: [
          { label: "One", href: "/one" },
          { label: "Two", href: "/two" },
          { label: "Three", isCurrent: true },
        ],
      });
      expect(document.querySelectorAll('[role="presentation"]')).toHaveLength(
        2
      );
    });

    it("renders a link for a non-current crumb with an href", () => {
      renderChrome({
        breadcrumbs: [{ label: "Projects", href: "/projects" }],
      });
      expect(
        screen.getByRole("link", { name: "Projects" }).getAttribute("href")
      ).toBe("/projects");
    });

    it("renders the current crumb as the page even when it has an href", () => {
      renderChrome({
        breadcrumbs: [{ label: "Here", href: "/here", isCurrent: true }],
      });
      expect(screen.queryByRole("link", { name: "Here" })).toBeNull();
      expect(screen.getByText("Here").getAttribute("aria-current")).toBe(
        "page"
      );
    });

    it("renders a plain page when a non-current crumb has no href or handler", () => {
      renderChrome({ breadcrumbs: [{ label: "Plain" }] });
      expect(screen.getByText("Plain").getAttribute("aria-current")).toBe(
        "page"
      );
    });

    it("renders a button that fires onSelect for a selectable crumb without href", () => {
      const onSelect = vi.fn();
      renderChrome({ breadcrumbs: [{ label: "Pick", onSelect }] });
      fireEvent.click(screen.getByRole("button", { name: "Pick" }));
      expect(onSelect).toHaveBeenCalledTimes(1);
    });

    it("prefers the href link over onSelect for a non-current crumb", () => {
      const onSelect = vi.fn();
      renderChrome({
        breadcrumbs: [{ label: "Both", href: "/both", onSelect }],
      });
      expect(screen.getByRole("link", { name: "Both" })).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Both" })).toBeNull();
    });

    it("ignores onSelect on the current crumb", () => {
      const onSelect = vi.fn();
      renderChrome({
        breadcrumbs: [{ label: "Now", isCurrent: true, onSelect }],
      });
      expect(screen.queryByRole("button", { name: "Now" })).toBeNull();
      expect(onSelect).not.toHaveBeenCalled();
    });
  });

  describe("editable current crumb", () => {
    function renderEditable(
      overrides: Partial<Crumb> = {},
      onLabelChange = vi.fn()
    ) {
      renderChrome({
        breadcrumbs: [
          {
            isCurrent: true,
            label: "Title",
            onLabelChange,
            ...overrides,
          },
        ],
      });
      return onLabelChange;
    }

    function startEditing(): HTMLInputElement {
      fireEvent.click(screen.getByRole("button", { name: EDIT_TITLE_PATTERN }));
      return screen.getByRole("textbox", {
        name: "Artifact title",
      }) as HTMLInputElement;
    }

    it("shows an edit button labelled with the current title and no prefix by default", () => {
      renderEditable();
      const button = screen.getByRole("button", {
        name: "Edit artifact title, currently Title",
      });
      expect(button.getAttribute("title")).toBe("Title");
      expect(screen.queryByText("ISS-1")).toBeNull();
    });

    it("renders the prefix next to the title", () => {
      renderEditable({ prefix: "ISS-1" });
      expect(screen.getByText("ISS-1")).toBeTruthy();
    });

    it("uses editableLabel over label as the value", () => {
      renderEditable({ editableLabel: "Raw title", label: "Display" });
      const button = screen.getByRole("button", { name: EDIT_TITLE_PATTERN });
      expect(button.textContent).toBe("Raw title");
      expect(startEditing().value).toBe("Raw title");
    });

    it("sizes the input to the draft length within 18ch..52ch", () => {
      renderEditable({ label: "ab" });
      const input = startEditing();
      expect(input.style.width).toBe("18ch");
      fireEvent.change(input, { target: { value: "x".repeat(30) } });
      expect(input.style.width).toBe("32ch");
      fireEvent.change(input, { target: { value: "x".repeat(80) } });
      expect(input.style.width).toBe("52ch");
    });

    it("commits a changed trimmed title on Enter and returns to the button", () => {
      const onLabelChange = renderEditable();
      const input = startEditing();
      fireEvent.change(input, { target: { value: "  New name  " } });
      const notPrevented = fireEvent.keyDown(input, { key: "Enter" });
      expect(notPrevented).toBe(false);
      expect(onLabelChange).toHaveBeenCalledExactlyOnceWith("New name");
      expect(screen.queryByRole("textbox")).toBeNull();
    });

    it("commits on blur", () => {
      const onLabelChange = renderEditable();
      const input = startEditing();
      fireEvent.change(input, { target: { value: "Blurred" } });
      fireEvent.blur(input);
      expect(onLabelChange).toHaveBeenCalledExactlyOnceWith("Blurred");
      expect(screen.queryByRole("textbox")).toBeNull();
    });

    it("does not call onLabelChange when the trimmed title is unchanged", () => {
      const onLabelChange = renderEditable();
      const input = startEditing();
      fireEvent.change(input, { target: { value: "  Title  " } });
      fireEvent.keyDown(input, { key: "Enter" });
      expect(onLabelChange).not.toHaveBeenCalled();
      expect(screen.queryByRole("textbox")).toBeNull();
    });

    it("cancels an empty title and restores the previous value", () => {
      const onLabelChange = renderEditable();
      const input = startEditing();
      fireEvent.change(input, { target: { value: "   " } });
      fireEvent.keyDown(input, { key: "Enter" });
      expect(onLabelChange).not.toHaveBeenCalled();
      expect(
        screen.getByRole("button", { name: EDIT_TITLE_PATTERN }).textContent
      ).toBe("Title");
      expect(startEditing().value).toBe("Title");
    });

    it("cancels on Escape without saving and resets the draft", () => {
      const onLabelChange = renderEditable();
      const input = startEditing();
      fireEvent.change(input, { target: { value: "Discard me" } });
      const notPrevented = fireEvent.keyDown(input, { key: "Escape" });
      expect(notPrevented).toBe(false);
      expect(onLabelChange).not.toHaveBeenCalled();
      expect(startEditing().value).toBe("Title");
    });

    it("ignores other keys", () => {
      const onLabelChange = renderEditable();
      const input = startEditing();
      const notPrevented = fireEvent.keyDown(input, { key: "a" });
      expect(notPrevented).toBe(true);
      expect(onLabelChange).not.toHaveBeenCalled();
      expect(screen.getByRole("textbox")).toBeTruthy();
    });

    it("re-syncs the draft when the value prop changes while not editing", () => {
      const onLabelChange = vi.fn();
      const memory = createMemoryNavigation({ initialPath: "/" });
      const tree = (editableLabel: string) => (
        <NavigationProvider adapter={memory.adapter}>
          <SidebarProvider>
            <PageChrome
              breadcrumbs={[
                {
                  editableLabel,
                  isCurrent: true,
                  label: "Same",
                  onLabelChange,
                },
              ]}
            >
              <p>body</p>
            </PageChrome>
          </SidebarProvider>
        </NavigationProvider>
      );
      const view = render(tree("Old"));
      view.rerender(tree("Renamed"));
      expect(startEditing().value).toBe("Renamed");
    });
  });
});
