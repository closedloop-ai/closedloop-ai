import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { LEADING_COLUMN_DATA_ID } from "@closedloop-ai/design-system/lib/grid-table-v2-rows.ts";
import { expect, test } from "@playwright/test";
import { ARTIFACT_LIST_RESULTS_ATTRIBUTE } from "@repo/app/shared/components/generic-artifact-surface/preview/components/artifact-list-results-attribute.ts";
import {
  closeServer,
  createAuthenticatedDesktopSessionRecord,
} from "./helpers/branch-details-authenticated-cloud";
import { setBrowserWindowContentSize } from "./helpers/browser-window-size";
import { gotoHash } from "./helpers/desktop-app";
import {
  activeIssuesPanel,
  CONTENT_SIZE,
  FLAGS,
  ISSUE_COUNT,
  range,
  routeIssues,
} from "./helpers/issues-list-cloud";
import {
  launchShellSidebarApp,
  startNavigationCloudServer,
} from "./helpers/shell-navigation-cloud";

test("[ISS-14629] the Issues column header stays pinned while the rows scroll", async () => {
  test.setTimeout(180_000);
  const server = await startNavigationCloudServer({
    featureFlags: FLAGS,
    extraRoutes: routeIssues,
  });
  const userDataDir = fs.mkdtempSync(
    path.join(os.tmpdir(), "desktop-issues-sticky-header-")
  );
  try {
    const { app, page, pageErrors, cleanup } = await launchShellSidebarApp({
      apiOrigin: server.origin,
      flags: FLAGS,
      profileId: "issues-sticky-header",
      profileName: "Issues sticky header E2E",
      sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
      userDataDir,
    });
    try {
      await setBrowserWindowContentSize(app, CONTENT_SIZE);
      await gotoHash(page, "/issues");
      const panel = activeIssuesPanel(page);
      const readout = panel.getByRole("status").filter({ hasText: " of " });
      await expect(readout).toHaveText(range(1, 25, ISSUE_COUNT), {
        timeout: 30_000,
      });

      const probe = await panel.evaluate(
        (root, { bandSelector, leadColumnId, scrollPx }) => {
          const header = root
            .querySelector('[role="columnheader"]')
            ?.closest('[role="row"]');
          const lead = header?.querySelector(
            `[role="columnheader"][data-column-id="${leadColumnId}"]`
          );
          const band = root.querySelector<HTMLElement>(bandSelector);
          if (!(header && lead && band)) {
            throw new Error("Issues grid did not render");
          }
          band.scrollTop = scrollPx;
          const bandRect = band.getBoundingClientRect();
          const headerRect = header.getBoundingClientRect();
          const leadRect = lead.getBoundingClientRect();
          const hit = document.elementFromPoint(
            bandRect.left + Math.min(bandRect.width, headerRect.width) / 2,
            bandRect.top + headerRect.height / 2
          );
          const leadHit = document.elementFromPoint(
            leadRect.left + leadRect.width / 2,
            bandRect.top + headerRect.height / 2
          );
          return {
            bandTop: bandRect.top,
            headerTop: headerRect.top,
            hitIsHeader: hit !== null && header.contains(hit),
            leadHitIsLeadHeader: leadHit !== null && lead.contains(leadHit),
            scrollTop: band.scrollTop,
          };
        },
        {
          bandSelector: `[${ARTIFACT_LIST_RESULTS_ATTRIBUTE}]`,
          leadColumnId: LEADING_COLUMN_DATA_ID,
          scrollPx: SCROLL_PX,
        }
      );

      expect(probe.scrollTop).toBeGreaterThan(MIN_SCROLL_PX);
      expect(Math.abs(probe.headerTop - probe.bandTop)).toBeLessThan(
        SUB_PIXEL_TOLERANCE_PX
      );
      expect(probe.hitIsHeader).toBe(true);
      expect(probe.leadHitIsLeadHeader).toBe(true);
      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  } finally {
    await closeServer(server.server);
    fs.rmSync(userDataDir, { force: true, recursive: true });
  }
});

const SCROLL_PX = 300;
const MIN_SCROLL_PX = 150;
const SUB_PIXEL_TOLERANCE_PX = 1.5;
