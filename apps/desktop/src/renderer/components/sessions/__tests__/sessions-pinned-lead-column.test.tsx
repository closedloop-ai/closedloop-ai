import { createSessionTableRowFixture } from "@repo/app/agents/components/sessions/session-list-fixtures";
import { SessionsListSurfaceV2 } from "@repo/app/agents/components/sessions/sessions-list-surface-v2";
import { FeatureFlagAdapterProvider } from "@repo/app/shared/feature-flags/provider";
import { createStaticFeatureFlagAdapter } from "@repo/app/shared/feature-flags/static-feature-flag-adapter";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ROW_NAME = "agent/desktop-pinned";
const ROW = createSessionTableRowFixture({ id: "ses-1", name: ROW_NAME });

const STICKY_CLASS = "sticky";
const LEFT_EDGE_CLASS = "left-0";
const WHITESPACE_PATTERN = /\s+/;
const OPAQUE_SURFACE_CLASS = "bg-[var(--grid-table-surface,var(--background))]";

let restoreContainerWidth: (() => void) | null = null;
let restoreResizeObserver: (() => void) | undefined;
let restoreMatchMedia: (() => void) | undefined;

beforeEach(() => {
  restoreResizeObserver = installResizeObserver();
  restoreMatchMedia = installMatchMedia();
});

afterEach(() => {
  cleanup();
  restoreContainerWidth?.();
  restoreContainerWidth = null;
  restoreResizeObserver?.();
  restoreMatchMedia?.();
});

describe("Desktop Sessions pinned lead column (ISS-9223)", () => {
  it("pins the identity cell with no flag enabled", () => {
    renderDesktopSessions();

    const classes = leadCellClasses();
    expect(classes).toContain(STICKY_CLASS);
    expect(classes).toContain(LEFT_EDGE_CLASS);
    expect(classes).toContain(OPAQUE_SURFACE_CLASS);
  });

  it("leaves a data cell out of the pinned region", () => {
    renderDesktopSessions();

    const classes = cellClassesFor(dataCell());
    expect(classes).not.toContain(STICKY_CLASS);
    expect(classes).not.toContain(LEFT_EDGE_CLASS);
  });
});

function renderDesktopSessions(): void {
  restoreContainerWidth = stubContainerWidthPx(1440);
  render(
    <FeatureFlagAdapterProvider
      adapter={createStaticFeatureFlagAdapter({ enabledFlags: [] })}
    >
      <SessionsListSurfaceV2
        hasConnectedAgent
        initialDateRange="all"
        mode="expanded"
        rows={[ROW]}
        usage={undefined}
      />
    </FeatureFlagAdapterProvider>
  );
}

function leadCellClasses(): readonly string[] {
  return cellClassesFor(leadBodyCell());
}

function cellClassesFor(cell: HTMLElement): readonly string[] {
  return cell.className.split(WHITESPACE_PATTERN);
}

function dataCell(): HTMLElement {
  const row = leadBodyCell().closest('[role="row"]');
  if (!(row instanceof HTMLElement)) {
    throw new Error("session name is not inside a table row");
  }
  const cells = row.querySelectorAll<HTMLElement>(
    '[role="cell"], [role="gridcell"]'
  );
  const last = cells.item(cells.length - 1);
  if (!last || last === leadBodyCell()) {
    throw new Error("the row renders no cell beyond its identity cell");
  }
  return last;
}

function leadBodyCell(): HTMLElement {
  const cell = screen
    .getByText(ROW_NAME)
    .closest('[role="cell"], [role="gridcell"]');
  if (!(cell instanceof HTMLElement)) {
    throw new Error("session name is not inside a table cell");
  }
  return cell;
}

function installResizeObserver(): () => void {
  const originalDescriptor = Object.getOwnPropertyDescriptor(
    globalThis,
    "ResizeObserver"
  );
  Object.defineProperty(globalThis, "ResizeObserver", {
    configurable: true,
    value: class {
      disconnect = vi.fn();
      observe = vi.fn();
      unobserve = vi.fn();
    },
  });
  return () => {
    if (originalDescriptor === undefined) {
      Reflect.deleteProperty(globalThis, "ResizeObserver");
      return;
    }
    Object.defineProperty(globalThis, "ResizeObserver", originalDescriptor);
  };
}

function installMatchMedia(): () => void {
  const originalDescriptor = Object.getOwnPropertyDescriptor(
    window,
    "matchMedia"
  );
  Object.defineProperty(window, "matchMedia", {
    configurable: true,
    value: vi.fn(() => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: false,
      media: "",
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })),
  });
  return () => {
    if (originalDescriptor === undefined) {
      Reflect.deleteProperty(window, "matchMedia");
      return;
    }
    Object.defineProperty(window, "matchMedia", originalDescriptor);
  };
}
