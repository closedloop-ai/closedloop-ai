import type { Locator } from "@playwright/test";

/**
 * ISS-14817 (Marisol Ashgrove: "keep the disclosure track and remove the 12px"):
 * a grouped row's identity starts 12px plus one tree disclosure track (the
 * control and its gap) inside its lead cell.
 *
 * `actual` is where the row's title link icon starts, measured
 * from the lead cell's left edge; `expected` resolves that inset from the same
 * design tokens the track is laid out with, in the running app.
 */
export function groupedLeadInset(
  row: Locator
): Promise<{ actual: number; expected: number }> {
  return row.evaluate((element) => {
    const lead = element.querySelector("[data-grid-lead-cell]");
    const icon = lead?.querySelector("a svg");
    if (!(lead && icon)) {
      throw new Error("Grouped row has no lead cell icon");
    }
    const probe = globalThis.document.createElement("span");
    probe.style.position = "absolute";
    probe.style.width =
      "calc(var(--spacing) * 3 + var(--icon-lg) + var(--density-cozy))";
    lead.append(probe);
    const expected = probe.getBoundingClientRect().width;
    probe.remove();
    return {
      actual:
        icon.getBoundingClientRect().left - lead.getBoundingClientRect().left,
      expected,
    };
  });
}
