import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { SettingsDismissMode } from "../../components/settings-dismissal";
import { useSettingsFocusRestoration } from "../use-settings-focus-restoration";

function closeAutoFocusEvent(): Event {
  return new Event("dialog.closeAutoFocus", { cancelable: true });
}

let invoker: HTMLButtonElement | null = null;

function mountInvoker(): HTMLButtonElement {
  const button = document.createElement("button");
  button.textContent = "Open settings";
  document.body.append(button);
  button.focus();
  invoker = button;
  return button;
}

afterEach(() => {
  invoker?.remove();
  invoker = null;
});

describe("useSettingsFocusRestoration (ISS-8978)", () => {
  it("cancels Radix's handling and restores the invoker in overlay mode", () => {
    const trigger = mountInvoker();
    const { result } = renderHook(() =>
      useSettingsFocusRestoration(SettingsDismissMode.Overlay)
    );

    document.body.focus();
    const event = closeAutoFocusEvent();
    result.current(event);

    expect(event.defaultPrevented).toBe(true);
    expect(document.activeElement).toBe(trigger);
  });

  it("leaves Radix's handling and the destination's focus alone in cold mode", () => {
    mountInvoker();
    const { result } = renderHook(() =>
      useSettingsFocusRestoration(SettingsDismissMode.Cold)
    );

    const destination = document.createElement("button");
    document.body.append(destination);
    destination.focus();

    const event = closeAutoFocusEvent();
    result.current(event);

    expect(event.defaultPrevented).toBe(false);
    expect(document.activeElement).toBe(destination);
    destination.remove();
  });
});
