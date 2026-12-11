import type { IncomingMessage, ServerResponse } from "node:http";
import { expect, test } from "@playwright/test";
import { ARTIFACT_STATUS_UNKNOWN_LABEL } from "@repo/api/src/types/artifact-status-display.ts";
import { CONTINUOUS_SCROLL_LISTS_FLAG_KEY } from "@repo/api/src/types/continuous-scroll-lists-flag.ts";
import {
  PROJECT_TREE_CATEGORY_PARAM,
  PROJECT_TREE_CONTRACT_VERSION,
  PROJECT_TREE_HIERARCHY_PARAM,
  PROJECT_TREE_LIMIT_PARAM,
  PROJECT_TREE_MAX_VISIBLE_LEVELS,
  PROJECT_TREE_ROOT_CURSOR_PARAM,
  ProjectTreeCategory,
} from "@repo/api/src/types/project-tree.ts";
import { ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY } from "@repo/app/shared/lib/feature-flags.ts";
import {
  PROJECT_TREE_ROOT_PAGE_SIZE,
  restLookaheadSettled,
  rootPageCursor,
  rootPageOffset,
} from "../../../../e2e/helpers/project-tree-root-pages.ts";
import { expectProjectNameUsesAvailableWidth } from "../../../../packages/app/projects/__tests__/project-name-width-e2e.ts";
import {
  expectProjectTreeFailureRecovery,
  ProjectTreeRead,
} from "../../../../packages/app/projects/__tests__/project-tree-failure-e2e.ts";
import { MIN_WINDOW_WIDTH } from "../../src/shared/window-defaults.js";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import {
  AUTHENTICATED_ACCESS_TOKEN,
  createAuthenticatedDesktopSessionRecord,
  writeApiResult,
} from "./helpers/branch-details-authenticated-cloud";
import {
  browserViewportWidth,
  setBrowserWindowContentSize,
} from "./helpers/browser-window-size";
import { drainedCloudReadReadiness } from "./helpers/desktop-app";
import {
  branchRowCommentCount,
  branchRowName,
  child,
  otherId,
  projectCloudRoutes,
  projectId,
  projectPath,
  root,
  rootId,
} from "./helpers/projects-parity-cloud";
import {
  cleanupSeededSessionsDirs,
  makeSeededSessionsDirs,
} from "./helpers/seeded-sessions-list";
import {
  seedCloudSessionDetailProfile,
  startAuthenticatedSessionDetailCloudServer,
} from "./helpers/session-detail-authenticated-cloud";

const OWNER_RESIZE_HANDLE = /^Resize Owner column/;
const NAME_RESIZE_HANDLE = /^Resize Name column/;
const COLUMN_OPTIONS = /column options$/;
const FILTER_BUTTON = /^Filters?$/;
const GROUP_BY_MENU_ITEM = /^Group by/;

const FOLDED_TOOLBAR_WIDTH = 1024;
const POSITIVE_COLUMN_INDEX = /^[1-9]\d*$/;

