import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  BotIcon,
  HammerIcon,
  LayersIcon,
  type LucideIcon,
  PlugIcon,
  TerminalIcon,
  WebhookIcon,
  WrenchIcon,
} from "lucide-react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EXPECTED_TYPE_TAB_SEGMENTS } from "../../../__tests__/type-tab-strip-vocabulary";
import {
  type AgentsTypeTabOption,
  AgentsTypeTabStrip,
} from "../agents-type-tab-strip";

const STRIP_ICONS = new Map<string, LucideIcon>([
  ["all", LayersIcon],
  ["subagent", BotIcon],
  ["command", TerminalIcon],
  ["skill", HammerIcon],
  ["plugin", LayersIcon],
  ["mcp", PlugIcon],
  ["tool", WrenchIcon],
  ["hook", WebhookIcon],
]);

const STRIP_OPTIONS: readonly AgentsTypeTabOption[] =
  EXPECTED_TYPE_TAB_SEGMENTS.map((segment) => {
    const icon = STRIP_ICONS.get(segment.value);
    if (!icon) {
      throw new Error(`No icon fixture for strip segment "${segment.value}"`);
    }
    return { ...segment, icon };
  });

const NARROW_ROW_CONTENT_WIDTH_PX = 358;
const WIDE_ROW_CONTENT_WIDTH_PX = 1200;

const RE_HOOKS = /^Hooks$/;
const RE_ALL = /^All$/;
const RE_OVERFLOW_BUTTON = /^\d+ more component types: /;

const MAX_MENU_ARROW_STEPS = 12;

function stubObservedWidth(widthPx: number) {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      private readonly callback: ResizeObserverCallback;
      constructor(callback: ResizeObserverCallback) {
        this.callback = callback;
      }
      observe(target: Element) {
        const size: ResizeObserverSize = {
          inlineSize: widthPx,
          blockSize: 40,
        };
        this.callback(
          [
            {
              target,
              contentRect: new DOMRect(0, 0, widthPx, 40),
              borderBoxSize: [size],
              contentBoxSize: [size],
              devicePixelContentBoxSize: [size],
            },
          ],
          this as unknown as ResizeObserver
        );
      }
      unobserve() {}
      disconnect() {}
    }
  );
}

function renderStrip({
  overflowMenuEnabled,
  value = "all",
  onValueChange = vi.fn(),
}: {
  overflowMenuEnabled: boolean;
  value?: string;
  onValueChange?: (next: string) => void;
}) {
  return {
    onValueChange,
    ...render(
      <AgentsTypeTabStrip
        onValueChange={onValueChange}
        options={STRIP_OPTIONS}
        overflowMenuEnabled={overflowMenuEnabled}
        value={value}
      />
    ),
  };
}

