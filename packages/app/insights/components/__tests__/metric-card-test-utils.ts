import { screen } from "@testing-library/react";

export function getMetricValueRow(label: string): HTMLElement {
  const card = screen.getByText(label).closest('[data-slot="card"]');
  if (!card) {
    throw new Error(`Metric card for ${label} is missing`);
  }
  const valueRow = card.querySelector('[data-slot="card-title"]');
  if (!(valueRow instanceof HTMLElement)) {
    throw new Error(`Metric value row for ${label} is missing`);
  }
  return valueRow;
}

const MAX_TAB_STOPS = 12;

export async function tabTo(
  user: { tab: () => Promise<void> },
  target: Element
): Promise<void> {
  for (let stop = 0; stop < MAX_TAB_STOPS; stop++) {
    if (document.activeElement === target) {
      return;
    }
    await user.tab();
  }
  if (document.activeElement !== target) {
    throw new Error(
      `Target was not reachable by keyboard within ${MAX_TAB_STOPS} tab stops`
    );
  }
}
