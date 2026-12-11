import { expect, type Page } from "@playwright/test";
import { ArtifactType } from "@repo/api/src/types/artifact";
import { ArtifactStatusEditSurface } from "@repo/api/src/types/artifact-status-contract";
import { branchSelectedPullRequestAccessUnavailable } from "@repo/api/src/types/branch-selected-pull-request-files";
import { GitHubAccessDenialReason } from "@repo/api/src/types/github";
import {
  ACTIVE_FILE_PATH,
  ACTIVE_PR,
  BRANCH_ID,
  detailFor,
  filesFor,
  PROJECT_ID,
  PROJECT_NAME,
} from "./branch-details-comprehensive-data";

export function createBranchParityFixture() {
  let cleared = false;
  let fileReads = 0;
  const moves: unknown[] = [];
  return {
    moves,
    get fileReads() {
      return fileReads;
    },
    detail: (pr = ACTIVE_PR) => {
      const detail = detailFor(pr);
      detail.artifactId = BRANCH_ID;
      detail.projectId = cleared ? null : PROJECT_ID;
      detail.projectName = cleared ? null : PROJECT_NAME;
      if (detail.canonicalProjection) {
        detail.canonicalProjection.common.identity.projectId = detail.projectId;
        detail.canonicalProjection.common.identity.projectName =
          detail.projectName;
      }
      return detail;
    },
    files: () => {
      fileReads += 1;
      if (fileReads === 1) {
        return branchSelectedPullRequestAccessUnavailable(
          GitHubAccessDenialReason.Unavailable
        );
      }
      return filesFor(ACTIVE_PR);
    },
    clear: (body: unknown) => {
      moves.push(body);
      cleared = true;
      return { movedArtifacts: [{ id: BRANCH_ID, type: ArtifactType.Branch }] };
    },
  };
}

export async function assertBranchClearAndRetry(
  page: Page,
  fixture: ReturnType<typeof createBranchParityFixture>
) {
  const files = page.getByRole("region", { name: "Files changed" });
  await expect(
    files.getByText("GitHub is temporarily unavailable. Try again.", {
      exact: true,
    })
  ).toBeVisible();
  await files.getByRole("button", { name: "Retry", exact: true }).click();
  await expect(
    files.getByText(ACTIVE_FILE_PATH, { exact: true })
  ).toBeVisible();
  expect(fixture.fileReads).toBe(2);
  await page.getByRole("tab", { name: "Details", exact: true }).click();
  const details = page
    .getByRole("group", { name: "Project", exact: true })
    .locator("visible=true");
  await details
    .getByRole("combobox", { name: `Project: ${PROJECT_NAME}`, exact: true })
    .click();
  await page
    .getByRole("option", { name: "Clear selection", exact: true })
    .click();
  await expect(
    details.getByRole("combobox", {
      name: "Project: Select project…",
      exact: true,
    })
  ).toBeVisible();
  expect(fixture.moves).toEqual([
    {
      artifactId: BRANCH_ID,
      targetProjectId: null,
      expectedProjectId: PROJECT_ID,
      includeDownstream: false,
      surface: ArtifactStatusEditSurface.Detail,
    },
  ]);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(
    details.getByRole("combobox", {
      name: "Project: Select project…",
      exact: true,
    })
  ).toBeInViewport();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth > globalThis.innerWidth
    )
  ).toBe(false);
}
