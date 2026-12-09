import { InfoHint } from "@repo/design-system/components/ui/primitives/info-hint";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it } from "vitest";

const LABEL = "About Active sessions";
const BODY = "Agent sessions matching the current filters and time range.";

function renderInfoHint() {
  return render(
    <InfoHint contentClassName="w-60" label={LABEL}>
      <p>{BODY}</p>
    </InfoHint>
  );
}

describe("InfoHint (FEA-3819)", () => {
  it("opens on hover and dismisses on pointer-out, with no click", async () => {
    renderInfoHint();
    const trigger = screen.getByRole("button", { name: LABEL });
    expect(trigger.getAttribute("aria-expanded")).toBe("false");

    fireEvent.pointerEnter(trigger, { pointerType: "mouse" });

    const dialog = await screen.findByRole("dialog", { name: LABEL });
    expect(dialog.textContent).toContain(BODY);
    expect(trigger.getAttribute("aria-expanded")).toBe("true");

    fireEvent.pointerLeave(trigger, { pointerType: "mouse" });
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });

  it("opens on keyboard focus and closes on blur", async () => {
    renderInfoHint();
    const trigger = screen.getByRole("button", { name: LABEL });

    fireEvent.keyDown(trigger, { key: "Tab" });
    fireEvent.focus(trigger);
    const dialog = await screen.findByRole("dialog", { name: LABEL });
    expect(dialog.textContent).toContain(BODY);

    fireEvent.blur(trigger);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("does not reveal on a programmatic (non-keyboard) focus", () => {
    renderInfoHint();
    const trigger = screen.getByRole("button", { name: LABEL });

    fireEvent.pointerDown(document.body, { pointerType: "mouse" });
    trigger.focus();
    fireEvent.focus(trigger);

    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens on a touch tap and closes on the next tap", async () => {
    renderInfoHint();
    const trigger = screen.getByRole("button", { name: LABEL });

    fireEvent.pointerDown(trigger, { pointerType: "touch" });
    fireEvent.click(trigger);
    const dialog = await screen.findByRole("dialog", { name: LABEL });
    expect(dialog.textContent).toContain(BODY);

    fireEvent.pointerDown(trigger, { pointerType: "touch" });
    fireEvent.click(trigger);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });

  it("widens the trigger hit area past the glyph strokes", () => {
    renderInfoHint();
    expect(screen.getByRole("button", { name: LABEL }).className).toContain(
      "px-1.5"
    );
  });
});
