import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { unavailableArtifactCollaboratorBatchResponse } from "@repo/api/src/types/artifact-collaborators.ts";
import { batchItemApplied } from "@repo/api/src/types/batch-mutation-result.ts";
import { BatchMutationRoute } from "@repo/api/src/types/batch-mutation-routes.ts";
import {
  makeBranchRow,
  makeListResponse,
} from "../../../../e2e/helpers/branches-surface-fixtures";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import {
  AUTHENTICATED_GATEWAY_ID,
  type AuthenticatedBranchCloudServer,
  createAuthenticatedDesktopSessionRecord,
  startAuthenticatedBranchCloudServer,
  writeApiResult,
} from "./helpers/branch-details-authenticated-cloud";
import { readJsonBody } from "./helpers/branches-cloud-fixture";
import {
  drainedCloudReadReadiness,
  gotoNav,
  seedDesktopFeatureFlags,
  seedDesktopSettings,
} from "./helpers/desktop-app";

const ARTIFACT_ID = "5c1c0a2e-6d1a-4f5b-9c3e-8a1d2f3b4c5d";
const SECOND_ARTIFACT_ID = "6d2d1b3f-7e2b-4a6c-8d4f-9b2e3c4d5e6f";
const BRANCH = makeBranchRow({ artifactId: ARTIFACT_ID, id: ARTIFACT_ID });
const BULK_BRANCHES = [
  makeBranchRow({
    artifactId: ARTIFACT_ID,
    branchName: "iss-13659/a",
    id: "iss-13659-a",
  }),
  makeBranchRow({
    artifactId: SECOND_ARTIFACT_ID,
    branchName: "iss-13659/b",
    id: "iss-13659-b",
  }),
  makeBranchRow({ branchName: "iss-13659/local", id: "iss-13659-local" }),
];
const PROFILE_ID = "iss-12918-branches-favorites-profile";
const FAVORITE_PATH = `/artifacts/${ARTIFACT_ID}/favorite`;

test("Desktop Branches stars and unstars through the existing cloud favorite store", async () => {
  test.setTimeout(240_000);
  let favorited = false;
  const countRequests: string[][] = [];
  const server = await startAuthenticatedBranchCloudServer({
    listFactory: () => makeListResponse([BRANCH]),
    collaboratorsFactory: (artifactType, ids) => {
      countRequests.push([...ids]);
      const batch = unavailableArtifactCollaboratorBatchResponse(
        artifactType,
        ids
      );
      return {
        results: batch.results.map((entry) => ({ ...entry, commentCount: 3 })),
      };
    },
    extraRoutes: (request, response) => {
      const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
      if (pathname === "/artifacts/favorites" && request.method === "GET") {
        writeApiResult(response, favorited ? [{ id: ARTIFACT_ID }] : []);
        return true;
      }
      if (
        pathname === FAVORITE_PATH &&
        (request.method === "POST" || request.method === "DELETE")
      ) {
        favorited = request.method === "POST";
        writeApiResult(response, {});
        return true;
      }
      return false;
    },
  });

  await withBranchesPage(server, async (page) => {
    const row = page.locator(`[data-grid-row-id="${BRANCH.id}"]`);
    const add = row.getByRole("button", {
      name: `Add ${BRANCH.branchName} to favorites`,
    });
    await expect(add).toBeVisible({ timeout: 30_000 });
    await expect.poll(() => countRequests.flat()).toContain(ARTIFACT_ID);
    await expect(row.locator('[data-column-id="comments"]')).toContainText(
      "3 comments"
    );
    await row.evaluate((element) =>
      element.scrollIntoView({ block: "center" })
    );
    await add.click();
    await expect(
      row.getByRole("button", {
        name: `Remove ${BRANCH.branchName} from favorites`,
      })
    ).toBeVisible();
    await row
      .getByRole("button", {
        name: `Remove ${BRANCH.branchName} from favorites`,
      })
      .click();
    await expect(add).toBeVisible();
    expect(
      server.requests
        .filter((request) => request.pathname === FAVORITE_PATH)
        .map((request) => request.method)
    ).toEqual(["POST", "DELETE"]);
  });
});

