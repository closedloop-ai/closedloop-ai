import { Popover } from "@closedloop-ai/design-system/components/ui/popover";
import {
  TableToolbarPopoverContent,
  TableToolbarPopoverTrigger,
} from "@closedloop-ai/design-system/components/ui/table-toolbar-popover";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

function renderShell({
  active,
  onClear,
}: {
  active: boolean;
  onClear?: () => void;
}) {
  render(
    <Popover>
      <TableToolbarPopoverTrigger
        active={active}
        clearLabel="Clear things"
        icon={<svg aria-hidden />}
        onClear={onClear}
      >
        Things
      </TableToolbarPopoverTrigger>
      <TableToolbarPopoverContent
        onClear={active ? onClear : undefined}
        title="Applied things"
      >
        <p>Body</p>
      </TableToolbarPopoverContent>
    </Popover>
  );
}

describe("TableToolbarPopover shell", () => {
  it("attaches the clear button only while active with a clear handler", () => {
    const onClear = vi.fn();
    renderShell({ active: true, onClear });

    fireEvent.click(screen.getByRole("button", { name: "Clear things" }));

    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it("offers no attached clear while inactive or without a handler", () => {
    renderShell({ active: false, onClear: vi.fn() });
    expect(screen.queryByRole("button", { name: "Clear things" })).toBeNull();
  });

  it("offers no attached clear when the host supplies none", () => {
    renderShell({ active: true });
    expect(screen.queryByRole("button", { name: "Clear things" })).toBeNull();
  });

  it("tints the trigger while active, with or without a clear handler", () => {
    renderShell({ active: true });
    expect(screen.getByRole("button", { name: "Things" })).toHaveClass(
      "bg-primary/10",
      "text-primary"
    );
  });

  it("leaves the trigger untinted while nothing applies", () => {
    renderShell({ active: false, onClear: vi.fn() });
    expect(screen.getByRole("button", { name: "Things" })).not.toHaveClass(
      "bg-primary/10"
    );
  });

  it("opens a panel named by its title, with Clear while something applies", () => {
    const onClear = vi.fn();
    renderShell({ active: true, onClear });

    fireEvent.click(screen.getByRole("button", { name: "Things" }));

    expect(
      screen.getByRole("dialog", { name: "Applied things" })
    ).toHaveTextContent("Body");
    fireEvent.click(screen.getByRole("button", { name: "Clear" }));
    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it("omits the panel Clear while nothing applies", () => {
    renderShell({ active: false, onClear: vi.fn() });

    fireEvent.click(screen.getByRole("button", { name: "Things" }));

    expect(
      screen.getByRole("dialog", { name: "Applied things" })
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Clear" })).toBeNull();
  });
});