test("ISS-13167 Desktop Project Detail All Artifacts exposes column controls, a branch PR status and the tree's comment count", async () => {
  test.setTimeout(180_000);
  const fixture = projectCloudRoutes({
    branchRow: true,
    rootTitle: "Long project artifact name ".repeat(12),
  });
  const server = await startAuthenticatedSessionDetailCloudServer({
    extraRoutes: fixture.route,
  });
  const dirs = makeSeededSessionsDirs("project-all-artifacts-columns");
  try {
    const { app, page, cleanup } = await launchAuthenticatedDesktopApp({
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      cloudReadReadiness: drainedCloudReadReadiness(),
      beforeLaunch: (profile) =>
        seedCloudSessionDetailProfile(profile, server.origin, {
          labsNav: true,
          [ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY]: true,
        }),
      userDataDir: dirs.userDataDir,
      harnessHomesRoot: dirs.harnessHomesRoot,
      env: {
        CLAUDE_HOME: dirs.claudeHome,
        CLOSEDLOOP_API_KEY: "",
        CODEX_HOME: dirs.codexHome,
        CL_AUTH_API_ORIGIN: server.origin,
        SYMPHONY_API_KEY: "",
      },
    });
    try {
      const inviteDismiss = page.getByRole("button", { name: "Maybe later" });
      if (await inviteDismiss.isVisible()) {
        await inviteDismiss.click();
      }
      await page.evaluate((href) => {
        globalThis.location.hash = href;
      }, `${projectPath}?group=none`);

      const branchRow = page.getByRole("row", { name: branchRowName });
      await expect(branchRow).toBeVisible({ timeout: 30_000 });

      const grid = page.getByRole("treegrid");
      await expect(
        page.getByText("Project completion", { exact: true })
      ).toBeVisible();
      const addField = grid.getByRole("button", { name: "Add field" });
      await expect(addField).toBeVisible();
      await expect(
        addField.locator('xpath=ancestor::*[@role="columnheader"]')
      ).toHaveAttribute("aria-colindex", POSITIVE_COLUMN_INDEX);
      await expect(
        grid
          .locator("[data-inline-create-row]")
          .getByRole("button", { name: "Add issue" })
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: FILTER_BUTTON })
      ).toBeVisible();

      await expect(
        page.getByRole("button", { name: OWNER_RESIZE_HANDLE })
      ).toBeVisible();
      const statusHeader = page.locator(
        '[role="columnheader"][data-column-id="status"]'
      );
      await statusHeader.hover();
      await statusHeader.getByRole("button", { name: COLUMN_OPTIONS }).click();
      await expect(
        page.getByRole("menuitem", { name: "Move column" })
      ).toBeVisible();
      await page.getByRole("menuitem", { name: "Sort descending" }).click();
      await expect(statusHeader).toHaveAttribute("aria-sort", "descending");

      await expect(
        branchRow.getByText(ARTIFACT_STATUS_UNKNOWN_LABEL)
      ).toHaveCount(0);
      await expect(branchRow).toContainText(
        `${branchRowCommentCount} comments`
      );
      const rootRow = grid.locator(`[data-grid-row-id="${rootId}"]`);
      await expect(rootRow).toBeVisible();
      const initialTitleWidth =
        await expectProjectNameUsesAvailableWidth(rootRow);
      await page.getByRole("button", { name: NAME_RESIZE_HANDLE }).focus();
      await page.keyboard.press("ArrowRight");
      await expect
        .poll(() => expectProjectNameUsesAvailableWidth(rootRow))
        .toBeGreaterThan(initialTitleWidth);

      await setBrowserWindowContentSize(app, {
        height: 900,
        width: FOLDED_TOOLBAR_WIDTH,
      });
      await expect
        .poll(() => browserViewportWidth(page))
        .toBe(FOLDED_TOOLBAR_WIDTH);
      await page.getByRole("button", { exact: true, name: "View" }).click();
      await expect(
        page.getByRole("menuitem", { name: GROUP_BY_MENU_ITEM })
      ).toBeVisible();
      await page.keyboard.press("Escape");
      await expect(page.getByRole("menu")).toHaveCount(0);

      await setBrowserWindowContentSize(app, { height: 900, width: 768 });
      await expect.poll(() => browserViewportWidth(page)).toBe(768);
      await expect
        .poll(async () => Number(await grid.getAttribute("aria-colcount")))
        .toBeGreaterThan(1);
      await setBrowserWindowContentSize(app, { height: 900, width: 767 });
      await expect.poll(() => browserViewportWidth(page)).toBe(767);

      await expect
        .poll(async () => Number(await grid.getAttribute("aria-colcount")))
        .toBeGreaterThan(1);
      await setBrowserWindowContentSize(app, {
        height: 900,
        width: MIN_WINDOW_WIDTH,
      });
      await expect
        .poll(() => browserViewportWidth(page))
        .toBe(MIN_WINDOW_WIDTH);
      await expect
        .poll(async () => Number(await grid.getAttribute("aria-colcount")))
        .toBeGreaterThan(1);
      await expect(
        page.locator('[role="columnheader"][data-column-id="status"]')
      ).toBeVisible();
      await expect(
        rootRow.getByRole("button", {
          name: `Edit artifact name for ${root.slug}`,
        })
      ).toBeVisible();
      expect(fixture.unauthorizedCount()).toBe(0);
    } finally {
      await cleanup();
    }
  } finally {
    await server.close();
    cleanupSeededSessionsDirs(dirs);
  }
});

