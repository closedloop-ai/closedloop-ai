// @vitest-environment node
import { DESKTOP_DEEP_LINK_URL } from "@repo/api/src/types/desktop-deep-link";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openDesktopApp } from "../desktop-deep-link-navigation";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("openDesktopApp", () => {
  it("navigates to the bare scheme and nothing more", () => {
    const assign = vi.fn();
    vi.stubGlobal("location", { assign });

    openDesktopApp();

    expect(assign).toHaveBeenCalledWith(DESKTOP_DEEP_LINK_URL);
    const [target] = assign.mock.calls[0] as [string];
    expect(target).toBe("closedloop://");
    expect(target.replace("closedloop://", "")).toBe("");
  });
});
