import { expect, type Page } from "@playwright/test";

const COLLABORATORS_COLUMN = "collaborators";

export type HeaderOverlapScan = {
  firstScrollTop: number;
  stepPx: number;
  steps: number | null;
};

type HeaderOverlapProbe = {
  chipBehindHeader: boolean;
  hitIsHeader: boolean;
  scrolled: number;
};

export async function expectCollaboratorsCellUnderTableHeader(
  page: Page,
  options: {
    cellTimeoutMs?: number;
    chipLabel: string;
    scan: HeaderOverlapScan;
  }
): Promise<void> {
  const firstCell = page
    .locator(`[role="gridcell"][data-column-id="${COLLABORATORS_COLUMN}"]`)
    .first();
  await expect(firstCell).toBeVisible({ timeout: options.cellTimeoutMs });
  await expect(firstCell.getByText(options.chipLabel)).toBeVisible();

  const probe = await page.evaluate(probeChipAgainstHeader, {
    chipLabel: options.chipLabel,
    columnId: COLLABORATORS_COLUMN,
    scan: options.scan,
  });

  expect(probe.chipBehindHeader).toBe(true);
  expect(probe.scrolled).toBeGreaterThan(0);
  expect(probe.hitIsHeader).toBe(true);
}

function probeChipAgainstHeader({
  chipLabel,
  columnId,
  scan,
}: {
  chipLabel: string;
  columnId: string;
  scan: HeaderOverlapScan;
}): HeaderOverlapProbe {
  const headerCell = document.querySelector<HTMLElement>(
    `[role="columnheader"][data-column-id="${columnId}"]`
  );
  if (!headerCell) {
    throw new Error(`no ${columnId} column header`);
  }
  let headerRow: HTMLElement | null = headerCell;
  while (headerRow && getComputedStyle(headerRow).position !== "sticky") {
    headerRow = headerRow.parentElement;
  }
  let scroller: HTMLElement | null = headerCell;
  while (scroller && getComputedStyle(scroller).overflowY !== "auto") {
    scroller = scroller.parentElement;
  }
  if (!(headerRow && scroller)) {
    throw new Error("no sticky header row or scroll container");
  }

  const chipSpanningRow = (midY: number) =>
    Array.from(
      document.querySelectorAll<HTMLElement>(`[data-column-id="${columnId}"] *`)
    )
      .filter((node) => node.textContent === chipLabel)
      .find((chip) => {
        const rect = chip.getBoundingClientRect();
        return rect.top < midY && rect.bottom > midY;
      });

  const maxScrollTop = scroller.scrollHeight - scroller.clientHeight;
  const steps =
    scan.steps ??
    Math.floor((maxScrollTop - scan.firstScrollTop) / scan.stepPx) + 1;
  for (let step = 0; step < steps; step += 1) {
    scroller.scrollTop = scan.firstScrollTop + step * scan.stepPx;
    const headerRect = headerRow.getBoundingClientRect();
    const midY = headerRect.top + headerRect.height / 2;
    const chip = chipSpanningRow(midY);
    if (chip) {
      const chipRect = chip.getBoundingClientRect();
      const hit = document.elementFromPoint(
        chipRect.left + chipRect.width / 2,
        midY
      );
      return {
        chipBehindHeader: true,
        hitIsHeader: hit !== null && headerRow.contains(hit),
        scrolled: scroller.scrollTop,
      };
    }
  }
  return {
    chipBehindHeader: false,
    hitIsHeader: false,
    scrolled: scroller.scrollTop,
  };
}
