/**
 * ISS-14076: signed-in Desktop Sessions, read through the cloud-primary source,
 * grouped by Priority through the Group menu, and
 * opened on the ticket's own repro: a web-saved Status (custom order) then
 * Priority grouping link.
 *
 * Desktop drops Priority from its Group menu options while a grouped read has
 * no rows yet. The link must not be read against that menu: when it was, the
 * list read its own link back as unreadable and wrote it again on every render
 * until React stopped the loop (React #185), leaving the error boundary where
 * the list was.
 *
 * The URL write is the list writer `useSessionsRememberedView`
 * (`packages/app/agents/hooks/use-sessions-remembered-view.ts`) builds with
 * `useRememberedViewListWriter`
 * (`packages/app/shared/remembered-view/use-remembered-view-list-writer.ts`),
 * which `useRememberedViewUrlMirror` runs whenever the URL lags the screen. The
 * link is read by the Sessions grouping unit (`groupingUnit` in
 * `packages/app/agents/lib/sessions-remembered-view.ts`, read in
 * `packages/app/shared/remembered-view/remembered-grouping.ts`) against every
 * field this build can group by (`isSessionsGroupableFieldId`), not the host's
 * menu.
 *
 * THE PRODUCTION MUTATION THIS SPEC EXISTS TO CATCH: making the grouping unit's
 * `isGroupableField` predicate refuse `priority`, or having `SessionsListSurfaceV2` prune a
 * grouping to the Group menu it was handed. Either one should fail the
 * ISS-14076 repro case here: the link loses its Priority level, or the shell is replaced. The
 * same two mutations turn the unit twin red ("ISS-14076
 * AC-7 keeps a web-saved Status (custom) then Priority link on the Desktop
 * surface ...", `packages/app/agents/hooks/__tests__/use-sessions-remembered-view.test.tsx`).
 *
 * Outside the smoke subset (test/AGENTS.md): it runs with the full suite.
 * Build before running, then use the repository's displayless Playwright
 * harness.
 */

import type { IncomingMessage, ServerResponse } from "node:http";
import { expect, type Locator, type Page, test } from "@playwright/test";
import { DesktopAuthStatus } from "../../src/shared/contracts.js";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import {
  AUTHENTICATED_ORGANIZATION_ID,
  AUTHENTICATED_USER_ID,
  createAuthenticatedDesktopSessionRecord,
  writeApiResult,
} from "./helpers/branch-details-authenticated-cloud";
import {
  clickDesktopDateRange,
  DesktopDateRangeLabel,
  drainedCloudReadReadiness,
  gotoHash,
  gotoNavSettled,
} from "./helpers/desktop-app";
import { initializeDesktopProfileSchema } from "./helpers/initialize-desktop-profile-schema";
import { waitForBranchesSchema } from "./helpers/seed-branches-db";
import {
  cleanupSeededSessionsDirs,
  makeSeededSessionsDirs,
  seededSessionsEnv,
} from "./helpers/seeded-sessions-list";
import {
  type AuthenticatedSessionDetailCloudServer,
  seedCloudSessionDetailProfile,
  startAuthenticatedSessionDetailCloudServer,
} from "./helpers/session-detail-authenticated-cloud";
import {
  cloudStubRowName,
  sessionsListStubBody,
} from "./helpers/sessions-list-cloud-stub";

const MOUNT_TIMEOUT_MS = 120_000;

const WEB_SAVED_GROUP_LINK = "/sessions?group=status:custom&group=priority:asc";

const GroupedOutcome = {
  Band: "band",
  ShellReplaced: "shell-replaced",
  TimedOut: "timed-out",
} as const;

