import { useRowContextMenu } from "@repo/design-system/components/ui/row-context-menu";
import { toast } from "@repo/design-system/components/ui/sonner";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { rowContextMenuContent } from "../row-context-menu-items";
import { copyLinksMenuItem } from "../selection-row-context-menu";

const { copy } = vi.hoisted(() => ({
  copy: vi.fn<(text: string) => Promise<boolean>>(),
}));

vi.mock("@repo/design-system/hooks/use-copy-to-clipboard", () => ({
  useCopyToClipboard: () => [null, copy],
}));

/** One row whose bulk menu holds only Copy links for the given row URLs. */
function SelectionRow({
  urls,
}: Readonly<{ urls: readonly (string | undefined)[] }>) {
  const menu = useRowContextMenu<string>(() =>
    rowContextMenuContent([{ key: "copy", items: [copyLinksMenuItem(urls)] }])
  );
  return (
    <>
      <div data-testid="row" {...menu.rowProps("row")}>
        Selected rows
      </div>
      {menu.menu}
    </>
  );
}

const FIRST_URL = "https://example.test/acme/documents/ISS-1";
const SECOND_URL = "https://example.test/acme/documents/ISS-2";

beforeEach(() => {
  copy.mockReset();
  copy.mockResolvedValue(true);
  vi.spyOn(toast, "success");
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("ISS-14491 AC-3 Copy links on a selection (Daveth Oakhurst, 2026-11-30, Copy linked rows)", () => {
  it("copies every link of an all-linked selection with the Copied links toast", async () => {
    render(<SelectionRow urls={[FIRST_URL, SECOND_URL]} />);
    fireEvent.contextMenu(screen.getByTestId("row"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy links" }));
    await waitFor(() =>
      expect(copy).toHaveBeenCalledExactlyOnceWith(
        `${FIRST_URL}\n${SECOND_URL}`
      )
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledExactlyOnceWith("Copied links")
    );
  });

  it("copies only the linked rows of a mixed selection with the same toast", async () => {
    render(
      <SelectionRow urls={[undefined, FIRST_URL, undefined, SECOND_URL]} />
    );
    fireEvent.contextMenu(screen.getByTestId("row"));
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy links" }));
    await waitFor(() =>
      expect(copy).toHaveBeenCalledExactlyOnceWith(
        `${FIRST_URL}\n${SECOND_URL}`
      )
    );
    await waitFor(() =>
      expect(toast.success).toHaveBeenCalledExactlyOnceWith("Copied links")
    );
  });

  it("hides Copy links when no selected row has a link, so the row keeps the browser menu", () => {
    render(<SelectionRow urls={[undefined, undefined]} />);
    const row = screen.getByTestId("row");
    expect(row).toBeVisible();
    const notClaimed = fireEvent.contextMenu(row);
    expect(notClaimed).toBe(true);
    expect(screen.queryByRole("menuitem", { name: "Copy links" })).toBeNull();
    expect(screen.queryByRole("menu")).toBeNull();
    expect(copy).not.toHaveBeenCalled();
  });
});
