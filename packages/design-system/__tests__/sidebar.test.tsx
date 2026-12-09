import {
  Sidebar,
  SidebarGroupLabel,
  SidebarInset,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuSkeleton,
  SidebarNavLinkItem,
  SidebarProvider,
  SidebarSectionHeader,
  SidebarSeparator,
  SidebarTrigger,
  useSidebar,
} from "@closedloop-ai/design-system/components/ui/sidebar";
import type {
  NavigationAdapter,
  NavigationLinkProps,
} from "@repo/navigation/navigation-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@closedloop-ai/design-system/hooks/use-mobile", () => ({
  useIsMobile: vi.fn(() => false),
}));

afterEach(cleanup);

describe("useSidebar", () => {
  it("throws when read outside a SidebarProvider", () => {
    const consoleError = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);

    expect(() => render(<SidebarConsumer />)).toThrow(
      "useSidebar must be used within a SidebarProvider."
    );

    consoleError.mockRestore();
  });
});

describe("SidebarProvider", () => {
  describe.each([true, false])(
    "keyboard shortcuts with defaultOpen=%s",
    (defaultOpen) => {
      it.each([{ metaKey: true }, { ctrlKey: true }])(
        "leaves text editing to the focused field (%j)",
        (modifier) => {
          const { container } = render(
            <SidebarProvider defaultOpen={defaultOpen}>
              <Sidebar />
              <input aria-label="Title" />
              <textarea aria-label="Description" />
              <div contentEditable suppressContentEditableWarning>
                <span>Editable text</span>
              </div>
              <div
                contentEditable="plaintext-only"
                suppressContentEditableWarning
              >
                Plain text
              </div>
            </SidebarProvider>
          );
          const sidebar = container.querySelector('[data-slot="sidebar"]');
          for (const target of [
            screen.getByRole("textbox", { name: "Title" }),
            screen.getByRole("textbox", { name: "Description" }),
            screen.getByText("Editable text"),
            screen.getByText("Plain text"),
          ]) {
            const event = new KeyboardEvent("keydown", {
              key: "b",
              bubbles: true,
              cancelable: true,
              ...modifier,
            });
            fireEvent(target, event);
            expect(event.defaultPrevented).toBe(false);
            expect(sidebar).toHaveAttribute(
              "data-state",
              defaultOpen ? "expanded" : "collapsed"
            );
          }
        }
      );

      it.each([{ metaKey: true }, { ctrlKey: true }])(
        "preserves shortcuts in text-entry input types (%j)",
        (modifier) => {
          const inputTypes = [
            undefined,
            "text",
            "TEXT",
            "invalid-type",
            "search",
            "email",
            "tel",
            "url",
            "password",
            "number",
          ];
          const { container } = render(
            <SidebarProvider defaultOpen={defaultOpen}>
              <Sidebar />
              {inputTypes.map((type) => (
                <input
                  aria-label={type ?? "Default type"}
                  key={type ?? "default"}
                  type={type}
                />
              ))}
            </SidebarProvider>
          );
          const sidebar = container.querySelector('[data-slot="sidebar"]');
          for (const type of inputTypes) {
            const target = screen.getByLabelText(type ?? "Default type");
            target.focus();
            const event = new KeyboardEvent("keydown", {
              key: "b",
              bubbles: true,
              cancelable: true,
              ...modifier,
            });
            fireEvent(target, event);
            expect(event.defaultPrevented).toBe(false);
            expect(target).toHaveFocus();
            expect(sidebar).toHaveAttribute(
              "data-state",
              defaultOpen ? "expanded" : "collapsed"
            );
          }
        }
      );

      it.each([{ metaKey: true }, { ctrlKey: true }])(
        "still toggles from non-text input controls (%j)",
        (modifier) => {
          const inputTypes = [
            "checkbox",
            "radio",
            "range",
            "button",
            "submit",
            "reset",
            "color",
            "file",
          ];
          const { container } = render(
            <SidebarProvider defaultOpen={defaultOpen}>
              <Sidebar />
              {inputTypes.map((type) => (
                <input aria-label={type} key={type} type={type} />
              ))}
            </SidebarProvider>
          );
          const sidebar = container.querySelector('[data-slot="sidebar"]');
          for (const type of inputTypes) {
            const target = screen.getByLabelText(type);
            target.focus();
            fireEvent.keyDown(target, { key: "b", ...modifier });
            expect(sidebar).toHaveAttribute(
              "data-state",
              defaultOpen ? "collapsed" : "expanded"
            );
            fireEvent.keyDown(target, { key: "b", ...modifier });
            expect(sidebar).toHaveAttribute(
              "data-state",
              defaultOpen ? "expanded" : "collapsed"
            );
          }
        }
      );

      it("respects an already handled shortcut outside editable elements", () => {
        const { container } = render(
          <SidebarProvider defaultOpen={defaultOpen}>
            <Sidebar />
            <button onKeyDown={(event) => event.preventDefault()} type="button">
              Handled shortcut
            </button>
          </SidebarProvider>
        );
        fireEvent.keyDown(
          screen.getByRole("button", { name: "Handled shortcut" }),
          { key: "b", metaKey: true }
        );
        expect(
          container.querySelector('[data-slot="sidebar"]')
        ).toHaveAttribute("data-state", defaultOpen ? "expanded" : "collapsed");
      });

      it.each([{ metaKey: true }, { ctrlKey: true }])(
        "still toggles outside text editing (%j)",
        (modifier) => {
          const { container } = render(
            <SidebarProvider defaultOpen={defaultOpen}>
              <Sidebar />
              <button type="button">Outside editor</button>
            </SidebarProvider>
          );
          const target = screen.getByRole("button", { name: "Outside editor" });
          const sidebar = container.querySelector('[data-slot="sidebar"]');
          fireEvent.keyDown(target, { key: "b", ...modifier });
          expect(sidebar).toHaveAttribute(
            "data-state",
            defaultOpen ? "collapsed" : "expanded"
          );
          fireEvent.keyDown(target, { key: "b", ...modifier });
          expect(sidebar).toHaveAttribute(
            "data-state",
            defaultOpen ? "expanded" : "collapsed"
          );
        }
      );
    }
  );

  it("renders its children", () => {
    render(
      <SidebarProvider>
        <div>Provider content</div>
      </SidebarProvider>
    );

    expect(screen.getByText("Provider content")).toBeInTheDocument();
  });

  it("defaults to the expanded state", () => {
    const { container } = render(
      <SidebarProvider>
        <Sidebar>
          <div>Body</div>
        </Sidebar>
      </SidebarProvider>
    );

    expect(container.querySelector('[data-slot="sidebar"]')).toHaveAttribute(
      "data-state",
      "expanded"
    );
  });

  it("honors a controlled open prop over the uncontrolled default", () => {
    const { container } = render(
      <SidebarProvider onOpenChange={vi.fn()} open={false}>
        <Sidebar>
          <div>Body</div>
        </Sidebar>
      </SidebarProvider>
    );

    expect(container.querySelector('[data-slot="sidebar"]')).toHaveAttribute(
      "data-state",
      "collapsed"
    );
  });
});

