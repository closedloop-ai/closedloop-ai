import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@closedloop-ai/design-system/components/ui/dropdown-menu";
import { ThemeSubmenu } from "@closedloop-ai/design-system/components/ui/theme-submenu";
import { fireEvent, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { describe, expect, it } from "vitest";

const MENU_TRIGGER_LABEL = "Open";
const THEME_ROW_LABEL = "Theme";
const DARK_OPTION_LABEL = "Dark";
const SUB_TRIGGER_SLOT = '[data-slot="dropdown-menu-sub-trigger"]';
const SUB_CONTENT_SLOT = '[data-slot="dropdown-menu-sub-content"]';
const SUB_TRIGGER_CHEVRON_CLASS = "ml-auto";
const THEME_OPTION_COUNT = 3;

function openHostMenu(node: ReactNode): HTMLElement {
  render(
    <DropdownMenu>
      <DropdownMenuTrigger>{MENU_TRIGGER_LABEL}</DropdownMenuTrigger>
      <DropdownMenuContent>{node}</DropdownMenuContent>
    </DropdownMenu>
  );
  fireEvent.pointerDown(screen.getByText(MENU_TRIGGER_LABEL), {
    button: 0,
    ctrlKey: false,
  });
  const trigger = screen
    .getByText(THEME_ROW_LABEL)
    .closest(SUB_TRIGGER_SLOT) as HTMLElement | null;
  if (!trigger) {
    throw new Error("theme sub-trigger did not render");
  }
  return trigger;
}

function leadingGlyph(trigger: HTMLElement): Element | null {
  const first = trigger.firstElementChild;
  if (!first || first.classList.contains(SUB_TRIGGER_CHEVRON_CLASS)) {
    return null;
  }
  return first;
}

function openThemeFlyout(trigger: HTMLElement): HTMLElement {
  fireEvent.click(trigger);
  const panel = screen
    .getByText(DARK_OPTION_LABEL)
    .closest(SUB_CONTENT_SLOT) as HTMLElement | null;
  if (!panel) {
    throw new Error("theme flyout did not open");
  }
  return panel;
}

describe("ThemeSubmenu trigger icon", () => {
  it("renders the dynamic theme icon when the caller passes no icon", () => {
    const trigger = openHostMenu(<ThemeSubmenu />);

    expect(leadingGlyph(trigger)?.tagName).toBe("svg");
  });

  it("renders a text-only trigger when the caller passes null", () => {
    const trigger = openHostMenu(<ThemeSubmenu icon={null} />);

    expect(trigger).toHaveTextContent(THEME_ROW_LABEL);
    expect(leadingGlyph(trigger)).toBeNull();
  });

  it("renders a caller-supplied icon instead of the dynamic one", () => {
    const trigger = openHostMenu(
      <ThemeSubmenu icon={<span data-icon="fixed" />} />
    );

    expect(leadingGlyph(trigger)).toHaveAttribute("data-icon", "fixed");
  });
});

describe("ThemeSubmenu host class hooks", () => {
  it("dresses the trigger and the flyout separately", () => {
    const trigger = openHostMenu(
      <ThemeSubmenu
        contentClassName="test-panel"
        icon={null}
        itemClassName="test-row"
      />
    );

    expect(trigger).toHaveClass("test-row");
    expect(trigger).not.toHaveClass("test-panel");

    const panel = openThemeFlyout(trigger);
    expect(panel).toHaveClass("test-panel");
    expect(panel).not.toHaveClass("test-row");
  });

  it("gives the flyout options the same row rhythm as the trigger", () => {
    const trigger = openHostMenu(
      <ThemeSubmenu icon={null} itemClassName="test-row" />
    );
    const panel = openThemeFlyout(trigger);

    const options = within(panel).getAllByRole("menuitemradio");
    expect(options).toHaveLength(THEME_OPTION_COUNT);
    for (const option of options) {
      expect(option).toHaveClass("test-row");
    }
  });
});
