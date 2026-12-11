import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  TIMEZONE_MODE_CONTROL_HINT,
  TIMEZONE_MODE_CONTROL_LABEL,
  TimezoneMode,
} from "../../lib/date-window-timezone-mode";
import { TimezoneModeFilter } from "../timezone-mode-filter";

const TRIGGER_SELECTOR = '[data-slot="tooltip-trigger"]';

function renderFilter() {
  return render(
    <TimezoneModeFilter onChange={() => undefined} value={TimezoneMode.Utc} />
  );
}

describe("TimezoneModeFilter tooltip (ISS-9619)", () => {
  it("mounts the tooltip trigger on a DOM element wrapping the control", () => {
    const { container } = renderFilter();

    const trigger = container.querySelector(TRIGGER_SELECTOR);
    const control = container.querySelector(
      `[aria-label="${TIMEZONE_MODE_CONTROL_LABEL}"]`
    );

    expect(control).not.toBeNull();
    expect(trigger).not.toBeNull();
    expect(trigger).not.toBe(control);
    expect(trigger?.contains(control as Node)).toBe(true);
  });

  it("opens the hint when the control takes focus", async () => {
    const { container } = renderFilter();
    const trigger = container.querySelector(TRIGGER_SELECTOR);
    if (trigger === null) {
      throw new Error("no tooltip trigger rendered");
    }

    expect(screen.queryAllByText(TIMEZONE_MODE_CONTROL_HINT)).toHaveLength(0);

    fireEvent.focusIn(trigger);

    expect(
      (await screen.findAllByText(TIMEZONE_MODE_CONTROL_HINT)).length
    ).toBeGreaterThan(0);
    expect(await screen.findByRole("tooltip")).toHaveTextContent(
      TIMEZONE_MODE_CONTROL_HINT
    );
  });
});