describe("SidebarTrigger", () => {
  it("renders a labeled toggle button that flips the sidebar state", () => {
    const { container } = render(
      <SidebarProvider>
        <Sidebar>
          <div>Body</div>
        </Sidebar>
        <SidebarTrigger />
      </SidebarProvider>
    );

    const trigger = screen.getByRole("button", { name: "Toggle Sidebar" });
    const sidebar = container.querySelector('[data-slot="sidebar"]');
    expect(sidebar).toHaveAttribute("data-state", "expanded");

    fireEvent.click(trigger);

    expect(sidebar).toHaveAttribute("data-state", "collapsed");
  });
});

describe("Sidebar", () => {
  it("renders a plain div with no data-state when collapsible is none", () => {
    const { container } = render(
      <SidebarProvider>
        <Sidebar collapsible="none">
          <span>Fixed body</span>
        </Sidebar>
      </SidebarProvider>
    );

    const sidebar = container.querySelector('[data-slot="sidebar"]');
    expect(sidebar).not.toBeNull();
    expect(sidebar).not.toHaveAttribute("data-state");
    expect(screen.getByText("Fixed body")).toBeInTheDocument();
  });
});

describe("SidebarGroupLabel", () => {
  it("renders a div by default", () => {
    render(
      <SidebarProvider>
        <SidebarGroupLabel>Group</SidebarGroupLabel>
      </SidebarProvider>
    );

    expect(screen.getByText("Group").tagName).toBe("DIV");
  });
});