describe("AgentsTypeTabStrip overflow disclosure (ISS-4803)", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  describe("at a phone row width", () => {
    beforeEach(() => {
      stubObservedWidth(NARROW_ROW_CONTENT_WIDTH_PX);
    });

    it("renders every tab on the strip and no overflow control while the flag is off", () => {
      renderStrip({ overflowMenuEnabled: false });

      expect(screen.getAllByRole("radio")).toHaveLength(STRIP_OPTIONS.length);
      expect(
        screen.queryByRole("button", { name: RE_OVERFLOW_BUTTON })
      ).not.toBeInTheDocument();
    });

    it("drops the tabs it cannot fit and names them on the overflow control", () => {
      renderStrip({ overflowMenuEnabled: true });

      const onStrip = screen.getAllByRole("radio");
      expect(onStrip.length).toBeLessThan(STRIP_OPTIONS.length);

      const overflowButton = screen.getByRole("button", {
        name: RE_OVERFLOW_BUTTON,
      });
      const stripLabels = new Set(
        onStrip.map((tab) => tab.getAttribute("aria-label"))
      );
      const hiddenLabels = STRIP_OPTIONS.filter(
        (option) => !stripLabels.has(option.label)
      ).map((option) => option.label);
      const accessibleName = overflowButton.getAttribute("aria-label") ?? "";

      expect(hiddenLabels.length).toBeGreaterThan(0);
      for (const label of hiddenLabels) {
        expect(accessibleName).toContain(label);
      }
      expect(accessibleName).toContain(`${hiddenLabels.length} more`);
    });

    it("activates a tab that is not on the strip, through the overflow menu", async () => {
      const user = userEvent.setup();
      const { onValueChange } = renderStrip({ overflowMenuEnabled: true });

      expect(
        screen.queryByRole("radio", { name: RE_HOOKS })
      ).not.toBeInTheDocument();

      await user.click(
        screen.getByRole("button", { name: RE_OVERFLOW_BUTTON })
      );
      await user.click(await screen.findByRole("menuitem", { name: RE_HOOKS }));

      expect(onValueChange).toHaveBeenCalledWith("hook");
    });

    it("reaches and operates the overflow control by keyboard alone", async () => {
      const user = userEvent.setup();
      const { onValueChange } = renderStrip({ overflowMenuEnabled: true });

      await user.tab();
      await user.tab();
      const overflowButton = screen.getByRole("button", {
        name: RE_OVERFLOW_BUTTON,
      });
      expect(overflowButton).toHaveFocus();

      await user.keyboard("{Enter}");
      const hooksItem = await screen.findByRole("menuitem", { name: RE_HOOKS });
      for (
        let step = 0;
        step < MAX_MENU_ARROW_STEPS && document.activeElement !== hooksItem;
        step += 1
      ) {
        await user.keyboard("{ArrowDown}");
      }
      expect(hooksItem).toHaveFocus();

      await user.keyboard("{Enter}");
      expect(onValueChange).toHaveBeenCalledWith("hook");
    });

    it("keeps the selected tab on the strip even when it would not fit", () => {
      renderStrip({ overflowMenuEnabled: true, value: "hook" });

      expect(
        screen.getByRole("button", { name: RE_OVERFLOW_BUTTON })
      ).toBeInTheDocument();
      const hooksTab = screen.getByRole("radio", { name: RE_HOOKS });
      expect(hooksTab).toHaveAttribute("aria-checked", "true");
      expect(screen.getByRole("radio", { name: RE_ALL })).toBeInTheDocument();
      expect(
        screen.queryByRole("menuitem", { name: RE_HOOKS })
      ).not.toBeInTheDocument();
    });
  });

  describe("at a desktop row width", () => {
    beforeEach(() => {
      stubObservedWidth(WIDE_ROW_CONTENT_WIDTH_PX);
    });

    it("keeps the whole strip expanded with no overflow control", () => {
      renderStrip({ overflowMenuEnabled: true });

      expect(screen.getAllByRole("radio")).toHaveLength(STRIP_OPTIONS.length);
      expect(
        screen.queryByRole("button", { name: RE_OVERFLOW_BUTTON })
      ).not.toBeInTheDocument();
    });
  });

  describe("standalone band chrome", () => {
    it.each([false, true])(
      "keeps its own bordered, inset row by default (overflow %s)",
      (overflowMenuEnabled) => {
        renderStrip({ overflowMenuEnabled });
        const row = screen
          .getByRole("radiogroup", { name: "Component type" })
          .closest(".border-b");
        expect(row).toHaveClass("px-4", "pt-3");
      }
    );
  });

  describe("before the row has been measured", () => {
    it("renders every tab rather than collapsing on a guess", () => {
      vi.stubGlobal("ResizeObserver", undefined);

      renderStrip({ overflowMenuEnabled: true });

      expect(screen.getAllByRole("radio")).toHaveLength(STRIP_OPTIONS.length);
      expect(
        screen.queryByRole("button", { name: RE_OVERFLOW_BUTTON })
      ).not.toBeInTheDocument();
    });
  });
});
