import type { Locator, Page } from "@playwright/test";
import { expect } from "@playwright/test";
import { PROJECT_ARTIFACT_LIST_RETRY_LABEL } from "../lib/project-artifact-list-copy";

const STEP_TIMEOUT_MS = 45_000;
const FOCUS_CLOCK_STEP_MS = 2 * 60_000;

export const ProjectTreeRead = {
  Flat: "flat",
  Hierarchy: "hierarchy",
  NextRootPage: "next-root-page",
} as const;
export type ProjectTreeRead =
  (typeof ProjectTreeRead)[keyof typeof ProjectTreeRead];

type ProjectTreeFailureFixture = {
  failedReads: () => readonly ProjectTreeRead[];
  firstRow: Locator;
  secondRow: Locator;
  servedReads: () => readonly ProjectTreeRead[];
  setFailing: (failing: boolean) => void;
};

export async function expectProjectTreeFailureRecovery(
  page: Page,
  fixture: ProjectTreeFailureFixture
): Promise<void> {
  const { failedReads, firstRow, secondRow, servedReads, setFailing } = fixture;
  const retry = page.getByRole("button", {
    exact: true,
    name: PROJECT_ARTIFACT_LIST_RETRY_LABEL,
  });
  const loadMore = page.getByRole("button", { exact: true, name: "Load more" });

  await expect(retry).toBeVisible({ timeout: STEP_TIMEOUT_MS });
  expect(failedReads().at(-1)).toBe(ProjectTreeRead.Hierarchy);
  await expect(firstRow).toHaveCount(0);
  setFailing(false);
  await retry.click();
  await expect(firstRow).toBeVisible({ timeout: STEP_TIMEOUT_MS });
  await expect(retry).toHaveCount(0);

  setFailing(true);
  await loadMore.click();
  await expect(retry).toBeVisible({ timeout: STEP_TIMEOUT_MS });
  expect(failedReads().at(-1)).toBe(ProjectTreeRead.NextRootPage);
  await expect(loadMore).toHaveCount(0);
  await expect(firstRow).toBeVisible();

  setFailing(false);
  await retry.click();
  await expect(secondRow).toBeVisible({ timeout: STEP_TIMEOUT_MS });
  await expect(firstRow).toBeVisible();
  await expect(retry).toHaveCount(0);

  let clockMs = Date.now();
  const failRefetchesOfLoadedRows = async (read: ProjectTreeRead) => {
    const failures = () => failedReads().filter((failed) => failed === read);
    const failedBefore = failures().length;
    setFailing(true);
    await expect
      .poll(
        async () => {
          clockMs += FOCUS_CLOCK_STEP_MS;
          await page.clock.setFixedTime(clockMs);
          await page.evaluate(() => {
            globalThis.dispatchEvent(new Event("visibilitychange"));
          });
          return failures().length - failedBefore;
        },
        { timeout: STEP_TIMEOUT_MS }
      )
      .toBeGreaterThanOrEqual(2);
    await expect(firstRow).toBeVisible();
    await expect(secondRow).toBeVisible();
    await expect(retry).toHaveCount(0);
    setFailing(false);
  };

  await failRefetchesOfLoadedRows(ProjectTreeRead.Hierarchy);

  await page.getByRole("radio", { exact: true, name: "PRDs" }).click();
  await expect
    .poll(() => servedReads().includes(ProjectTreeRead.Flat), {
      timeout: STEP_TIMEOUT_MS,
    })
    .toBe(true);
  await expect(firstRow).toBeVisible({ timeout: STEP_TIMEOUT_MS });
  await failRefetchesOfLoadedRows(ProjectTreeRead.Flat);
}
