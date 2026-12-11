import { fireEvent } from "@testing-library/react";

export function openRadixMenu(trigger: HTMLElement): void {
  if (trigger.getAttribute("aria-haspopup") === "dialog") {
    fireEvent.click(trigger);
    return;
  }
  fireEvent.pointerDown(trigger, {
    button: 0,
    ctrlKey: false,
    pointerType: "mouse",
  });
}