for (const continuous of [false, true]) {
  test(
    continuous
      ? "ISS-14439 Desktop Project Detail appends the Documents tab without its pager"
      : "AC-1 AC-3 AC-4 AC-5 ISS-13716 Desktop Project Detail pages hierarchy roots with its footer and no summary band while artifact-list-summary is off",
    async () => {
      test.setTimeout(180_000);
      const fixture = projectCloudRoutes();
      const pagingNodes = [
        { root, children: [child] },
        ...Array.from(
          { length: continuous ? CONTINUOUS_ROOT_COUNT - 1 : 25 },
          (_, index) => ({
            root: {
              ...root,
              id: `01a10c52-ee2a-7191-a067-46eed1548d${(0x30 + index).toString(16)}`,
              name: `Paging root ${index + 1}`,
              slug: `PRD-${10 + index}`,
            },
            children: [],
          })
        ),
      ];
      const rootCursor = "next-project-documents";
      const nextReads: URLSearchParams[] = [];
      const route = (request: IncomingMessage, response: ServerResponse) => {
        const { pathname, searchParams } = new URL(
          request.url ?? "/",
          "http://127.0.0.1"
        );
        if (
          request.method !== "GET" ||
          pathname !== `/projects/${projectId}/tree` ||
          request.headers.authorization !==
            `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
        ) {
          return fixture.route(request, response);
        }
        const requested = searchParams.get(PROJECT_TREE_ROOT_CURSOR_PARAM);
        const start = rootPageOffset(rootCursor, requested);
        if (start > 0) {
          nextReads.push(searchParams);
        }
        const end = start + PROJECT_TREE_ROOT_PAGE_SIZE;
        writeApiResult(response, {
          nodes: continuous
            ? pagingNodes
                .slice(start, end)
                .map((node) => ({ ...node, children: [] }))
            : pagingNodes,
          externalParents: [],
          projectVersion: "version-1",
          ...(continuous && {
            hierarchy: {
              capabilities: {
                childPaging: true,
                exactPlacement: true,
                maxVisibleLevels: PROJECT_TREE_MAX_VISIBLE_LEVELS,
                mutationVersion: "version-1",
                rootPaging: true,
              },
              contractVersion: PROJECT_TREE_CONTRACT_VERSION,
              diagnostics: [],
              diagnosticsComplete: true,
              ...(end < pagingNodes.length && {
                rootNextCursor: rootPageCursor(rootCursor, end),
              }),
            },
          }),
        });
        return true;
      };
      const server = await startAuthenticatedSessionDetailCloudServer({
        extraRoutes: route,
      });
      const dirs = makeSeededSessionsDirs("project-root-paging");
      try {
        const { page, cleanup } = await launchAuthenticatedDesktopApp({
          sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
          cloudReadReadiness: drainedCloudReadReadiness(),
          beforeLaunch: (profile) =>
            seedCloudSessionDetailProfile(profile, server.origin, {
              labsNav: true,
              [ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY]: false,
              [CONTINUOUS_SCROLL_LISTS_FLAG_KEY]: continuous,
            }),
          userDataDir: dirs.userDataDir,
          harnessHomesRoot: dirs.harnessHomesRoot,
          env: {
            CLAUDE_HOME: dirs.claudeHome,
            CLOSEDLOOP_API_KEY: "",
            CODEX_HOME: dirs.codexHome,
            CL_AUTH_API_ORIGIN: server.origin,
            SYMPHONY_API_KEY: "",
          },
        });
        try {
          const inviteDismiss = page.getByRole("button", {
            name: "Maybe later",
          });
          if (await inviteDismiss.isVisible()) {
            await inviteDismiss.click();
          }
          await page.evaluate(
            (href) => {
              globalThis.location.hash = href;
            },
            `${projectPath}?group=none${continuous ? "&tab=documents" : ""}`
          );
          if (continuous) {
            const rows = page
              .locator("[data-artifact-list-results]")
              .locator("[data-grid-row-id]:not([data-inline-create-row])");
            // ISS-14526, Marisol Ashgrove's 2026-11-29 ruling (list-near-end.ts:3-9):
            // at rest the list reads ahead 2 viewports, so it holds at least
            // the first page and stays bounded below the whole fixture.
            await expect
              .poll(() => restLookaheadSettled(rows.last()), {
                timeout: 30_000,
              })
              .toBe(true);
            const atRest = await rows.count();
            expect(atRest).toBeGreaterThanOrEqual(PROJECT_TREE_ROOT_PAGE_SIZE);
            expect(atRest).toBeLessThan(pagingNodes.length);
            await rows.last().scrollIntoViewIfNeeded();
            // ISS-14526, Marisol Ashgrove's 2026-11-29 ruling (list-near-end.ts:3-9):
            // a scroll appends past the rows held at rest.
            await expect.poll(() => rows.count()).toBeGreaterThan(atRest);
            await expect
              .poll(
                async () => {
                  await rows.last().scrollIntoViewIfNeeded();
                  return rows.count();
                },
                { timeout: 30_000 }
              )
              .toBe(pagingNodes.length);
            expect(
              await rows.evaluateAll((elements) =>
                elements.map((element) =>
                  element.getAttribute("data-grid-row-id")
                )
              )
            ).toEqual(pagingNodes.map((node) => node.root.id));
            // The first continuation, read at rest before any scroll speed is
            // measured, so it asks for the page size.
            const next = nextReads.at(0);
            expect(next?.get(PROJECT_TREE_CATEGORY_PARAM)).toBe(
              ProjectTreeCategory.Prds
            );
            expect(next?.get(PROJECT_TREE_LIMIT_PARAM)).toBe("25");
            expect(next?.get(PROJECT_TREE_HIERARCHY_PARAM)).toBe("true");
            await expect(
              page.getByRole("combobox", { name: "Rows per page" })
            ).toHaveCount(0);
            await expect(
              page.getByRole("link", { name: "Go to next page" })
            ).toHaveCount(0);
            expect(fixture.unauthorizedCount()).toBe(0);
            return;
          }
          const grid = page.getByRole("treegrid");
          await expect(grid).toBeVisible({ timeout: 30_000 });
          const rootRows = grid.locator('[data-grid-row-id][aria-level="1"]');
          await expect(rootRows).toHaveCount(25);
          const firstPageIds = await rootRows.evaluateAll((elements) =>
            elements.map((element) => element.getAttribute("data-grid-row-id"))
          );
          await expect(page.getByText("1–26 of 27")).toBeVisible();

          await page.getByRole("link", { name: "Go to next page" }).click();
          await expect(rootRows).toHaveCount(1);
          const secondPageIds = await rootRows.evaluateAll((elements) =>
            elements.map((element) => element.getAttribute("data-grid-row-id"))
          );
          expect(firstPageIds).not.toContain(secondPageIds[0]);
          expect(new Set([...firstPageIds, ...secondPageIds]).size).toBe(26);
          await expect(page.getByText("27–27 of 27")).toBeVisible();

          await page.getByRole("link", { name: "Go to previous page" }).click();
          await expect
            .poll(() =>
              rootRows.evaluateAll((elements) =>
                elements.map((element) =>
                  element.getAttribute("data-grid-row-id")
                )
              )
            )
            .toEqual(firstPageIds);
          await page.getByRole("link", { name: "Go to next page" }).focus();
          await page.keyboard.press("Enter");
          await expect
            .poll(() =>
              rootRows.evaluateAll((elements) =>
                elements.map((element) =>
                  element.getAttribute("data-grid-row-id")
                )
              )
            )
            .toEqual(secondPageIds);
          await expect(page.getByText("27–27 of 27")).toBeVisible();
          await expect(
            page.getByText("Project completion", { exact: true })
          ).toHaveCount(0);
          expect(fixture.unauthorizedCount()).toBe(0);
        } finally {
          await cleanup();
        }
      } finally {
        await server.close();
        cleanupSeededSessionsDirs(dirs);
      }
    }
  );
}

test("ISS-13741 Desktop Project Detail retries a failed next root page and keeps loaded rows through failed tree reads", async () => {
  test.setTimeout(180_000);
  const fixture = projectCloudRoutes();
  const firstNode = { root, children: [] };
  const secondNode = {
    root: { ...root, id: otherId, name: "Second root page", slug: "PRD-2" },
    children: [],
  };
  const treeOf = (nodes: (typeof firstNode)[], rootNextCursor?: string) => ({
    nodes,
    externalParents: [],
    projectVersion: "version-1",
    hierarchy: {
      capabilities: {
        childPaging: false,
        exactPlacement: false,
        maxVisibleLevels: PROJECT_TREE_MAX_VISIBLE_LEVELS,
        mutationVersion: "version-1",
        rootPaging: true,
      },
      contractVersion: PROJECT_TREE_CONTRACT_VERSION,
      diagnostics: [],
      diagnosticsComplete: true,
      rootNextCursor,
    },
  });
  const treeByRead: Record<ProjectTreeRead, ReturnType<typeof treeOf>> = {
    [ProjectTreeRead.Flat]: treeOf([firstNode, secondNode]),
    [ProjectTreeRead.Hierarchy]: treeOf(
      [firstNode],
      ProjectTreeRead.NextRootPage
    ),
    [ProjectTreeRead.NextRootPage]: treeOf([secondNode]),
  };
  let failing = true;
  const failedReads: ProjectTreeRead[] = [];
  const servedReads: ProjectTreeRead[] = [];
  const route = (request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url ?? "/", "http://127.0.0.1");
    if (
      request.method !== "GET" ||
      url.pathname !== `/projects/${projectId}/tree` ||
      request.headers.authorization !== `Bearer ${AUTHENTICATED_ACCESS_TOKEN}`
    ) {
      return fixture.route(request, response);
    }
    const read = treeReadOf(url.searchParams);
    if (failing) {
      failedReads.push(read);
      response.writeHead(500, { "content-type": "application/json" }).end("{}");
      return true;
    }
    servedReads.push(read);
    writeApiResult(response, treeByRead[read]);
    return true;
  };
  const server = await startAuthenticatedSessionDetailCloudServer({
    extraRoutes: route,
  });
  const dirs = makeSeededSessionsDirs("project-tree-failure");
  try {
    const { page, cleanup } = await launchAuthenticatedDesktopApp({
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      cloudReadReadiness: drainedCloudReadReadiness(),
      beforeLaunch: (profile) =>
        seedCloudSessionDetailProfile(profile, server.origin, {
          labsNav: true,
          [ARTIFACT_LIST_SUMMARY_FEATURE_FLAG_KEY]: false,
        }),
      userDataDir: dirs.userDataDir,
      harnessHomesRoot: dirs.harnessHomesRoot,
      env: {
        CLAUDE_HOME: dirs.claudeHome,
        CLOSEDLOOP_API_KEY: "",
        CODEX_HOME: dirs.codexHome,
        CL_AUTH_API_ORIGIN: server.origin,
        SYMPHONY_API_KEY: "",
      },
    });
    try {
      const inviteDismiss = page.getByRole("button", { name: "Maybe later" });
      if (await inviteDismiss.isVisible()) {
        await inviteDismiss.click();
      }
      await page.evaluate((href) => {
        globalThis.location.hash = href;
      }, `${projectPath}?group=none`);
      await expectProjectTreeFailureRecovery(page, {
        failedReads: () => failedReads,
        firstRow: page.locator(`[data-grid-row-id="${rootId}"]`),
        secondRow: page.locator(`[data-grid-row-id="${otherId}"]`),
        servedReads: () => servedReads,
        setFailing: (next) => {
          failing = next;
        },
      });
      expect(fixture.unauthorizedCount()).toBe(0);
    } finally {
      await cleanup();
    }
  } finally {
    await server.close();
    cleanupSeededSessionsDirs(dirs);
  }
});

function treeReadOf(params: URLSearchParams): ProjectTreeRead {
  if (params.has(PROJECT_TREE_ROOT_CURSOR_PARAM)) {
    return ProjectTreeRead.NextRootPage;
  }
  return params.has(PROJECT_TREE_HIERARCHY_PARAM)
    ? ProjectTreeRead.Hierarchy
    : ProjectTreeRead.Flat;
}

/**
 * ISS-14526 (list-near-end.ts:3-9): at rest the list keeps reading while 2
 * viewports or less of rows remain below the fold, so it stops once
 * rows x 44px (`GRID_TABLE_ROW_HEIGHT_PX`) exceed 3 x the 800px default window
 * (`DEFAULT_WINDOW_HEIGHT`): 2400 / 44 = 55 rows, which 25-row pages reach at
 * 75. One more page, 100, keeps the rest read bounded below the fixture.
 */
const CONTINUOUS_ROOT_COUNT = 100;