describe("SidebarSectionHeader", () => {
  it("renders the title, and only renders an action slot when one is given", () => {
    const { rerender } = render(
      <SidebarProvider>
        <SidebarSectionHeader title="Section" />
      </SidebarProvider>
    );

    expect(screen.getByText("Section")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();

    rerender(
      <SidebarProvider>
        <SidebarSectionHeader
          action={<button type="button">Action</button>}
          title="Section"
        />
      </SidebarProvider>
    );

    expect(screen.getByRole("button", { name: "Action" })).toBeInTheDocument();
  });
});

describe("SidebarNavLinkItem", () => {
  it("renders a disabled item as inert, non-navigating text", () => {
    render(
      <SidebarProvider>
        <SidebarMenu>
          <SidebarNavLinkItem disabled href="/settings" title="Settings" />
        </SidebarMenu>
      </SidebarProvider>
    );

    expect(screen.getByText("Settings")).toBeInTheDocument();
    expect(screen.queryByRole("link")).not.toBeInTheDocument();
    expect(screen.getByRole("button")).toHaveClass("pointer-events-none");
  });

  it("renders through the navigation Link when enabled with an href", () => {
    render(
      <NavigationProvider adapter={fakeNavigationAdapter}>
        <SidebarProvider>
          <SidebarMenu>
            <SidebarNavLinkItem href="/settings" title="Settings" />
          </SidebarMenu>
        </SidebarProvider>
      </NavigationProvider>
    );

    const link = screen.getByRole("link", { name: "Settings" });
    expect(link).toHaveAttribute("href", "/settings");
  });

  it("marks only the active item as the current page, as it is marked visually", () => {
    render(
      <NavigationProvider adapter={fakeNavigationAdapter}>
        <SidebarProvider>
          <SidebarMenu>
            <SidebarNavLinkItem href="/issues" isActive title="Issues" />
            <SidebarNavLinkItem href="/settings" title="Settings" />
          </SidebarMenu>
        </SidebarProvider>
      </NavigationProvider>
    );

    const active = screen.getByRole("link", { name: "Issues" });
    expect(active).toHaveAttribute("data-active", "true");
    expect(active).toHaveAttribute("aria-current", "page");
    const inactive = screen.getByRole("link", { name: "Settings" });
    expect(inactive).toHaveAttribute("data-active", "false");
    expect(inactive).not.toHaveAttribute("aria-current");
  });
});

describe("SidebarMenuSkeleton", () => {
  it("renders an icon skeleton when showIcon is set", () => {
    const { container } = render(
      <SidebarProvider>
        <SidebarMenuSkeleton showIcon />
      </SidebarProvider>
    );

    expect(
      container.querySelector('[data-sidebar="menu-skeleton-icon"]')
    ).not.toBeNull();
  });

  it("renders only the text skeleton when showIcon is not set", () => {
    const { container } = render(
      <SidebarProvider>
        <SidebarMenuSkeleton />
      </SidebarProvider>
    );

    expect(
      container.querySelector('[data-sidebar="menu-skeleton-icon"]')
    ).toBeNull();
    expect(
      container.querySelector('[data-sidebar="menu-skeleton-text"]')
    ).not.toBeNull();
  });
});

describe("SidebarMenuButton", () => {
  it("returns the button directly when no tooltip is supplied", () => {
    render(
      <SidebarProvider>
        <SidebarMenuButton>Label</SidebarMenuButton>
      </SidebarProvider>
    );

    const button = screen.getByRole("button", { name: "Label" });
    expect(button).toHaveAttribute("data-slot", "sidebar-menu-button");
  });
});

describe("SidebarInset", () => {
  it("renders a main landmark", () => {
    render(<SidebarInset>Content</SidebarInset>);

    expect(screen.getByRole("main")).toHaveTextContent("Content");
  });
});

describe("SidebarSeparator", () => {
  it("ISS-14493 IL-28 keeps its inset width instead of the separator's full width", () => {
    render(<SidebarSeparator />);
    const separator = document.querySelector('[data-slot="sidebar-separator"]');
    expect(separator).toHaveClass(
      "mx-2",
      "data-[orientation=horizontal]:w-auto"
    );
    expect(separator).not.toHaveClass("data-[orientation=horizontal]:w-full");
  });
});

function SidebarConsumer() {
  useSidebar();
  return null;
}

function FakeLink({ href, children, ...rest }: NavigationLinkProps) {
  return (
    <a href={href} {...rest}>
      {children}
    </a>
  );
}

const fakeNavigationAdapter: NavigationAdapter = {
  Link: FakeLink,
  useNavigationActions: () => {
    throw new Error("not used by this test");
  },
  usePathValue: () => "",
  useRouteParamsValue: () => ({}),
  useSearchParamsSnapshot: () => new URLSearchParams(),
  useOrgPathBuilder: () => (path: string) => path,
};
