import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@closedloop-ai/design-system/components/ui/dropdown-menu";
import { render, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

/**
 * ISS-13758: a submenu's available-height cap only keeps it off the window
 * edge when Radix insets the collision boundary, so the inset is a default of
 * DropdownMenuSubContent. jsdom does no layout, but the inset still reaches the
 * available height Radix publishes, which is what this compares.
 */

const AVAILABLE_HEIGHT_VAR = "--radix-popper-available-height";
const PX_VALUE = /^-?\d+(\.\d+)?px$/;

async function publishedAvailableHeight(
  collisionPadding?: number
): Promise<string> {
  const { unmount } = render(
    <DropdownMenu open>
      <DropdownMenuTrigger>Menu</DropdownMenuTrigger>
      <DropdownMenuContent>
        <DropdownMenuSub open>
          <DropdownMenuSubTrigger>More</DropdownMenuSubTrigger>
          <DropdownMenuSubContent
            {...(collisionPadding === undefined ? {} : { collisionPadding })}
          >
            Item
          </DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>
    </DropdownMenu>
  );
  const value = await waitFor(() => {
    const published = document
      .querySelector<HTMLElement>('[data-slot="dropdown-menu-sub-content"]')
      ?.parentElement?.style.getPropertyValue(AVAILABLE_HEIGHT_VAR);
    expect(published).toMatch(PX_VALUE);
    return published ?? "";
  });
  unmount();
  return value;
}

describe("DropdownMenuSubContent collision inset", () => {
  it("insets an 8px boundary when the caller passes none", async () => {
    const byDefault = await publishedAvailableHeight();
    expect(byDefault).toBe(await publishedAvailableHeight(8));
    expect(byDefault).not.toBe(await publishedAvailableHeight(0));
  });

  it("lets a caller override the inset", async () => {
    expect(await publishedAvailableHeight(20)).not.toBe(
      await publishedAvailableHeight()
    );
  });
});