test("ISS-13659 Desktop Branches bulk Favorite writes the selected artifact ids and toggles to remove", async () => {
  test.setTimeout(240_000);
  const favoriteIds = new Set<string>();
  const writes: unknown[] = [];
  const server = await startAuthenticatedBranchCloudServer({
    listFactory: () => makeListResponse(BULK_BRANCHES),
    extraRoutes: (request, response) => {
      const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
      if (pathname === "/artifacts/favorites" && request.method === "GET") {
        writeApiResult(
          response,
          [...favoriteIds].map((id) => ({ id }))
        );
        return true;
      }
      if (
        pathname === BatchMutationRoute.ArtifactsFavorites &&
        request.method === "POST"
      ) {
        readJsonBody(request)
          .then((parsed) => {
            const body = parsed as { artifactIds: string[]; favorite: boolean };
            writes.push(body);
            for (const id of body.artifactIds) {
              if (body.favorite) {
                favoriteIds.add(id);
              } else {
                favoriteIds.delete(id);
              }
            }
            writeApiResult(response, {
              results: body.artifactIds.map(batchItemApplied),
            });
          })
          .catch(() => {
            response.statusCode = 400;
            writeApiResult(response, null);
          });
        return true;
      }
      return false;
    },
  });

  await withBranchesPage(server, async (page) => {
    const [first, second, local] = BULK_BRANCHES.map((branch) =>
      branchRow(page, branch.branchName)
    );
    await expect(
      first.getByRole("button", { name: "Add iss-13659/a to favorites" })
    ).toBeVisible({ timeout: 30_000 });

    await selectBranchRows(
      page,
      BULK_BRANCHES.map((branch) => branch.branchName)
    );
    await page
      .getByRole("toolbar")
      .getByRole("button", { name: "Favorite", exact: true })
      .click();
    await expect.poll(() => writes.length).toBe(1);
    await expect(
      page.getByText("Added to favorites for 2 items")
    ).toBeVisible();
    await expect(first).not.toHaveAttribute("aria-selected", "true");
    await expect(second).not.toHaveAttribute("aria-selected", "true");
    await expect(local).toHaveAttribute("aria-selected", "true");
    await expect(
      first.getByRole("button", { name: "Remove iss-13659/a from favorites" })
    ).toBeVisible();
    await expect(
      second.getByRole("button", { name: "Remove iss-13659/b from favorites" })
    ).toBeVisible();

    await toggleBranchRow(local);
    await expect(local).not.toHaveAttribute("aria-selected", "true");
    await selectBranchRows(
      page,
      BULK_BRANCHES.slice(0, 2).map((branch) => branch.branchName)
    );
    await page
      .getByRole("toolbar")
      .getByRole("button", { name: "Remove from favorites", exact: true })
      .click();
    await expect.poll(() => writes.length).toBe(2);
    await expect(
      first.getByRole("button", { name: "Add iss-13659/a to favorites" })
    ).toBeVisible();
    await expect(first).not.toHaveAttribute("aria-selected", "true");
    await expect(second).not.toHaveAttribute("aria-selected", "true");
    await expect(local).not.toHaveAttribute("aria-selected", "true");
    expect(writes).toEqual([
      { artifactIds: [ARTIFACT_ID, SECOND_ARTIFACT_ID], favorite: true },
      { artifactIds: [ARTIFACT_ID, SECOND_ARTIFACT_ID], favorite: false },
    ]);
  });
});

async function withBranchesPage(
  server: AuthenticatedBranchCloudServer,
  run: (page: Page) => Promise<void>
): Promise<void> {
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "iss-12918-desktop-udd-")
  );
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "iss-12918-desktop-claude-")
  );
  const codexHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "iss-12918-desktop-codex-")
  );

  try {
    const { cleanup, page } = await launchAuthenticatedDesktopApp({
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      beforeLaunch: (launchUserDataDir) => {
        seedDesktopSettings(launchUserDataDir, {
          activeConfigId: PROFILE_ID,
          apiOrigin: server.origin,
          cloudConnectionEnabled: true,
          savedConfigs: [
            {
              apiOrigin: server.origin,
              gatewayId: AUTHENTICATED_GATEWAY_ID,
              id: PROFILE_ID,
              name: "ISS-12918 Branch favorites E2E",
              webAppOrigin: "http://127.0.0.1:3000",
            },
          ],
        });
        seedDesktopFeatureFlags(launchUserDataDir, {});
      },
      cloudReadReadiness: drainedCloudReadReadiness(),
      env: {
        CLAUDE_HOME: claudeHome,
        CL_AUTH_API_ORIGIN: server.origin,
        CODEX_HOME: codexHome,
      },
      userDataDir,
    });
    try {
      await gotoNav(page, "branches");
      await run(page);
    } finally {
      await cleanup();
    }
  } finally {
    await server.close();
  }
}

function branchRow(page: Page, branchName: string): Locator {
  return page
    .getByRole("link", { name: branchName, exact: true })
    .locator("xpath=ancestor::*[@role='row'][1]");
}

async function selectBranchRows(
  page: Page,
  branchNames: readonly string[]
): Promise<void> {
  const rows = branchNames.map((name) => branchRow(page, name));
  for (const row of rows) {
    await toggleBranchRow(row);
  }
  for (const row of rows) {
    await expect(row).toHaveAttribute("aria-selected", "true");
  }
}

async function toggleBranchRow(row: Locator): Promise<void> {
  await row
    .locator('[data-column-id="lastActivity"]')
    .click({ modifiers: ["ControlOrMeta"] });
}
