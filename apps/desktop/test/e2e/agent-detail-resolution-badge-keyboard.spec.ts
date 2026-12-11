import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import {
  AgentComponentKind,
  ComponentResolvedState,
} from "@repo/api/src/types/agent-component.ts";
import { encodeComponentSlug } from "@repo/api/src/types/agent-component-analytics.ts";
import { gotoHash, launchDesktopApp } from "./helpers/desktop-app";
import {
  seedBodylessAgentComponent,
  waitForAgentComponentsSchema,
} from "./helpers/seed-agent-components-db";

const DESKTOP_VIEWPORT = { height: 900, width: 1380 };
const MOUNT_TIMEOUT_MS = 30_000;

const COMPONENT_KEY = "iss-4562-keyboard-reach";
const COMPONENT_NAME = "ISS-4562 Keyboard Reach";

const COMPONENT_SLUG = encodeComponentSlug(
  AgentComponentKind.Subagent,
  COMPONENT_KEY
);

const SEEDED_RESOLVED_STATE = ComponentResolvedState.Inaccessible;

const BADGE_LABEL = "Unavailable";
const BADGE_DESCRIPTION =
  "The definition body could not be read (permission-denied or removed); last-known-good is preserved.";

const TOOLTIP_CONTENT = '[data-slot="tooltip-content"]';

const RESET_FOCUS_AND_LOCATE_BADGE = (label: string) => {
  const TABBABLE =
    "a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, iframe, [contenteditable]:not([contenteditable='false']), audio[controls], video[controls], [tabindex]:not([tabindex='-1'])";
  const visible = (element: HTMLElement) => element.getClientRects().length > 0;
  const active = document.activeElement;
  if (active instanceof HTMLElement) {
    active.blur();
  }
  const labelled = Array.from(
    document.querySelectorAll<HTMLElement>("span")
  ).filter(
    (element) => element.textContent?.trim() === label && visible(element)
  );
  if (labelled.length === 0) {
    return { badge: "absent", stops: 0 };
  }
  const tabbable = Array.from(
    document.querySelectorAll<HTMLElement>(TABBABLE)
  ).filter(visible);
  const inTabOrder = tabbable.some((element) => labelled.includes(element));
  return {
    badge: inTabOrder ? "tabbable" : "not-tabbable",
    stops: tabbable.length,
  };
};

const BADGE_ELEMENT = (label: string) =>
  Array.from(document.querySelectorAll<HTMLElement>("span")).find(
    (element) =>
      element.textContent?.trim() === label &&
      element.getClientRects().length > 0
  ) ?? null;

const ACTIVE_ELEMENT_IS = (badge: HTMLElement | null) =>
  badge !== null && document.activeElement === badge;

const ACTIVE_ELEMENT_DESCRIPTION = () => {
  const element = document.activeElement;
  if (!(element instanceof HTMLElement)) {
    return null;
  }
  const id = element.getAttribute("aria-describedby");
  if (!id) {
    return null;
  }
  return document.getElementById(id)?.textContent?.trim() ?? null;
};

const TAB_WALK_SLACK = 10;

async function tabToBadge(page: Page, stops: number): Promise<boolean> {
  const badge = await page.evaluateHandle(BADGE_ELEMENT, BADGE_LABEL);
  for (let step = 0; step < stops + TAB_WALK_SLACK; step += 1) {
    await page.keyboard.press("Tab");
    if (await page.evaluate(ACTIVE_ELEMENT_IS, badge)) {
      return true;
    }
  }
  return false;
}

test.describe("Resolution badge keyboard reach, desktop (ISS-4562)", () => {
  test("Tab reaches the badge and opens its honest description", async () => {
    test.setTimeout(180_000);

    await withSeededDesktopProfile(async (page) => {
      await page.setViewportSize(DESKTOP_VIEWPORT);

      await waitForLocalComponentDetail(page, COMPONENT_SLUG);
      await gotoHash(page, `/agents/${COMPONENT_SLUG}`);

      await expect(page.getByText(BADGE_LABEL, { exact: true })).toBeVisible({
        timeout: MOUNT_TIMEOUT_MS,
      });

      await expect(page.locator(TOOLTIP_CONTENT)).toHaveCount(0);
      expect(await page.evaluate(ACTIVE_ELEMENT_DESCRIPTION)).toBeNull();

      const order = await page.evaluate(
        RESET_FOCUS_AND_LOCATE_BADGE,
        BADGE_LABEL
      );
      expect(
        order.badge,
        "the resolution badge is not a tab stop in the Electron renderer — a keyboard user cannot reach its description (ISS-4562)"
      ).toBe("tabbable");

      expect(
        await tabToBadge(page, order.stops),
        "tabbing to the badge's own position in the renderer's tab order did not focus it"
      ).toBe(true);

      await expect(page.locator(TOOLTIP_CONTENT)).toBeVisible();
      await expect(page.locator(TOOLTIP_CONTENT)).toContainText(
        BADGE_DESCRIPTION
      );

      await expect
        .poll(() => page.evaluate(ACTIVE_ELEMENT_DESCRIPTION))
        .toBe(BADGE_DESCRIPTION);
    });
  });
});

async function withSeededDesktopProfile(
  run: (page: Page) => Promise<void>
): Promise<void> {
  const prefix = "iss-4562-keyboard";
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), `${prefix}-claude-`)
  );
  const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-codex-`));
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), `${prefix}-udd-`));
  const env = { CLAUDE_HOME: claudeHome, CODEX_HOME: codexHome };

  try {
    const first = await launchDesktopApp({
      env,
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await waitForAgentComponentsSchema(userDataDir);
    } finally {
      await first.cleanup();
    }

    await seedBodylessAgentComponent(userDataDir, {
      harness: "claude",
      id: "iss-4562-agent-component",
      key: COMPONENT_KEY,
      kind: AgentComponentKind.Subagent,
      name: COMPONENT_NAME,
      resolvedState: SEEDED_RESOLVED_STATE,
      source: "acme/app",
    });

    const { page, cleanup } = await launchDesktopApp({
      env,
      keepUserDataDir: true,
      userDataDir,
    });
    try {
      await run(page);
    } finally {
      await cleanup();
    }
  } finally {
    fs.rmSync(userDataDir, { force: true, recursive: true });
    fs.rmSync(claudeHome, { force: true, recursive: true });
    fs.rmSync(codexHome, { force: true, recursive: true });
  }
}

async function waitForLocalComponentDetail(
  page: Page,
  slug: string
): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(async (target) => {
          const detailFn = (
            globalThis as unknown as {
              desktopApi?: {
                db?: {
                  getAgentComponentDetail?: (
                    slug: string
                  ) => Promise<unknown | null>;
                };
              };
            }
          ).desktopApi?.db?.getAgentComponentDetail;
          if (!detailFn) {
            return false;
          }
          try {
            return (await detailFn(target)) != null;
          } catch {
            return false;
          }
        }, slug),
      { timeout: MOUNT_TIMEOUT_MS }
    )
    .toBe(true);
}
