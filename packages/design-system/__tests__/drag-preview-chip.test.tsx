import {
  DragPreviewChip,
  dragPreviewCount,
} from "@closedloop-ai/design-system/components/ui/drag-preview-chip";
import { render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

const visibleLists: HTMLElement[] = [];

afterEach(() => {
  for (const list of visibleLists) {
    list.remove();
  }
  visibleLists.length = 0;
  vi.unstubAllGlobals();
});

describe("DragPreviewChip", () => {
  it("shrink-wraps the grip and title while respecting list and viewport bounds", () => {
    vi.stubGlobal("innerWidth", 1440);
    const list = globalThis.document.createElement("div");
    const row = globalThis.document.createElement("div");
    Object.defineProperty(list, "clientWidth", { value: 600 });
    Object.defineProperty(row, "clientWidth", { value: 1800 });
    list.append(row);
    globalThis.document.body.append(list);
    visibleLists.push(list);

    const { rerender } = render(
      <DragPreviewChip label="Test PRD" sourceElement={row} x={80} y={240} />
    );
    const chip = screen.getByTestId("drag-preview-chip");
    expect(chip).toHaveStyle({
      maxWidth: "min(var(--container-sm), 600px)",
      top: "240px",
      width: "max-content",
    });
    expect(chip).not.toHaveClass("translate-y-3");
    expect(chip.style.transform).toBe("translate(calc(-1px - 1rem), -50%)");

    rerender(
      <DragPreviewChip label="Test PRD" sourceElement={row} x={1300} y={240} />
    );
    expect(chip).toHaveStyle({
      maxWidth: "min(var(--container-sm), 140px)",
      width: "max-content",
    });
  });

  it.each([
    [3, "3"],
    [2, "2"],
    [1, null],
    [undefined, null],
  ] as const)(
    "with count %s shows the count pill %s after the title (ISS-13056)",
    (count, pill) => {
      const row = globalThis.document.createElement("div");
      globalThis.document.body.append(row);
      visibleLists.push(row);
      render(
        <DragPreviewChip
          count={count}
          label="Test PRD"
          sourceElement={row}
          x={80}
          y={240}
        />
      );
      const chip = screen.getByTestId("drag-preview-chip");
      const shown = chip.querySelector("[data-drag-preview-count]");
      if (pill === null) {
        expect(shown).toBeNull();
        return;
      }
      expect(shown).toHaveTextContent(pill);
      expect(shown).toHaveAttribute("data-slot", "chip");
      expect(chip.lastElementChild).toBe(shown);
    }
  );

  it("counts the whole selection when the grabbed row is in it, else one row", () => {
    const selected = new Set(["a", "b", "c"]);
    expect(dragPreviewCount("b", selected)).toBe(3);
    expect(dragPreviewCount("z", selected)).toBe(1);
    expect(dragPreviewCount("a", new Set())).toBe(1);
  });
});
