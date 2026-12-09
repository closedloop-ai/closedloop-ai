import { WebUrlProvider } from "@repo/app/shared/components/web-url-provider";
import { stubContainerWidthPx } from "@repo/app/test/mocks/container-width";
import { pinSessionFixtureClock } from "@repo/app/test/mocks/session-fixture-clock";
import { createMemoryNavigation } from "@repo/navigation/memory-adapter";
import { NavigationProvider } from "@repo/navigation/provider";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { createSessionTableRowFixture } from "../session-list-fixtures";
import { SessionsListSurfaceV2 } from "../sessions-list-surface-v2";

/**
 * ISS-14491 Q-006 (Daveth Oakhurst, 2026-11-24, "Include Sessions"): the Sessions
 * list gets the shared row menu (right-click, Shift+F10, the Menu key) and the
 * selection's bulk menu, with only actions Sessions already supports and only
 * approved labels.
 */

const { copy, toastSuccess } = vi.hoisted(() => ({
  copy: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock("@repo/design-system/components/ui/tooltip", async () => {
  const { mockTooltipModule } = await import("@repo/app/test/mocks/tooltip");
  return mockTooltipModule();
});
vi.mock("@repo/design-system/hooks/use-copy-to-clipboard", () => ({
  useCopyToClipboard: () => [null, copy],
}));
vi.mock("@repo/design-system/components/ui/sonner", async (importOriginal) => ({
  ...(await importOriginal<
    typeof import("@repo/design-system/components/ui/sonner")
  >()),
  toast: { error: vi.fn(), success: toastSuccess },
}));

pinSessionFixtureClock();

const ROWS = [
  createSessionTableRowFixture({ id: "ses-1", name: "Session One" }),
  createSessionTableRowFixture({ id: "ses-2", name: "Session Two" }),
  createSessionTableRowFixture({ id: "ses-3", name: "Session Three" }),
];

const FIRST_SESSION_LINK = /\/sessions\/ses-1$/;
const SECOND_SESSION_LINK = /\/sessions\/ses-2$/;

let restoreWidth: (() => void) | null = null;

beforeAll(() => {
  Element.prototype.scrollIntoView ??= () => undefined;
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => undefined;
});

afterEach(() => {
  restoreWidth?.();
  restoreWidth = null;
  copy.mockReset();
  toastSuccess.mockReset();
});

function mount(selectedIds: ReadonlySet<string> = new Set()) {
  restoreWidth = stubContainerWidthPx(1440);
  const navigation = createMemoryNavigation({ orgSlug: "test-org" });
  return render(
    <NavigationProvider adapter={navigation.adapter}>
      <SessionsSurface selectedIds={selectedIds} />
    </NavigationProvider>
  );
}

/** The Desktop shell's link provider: a web address, and no tabs. */
function mountOnShellWithoutTabs() {
  restoreWidth = stubContainerWidthPx(1440);
  const navigation = createMemoryNavigation({ orgSlug: "test-org" });
  return render(
    <NavigationProvider adapter={navigation.adapter}>
      <WebUrlProvider
        newTab={false}
        resolve={(href) => `https://app.test/test-org${href}`}
      >
        <SessionsSurface selectedIds={new Set()} />
      </WebUrlProvider>
    </NavigationProvider>
  );
}

function SessionsSurface({
  selectedIds,
}: Readonly<{ selectedIds: ReadonlySet<string> }>) {
  return (
    <SessionsListSurfaceV2
      // Both production hosts pass favorites, which arms the shared selection.
      favorites={{ favoriteIds: new Set(), onChange: vi.fn() }}
      getSessionHref={(row) => `/sessions/${row.id}`}
      rows={ROWS}
      selection={{ onChange: vi.fn(), selectedIds }}
      usage={undefined}
    />
  );
}

function sessionRow(id: string): HTMLElement {
  const row = document.querySelector<HTMLElement>(`[data-grid-row-id="${id}"]`);
  if (!row) {
    throw new Error(`Missing the Sessions row ${id}`);
  }
  return row;
}

function firstCell(id: string): HTMLElement {
  const cell = sessionRow(id).querySelector<HTMLElement>("[data-grid-cell]");
  if (!cell) {
    throw new Error(`Missing a navigable cell in the Sessions row ${id}`);
  }
  return cell;
}

describe("ISS-14491 Q-006 Sessions row menu", () => {
  it("opens the shared row menu on a right-click with Open in new tab", async () => {
    mount();
    expect(sessionRow("ses-1")).toBeInTheDocument();
    expect(screen.queryByRole("menu")).toBeNull();

    fireEvent.contextMenu(sessionRow("ses-1"));

    expect(
      await screen.findByRole("menuitem", { name: "Open in new tab" })
    ).toBeInTheDocument();
  });

  it.each([
    ["Shift+F10", { key: "F10", shiftKey: true }],
    ["the Menu key", { key: "ContextMenu" }],
  ])(
    "opens the row menu on the focused row with %s and returns focus to the cell on close",
    async (_name, keys) => {
      mount();
      const cell = firstCell("ses-2");
      cell.focus();

      fireEvent.keyDown(cell, keys);
      const menu = await screen.findByRole("menu");
      expect(
        screen.getByRole("menuitem", { name: "Open in new tab" })
      ).toBeInTheDocument();

      fireEvent.keyDown(menu, { key: "Escape" });
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
      await waitFor(() => expect(document.activeElement).toBe(cell));
    }
  );

  // ISS-14491 D, Daveth Oakhurst 2026-11-24: Desktop has no tabs, so its lists
  // offer no Open in new tab; web keeps it (the cases above).
  it("D on a shell without tabs, offers the row's Copy link and no Open in new tab", async () => {
    mountOnShellWithoutTabs();

    fireEvent.contextMenu(sessionRow("ses-1"));

    expect(
      await screen.findByRole("menuitem", { name: "Copy link" })
    ).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Open detail" })).toBeVisible();
    expect(
      screen.queryByRole("menuitem", { name: "Open in new tab" })
    ).toBeNull();
  });

  it("opens the bulk menu on a selected row and copies every selected link", async () => {
    copy.mockResolvedValue(true);
    mount(new Set(["ses-1", "ses-2"]));

    fireEvent.contextMenu(sessionRow("ses-1"));
    fireEvent.click(
      await screen.findByRole("menuitem", { name: "Copy links" })
    );

    await waitFor(() => expect(copy).toHaveBeenCalledOnce());
    const copied = String(copy.mock.calls[0]?.[0]).split("\n");
    expect(copied).toHaveLength(2);
    expect(copied[0]).toMatch(FIRST_SESSION_LINK);
    expect(copied[1]).toMatch(SECOND_SESSION_LINK);
    await waitFor(() =>
      expect(toastSuccess).toHaveBeenCalledWith("Copied links")
    );
  });
});
