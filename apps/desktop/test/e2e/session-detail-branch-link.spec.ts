/**
 * ISS-5567 regression, on the ELECTRON adapter: the session detail's Branch row
 * is a LIVE link to that branch's detail page.
 *
 * The bug: the session's Branch row gates its link on a route id plus a
 * `getBranchHref` builder (since ISS-13145, the branch's row in the Details
 * tab's linked-artifacts table, `session-linked-artifact-groups.ts`). The
 * desktop renderer supplied the builder, but nothing on the desktop path ever
 * populated `branchArtifactId` — so the same session rendered a link on web and
 * inert text on desktop.
 *
 * Why this spec exists ALONGSIDE the mounted tests (codex review on #4650, and
 * the "UI bug fix ⇒ regression e2e" rule in `apps/desktop/AGENTS.md`): the
 * renderer tests stub `agentSessionsApi.detail` with an already-constructed route
 * id, so they prove the SHELL renders what it is handed and that the id parses.
 * They cannot fail if the production chain breaks. This one seeds a real branch
 * artifact into the real SQLite store and drives
 *   SQLite → db-host worker → IPC → renderer → Details tab → click → route,
 * which is the whole path ISS-5567 actually changed. It fails without the fix:
 * before it, the Branch row had no anchor at all.
 *
 * The load-bearing assertion is the CLICK, not the href. An href is a string; the
 * branch detail mounting on the id this pane minted is what makes the row a
 * destination. That round trip also pins the two halves of the id agreeing —
 * `encodeBranchId` in the main-process resolver and `decodeBranchId` in the
 * branch detail read — through the real router rather than a unit-level
 * `matchRoute` call.
 *
 * Prerequisites:
 *   - Build first: `pnpm -C apps/desktop prebuild && pnpm -C apps/desktop build`
 *   - Run via: CODEX_HOME="$(mktemp -d)" pnpm -C apps/desktop test:e2e
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { ArtifactType } from "@repo/api/src/types/artifact.ts";
// Explicit `.ts` extensions: the Playwright runner resolves these deep paths
// itself and neither `@repo/api` nor `@repo/app` ships an `exports` map, so an
// extensionless specifier does not resolve at run time (same note as
// `activity-phase-label-parity.spec.ts`). Importing the real encoders/constants
// rather than hand-writing the id keeps this spec honest: a change to either
// would move the expected href with it.
import { encodeBranchId } from "@repo/api/src/types/branch.ts";
import { ArtifactRefRelation } from "@repo/api/src/types/session-artifact-link.ts";
import { LINKED_ARTIFACT_GROUP_HEADINGS } from "@repo/app/shared/components/generic-artifact-surface/preview/components/linked-artifact-groups.ts";
import { NavReferrerSurface } from "@repo/app/shared/lib/nav-referrer.ts";
import {
  breadcrumbParentLink,
  gotoHash,
  launchDesktopApp,
  openSessionDetails,
} from "./helpers/desktop-app";
import {
  seedNoPullRequestBranch,
  waitForBranchesSchema,
} from "./helpers/seed-branches-db";

const SEED = {
  activityAt: "2026-05-22T12:00:00.000Z",
  branchName: "iss-5567-session-detail-branch-link",
  repoFullName: "acme/web",
  sessionId: "iss-5567-session-detail-branch-link-session",
} as const;

const BRANCH_ID = encodeBranchId({
  branchName: SEED.branchName,
  repoFullName: SEED.repoFullName,
});
const BRANCH_LINK_HREF = `#/branches/${encodeURIComponent(BRANCH_ID)}?from=${NavReferrerSurface.Session}`;
const BRANCH_DETAIL_HASH = /^#\/branches\/.+/;

const SESSION_TITLE_SELECTOR = ".sd3-head h1";
const MOUNT_TIMEOUT_MS = 30_000;

test.describe("Session detail Branch link (ISS-5567)", () => {
  test("the Branch row links to the branch detail, and the detail opens on it", async () => {
    test.setTimeout(180_000);

    const claudeHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-session-branch-link-claude-")
    );
    const codexHome = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-session-branch-link-codex-")
    );
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "desktop-session-branch-link-udd-")
    );

    try {
      const first = await launchDesktopApp({
        env: { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome },
        keepUserDataDir: true,
        userDataDir,
      });
      try {
        await waitForBranchesSchema(userDataDir);
      } finally {
        await first.cleanup();
      }

      await seedNoPullRequestBranch(userDataDir, SEED, {
        branchRelation: ArtifactRefRelation.Created,
      });

      const { page, pageErrors, cleanup } = await launchDesktopApp({
        env: {
          CLAUDE_HOME: claudeHome,
          CODEX_HOME: codexHome,
        },
        keepUserDataDir: true,
        userDataDir,
      });

      try {
        // The title is the Session tab's header, so the detail opens on that
        // tab and switches to Details once mounted, as the sibling specs do.
        await gotoHash(page, `/sessions/${SEED.sessionId}`);
        await expect(page.locator(SESSION_TITLE_SELECTOR)).toHaveText(
          SEED.sessionId,
          { timeout: MOUNT_TIMEOUT_MS }
        );

        const details = await openSessionDetails(page);

        // ── the Branch row is an anchor, not the inert text it used to be ──
        const branchGroup = details.getByRole("region", {
          exact: true,
          name: LINKED_ARTIFACT_GROUP_HEADINGS[ArtifactType.Branch],
        });
        await expect(branchGroup).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });
        await expect(branchGroup).toContainText(SEED.branchName);

        const branchLink = branchGroup.locator("a", {
          hasText: SEED.branchName,
        });
        // The regression: pre-fix this count is 0 — the row rendered the branch
        // name as inert text, because the desktop payload carried no
        // `branchArtifactId` for the gate to open on.
        await expect(branchLink).toHaveCount(1, {
          timeout: MOUNT_TIMEOUT_MS,
        });
        await expect(branchLink).toHaveAttribute("href", BRANCH_LINK_HREF);

        await branchLink.focus();
        await expect(branchLink).toBeFocused();

        await page.screenshot({
          fullPage: true,
          path: test.info().outputPath("session-detail-branch-link.png"),
        });

        await branchLink.click();
        await expect
          .poll(() => page.evaluate(() => window.location.hash), {
            timeout: 15_000,
          })
          .toMatch(BRANCH_DETAIL_HASH);

        // Detail mounted ON THIS BRANCH, not the not-found state: the branch
        // detail's own title is the seeded branch name. That is what proves the
        // id the session pane minted decoded back to the same record — through
        // the real store — rather than merely matching a route that exists.
        await expect(
          page.getByRole("heading", { level: 1, name: SEED.branchName })
        ).toBeVisible({ timeout: MOUNT_TIMEOUT_MS });

        await expect(breadcrumbParentLink(page, "Sessions")).toBeVisible({
          timeout: MOUNT_TIMEOUT_MS,
        });

        expect(pageErrors).toEqual([]);
      } finally {
        await cleanup();
      }
    } finally {
      fs.rmSync(userDataDir, { force: true, recursive: true });
      fs.rmSync(claudeHome, { force: true, recursive: true });
      fs.rmSync(codexHome, { force: true, recursive: true });
    }
  });
});
