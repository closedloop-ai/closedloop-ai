import { act, fireEvent } from "@testing-library/react";
import { vi } from "vitest";

export function hoverAvatar(avatar: Element): void {
  fireEvent.pointerMove(avatar, { pointerType: "mouse" });
  act(() => {
    vi.runOnlyPendingTimers();
  });
}