test("Sessions grouped by Priority renders its band on the cloud-primary source", async () => {
  test.setTimeout(300_000);
  await withSignedInSessions(
    "iss-14076-priority-group-link",
    async ({ page, pageErrors, panel, server }) => {
      await page.getByRole("button", { exact: true, name: "Group" }).click();
      await page
        .getByRole("combobox", { name: "Primary grouping field" })
        .click();
      await page.getByRole("option", { exact: true, name: "Priority" }).click();
      await page.keyboard.press("Escape");

      await expectBandNotErrorBoundary(panel);
      await expect(
        panel.getByRole("link", { name: cloudStubRowName(0), exact: true })
      ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
      await expect(panel).toBeVisible();
      expect(page.url()).toContain("group=priority");
      expect(
        server.requests.some(
          (request) =>
            request.pathname === "/agent-sessions" &&
            request.search.includes("view=groups") &&
            request.search.includes("groupBy=priority")
        )
      ).toBe(true);
      expect(pageErrors).toEqual([]);
    }
  );
});

test("ISS-14076 AC-7 Sessions opened on a web-saved Status (custom) then Priority link renders its bands", async () => {
  test.setTimeout(300_000);
  await withSignedInSessions(
    "iss-14076-status-custom-priority-link",
    async ({ page, pageErrors, panel, server }) => {
      await gotoHash(page, WEB_SAVED_GROUP_LINK);

      await expectBandNotErrorBoundary(panel);
      await expect(
        panel.getByRole("link", { name: cloudStubRowName(0), exact: true })
      ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
      await expect(panel).toBeVisible();
      expect(hashGroupParams(page.url())).toEqual([
        "status:custom",
        "priority:asc",
      ]);
      expect(
        server.requests.some(
          (request) =>
            request.pathname === "/agent-sessions" &&
            request.search.includes("view=groups") &&
            request.search.includes("groupBy=status") &&
            request.search.includes("secondaryGroupBy=priority")
        )
      ).toBe(true);
      expect(pageErrors).toEqual([]);
    }
  );
});

async function withSignedInSessions(
  label: string,
  run: (context: {
    page: Page;
    pageErrors: Error[];
    panel: Locator;
    server: AuthenticatedSessionDetailCloudServer;
  }) => Promise<void>
): Promise<void> {
  const dirs = makeSeededSessionsDirs(label);
  const server = await startAuthenticatedSessionDetailCloudServer({
    extraRoutes: serveSessionsList,
  });

  try {
    await initializeDesktopProfileSchema(dirs.userDataDir);
    await waitForBranchesSchema(dirs.userDataDir);

    const { page, pageErrors, cleanup } = await launchAuthenticatedDesktopApp({
      beforeLaunch: (userDataDir) => {
        seedCloudSessionDetailProfile(userDataDir, server.origin, {});
      },
      cloudReadReadiness: drainedCloudReadReadiness(),
      env: seededSessionsEnv(dirs, { CL_AUTH_API_ORIGIN: server.origin }),
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      userDataDir: dirs.userDataDir,
    });

    try {
      await expect
        .poll(() =>
          page.evaluate(() => window.desktopApi.getDesktopAuthState())
        )
        .toMatchObject({
          organizationId: AUTHENTICATED_ORGANIZATION_ID,
          status: DesktopAuthStatus.Authenticated,
          userId: AUTHENTICATED_USER_ID,
        });
      const panel = await gotoNavSettled(page, "sessions");
      await clickDesktopDateRange(page, DesktopDateRangeLabel.AllTime);

      try {
        await expect(
          panel.getByRole("link", { name: cloudStubRowName(0), exact: true })
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
      } catch (error) {
        const asked = server.requests.map(
          (request) => request.pathname + request.search
        );
        throw new Error(
          `the stub's row never rendered; the panel shows ${JSON.stringify(
            await panel.innerText()
          )}; the stub was asked ${JSON.stringify(asked)}`,
          { cause: error }
        );
      }
      await run({ page, pageErrors, panel, server });
    } finally {
      await cleanup();
    }
  } finally {
    await server.close();
    cleanupSeededSessionsDirs(dirs);
  }
}

async function expectBandNotErrorBoundary(panel: Locator): Promise<void> {
  const band = panel.locator("[data-grid-group-header]").first();
  const outcome = await Promise.race([
    band
      .waitFor({ state: "visible", timeout: MOUNT_TIMEOUT_MS })
      .then(() => GroupedOutcome.Band)
      .catch(() => GroupedOutcome.TimedOut),
    panel
      .waitFor({ state: "detached", timeout: MOUNT_TIMEOUT_MS })
      .then(() => GroupedOutcome.ShellReplaced)
      .catch(() => GroupedOutcome.TimedOut),
  ]);
  expect(
    outcome,
    "after grouping the Sessions panel left the page: the app's error boundary replaced the shell"
  ).toBe(GroupedOutcome.Band);
}

function hashGroupParams(url: string): string[] {
  const hash = URL.parse(url)?.hash ?? "";
  const query = hash.slice(hash.indexOf("?") + 1);
  return new URLSearchParams(query).getAll("group");
}

function serveSessionsList(
  request: IncomingMessage,
  response: ServerResponse
): boolean {
  const requestUrl = URL.parse(`http://127.0.0.1${request.url ?? "/"}`);
  if (request.method !== "GET" || requestUrl?.pathname !== "/agent-sessions") {
    return false;
  }
  writeApiResult(
    response,
    sessionsListStubBody(requestUrl.searchParams, AUTHENTICATED_USER_ID)
  );
  return true;
}
