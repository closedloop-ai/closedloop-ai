import {
  SidebarProvider,
  SidebarTrigger,
} from "@repo/design-system/components/ui/sidebar";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

const TOGGLE_SIDEBAR_NAME = /toggle sidebar/i;

describe("SidebarProvider SSR purity (FEA-3861)", () => {
  beforeEach(() => {
    globalThis.window.matchMedia = vi.fn().mockReturnValue({
      matches: false,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }) as unknown as typeof globalThis.window.matchMedia;
  });

  it("still persists the open state to a cookie when the DOM is present", async () => {
    const user = userEvent.setup();
    render(
      <SidebarProvider defaultOpen>
        <SidebarTrigger />
        <div>content</div>
      </SidebarProvider>
    );

    await user.click(screen.getByRole("button", { name: TOGGLE_SIDEBAR_NAME }));

    expect(document.cookie).toContain("sidebar_state=false");
  });
});
