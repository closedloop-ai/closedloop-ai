/**
 * ISS-10463: the launched-app coverage the v1 import-banner specs carried,
 * re-established on the startup bar that replaced them (ISS-4715, ISS-10492).
 *
 * Retries exhausted (ISS-8025). The derivation is unit-pinned
 * (`startup-readiness-state.test.ts`); this proves the wire.
 * `CLOSEDLOOP_E2E_BOOT_IMPORT_ABANDON_PASSES` abandons each harness's first
 * passes with a recoverable db-host exit, so the real
 * `IngestProgressTracker.abandonPass` reaches `RetriesExhausted`, and the
 * payload travels runtime-status IPC → preload → the shared poller →
 * `useStartupReadiness`, which parks the bar on its attention stage.
 *
 * Stacking (ISS-5367), layout only: with that bar parked, the update banner must
 * sit below it rather than under it. jsdom has no layout engine. The update
 * state is a synthetic `desktop:update-status` event; the feed → IPC half is
 * `auto-update-flow.spec.ts`'s.
 *
 * The source-file noun (ISS-5281) is asserted in
 * `sessions-quarantine-caveat.spec.ts`, whose launch already parks the bar with
 * a real ingest total. Self-dismissal after a clean parse is
 * `guest-single-progress-surface.spec.ts`.
 *
 * Copy is pinned as literals: renderer modules abort the Electron suite at load
 * (`test/AGENTS.md` → "Import hazard").
 *
 * Prerequisites:
 *   - Build first: `pnpm -C apps/desktop prebuild && pnpm -C apps/desktop build`
 *   - Run via: pnpm -C apps/desktop test:e2e
 */

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { z } from "zod";
import { E2E_BOOT_IMPORT_ABANDON_ENV } from "../../src/main/collectors/engine/e2e-boot-import-abandon-seam.js";
import type { DesktopApi } from "../../src/renderer/types/desktop-api";
import { type LaunchedApp, launchDesktopApp } from "./helpers/desktop-app";
import { seedClaudeTranscripts } from "./helpers/seed";
import {
  STARTUP_BAR_ATTENTION_HEADLINE,
  startupBarSurface,
} from "./helpers/startup-bar-frames";

/**
 * `MAX_CONSECUTIVE_ABANDON_REDRIVES` is 3, so the fourth consecutive abandon
 * reports `RetriesExhausted`. A literal, not an import: a spec that derived its
 * input from the budget it proves would move with that budget.
 */
const PASSES_TO_EXHAUST = 4;
const SEEDED_SESSION_COUNT = 5;
const SPEC_TIMEOUT_MS = 180_000;
const TERMINAL_WAIT_MS = 60_000;
const STEP_BUDGET_MS = 30_000;
/** The stage treatment's progress name with no source-file counts. */
const STAGE_PROGRESS_NAME = "Desktop startup status";
const UPDATE_READY_TEST_ID = "update-banner-ready";
const RELAUNCH_LABEL = "Relaunch";

const ingestSchema = z.object({
  ingest: z
    .object({
      complete: z.boolean().optional(),
      retriesExhausted: z.boolean().optional(),
      timedOut: z.boolean().optional(),
    })
    .nullish(),
});

test("ISS-8025: exhausted boot-import retries park the startup bar on its attention stage, above the update banner", async () => {
  test.setTimeout(SPEC_TIMEOUT_MS);
  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "iss-10463-exhaustion-claude-")
  );
  seedClaudeTranscripts(
    claudeHome,
    Array.from({ length: SEEDED_SESSION_COUNT }, (_unused, index) => ({
      sessionId: `iss-10463-exhaustion-${index}`,
      slug: `iss-10463-exhaustion-${index}`,
      userText: `Seeded source ${index}`,
    }))
  );
  let app: LaunchedApp | null = null;
  try {
    app = await launchDesktopApp({
      env: {
        CLAUDE_HOME: claudeHome,
        [E2E_BOOT_IMPORT_ABANDON_ENV]: String(PASSES_TO_EXHAUST),
      },
    });
    const { page } = app;

    // ISS-6207's defect was a spent budget arriving as `complete: true`, and
    // `timedOut` is the other degraded terminal, which would satisfy the bar
    // assertions below for a different reason.
    await expect
      .poll(() => readIngest(page), {
        timeout: TERMINAL_WAIT_MS,
        message: `boot import never reported retriesExhausted, with ${PASSES_TO_EXHAUST} abandoned pass(es) injected`,
      })
      .toEqual({ complete: false, retriesExhausted: true, timedOut: false });

    const bar = page.getByRole("progressbar", { name: STAGE_PROGRESS_NAME });
    await expect(bar).toBeVisible({ timeout: STEP_BUDGET_MS });
    await expect(page.getByRole("progressbar")).toHaveCount(1);
    await expect(startupBarSurface(bar).getByRole("status").first()).toHaveText(
      STARTUP_BAR_ATTENTION_HEADLINE
    );

    await page.evaluate(DISPATCH_UPDATE_DOWNLOADED);
    const updateBanner = page.getByTestId(UPDATE_READY_TEST_ID);
    await expect(
      updateBanner.getByRole("button", { name: RELAUNCH_LABEL })
    ).toBeVisible({ timeout: STEP_BUDGET_MS });

    // Polled: the bar slides in over 300ms and the shell's offset follows its
    // reported height, so one read can land mid-transition.
    await expect
      .poll(
        () =>
          page.evaluate(READ_STACKED_COMPOSITION, {
            bannerTestId: UPDATE_READY_TEST_ID,
            relaunchLabel: RELAUNCH_LABEL,
          }),
        { timeout: STEP_BUDGET_MS }
      )
      .toEqual({ barBelowTop: true, bannerBelowBar: true, relaunchHit: true });
    expect(app.pageErrors).toEqual([]);
  } finally {
    await app?.cleanup();
    fs.rmSync(claudeHome, { recursive: true, force: true });
  }
});

async function readIngest(
  page: Page
): Promise<z.infer<typeof ingestSchema>["ingest"]> {
  const status = await page.evaluate(() => {
    const api: Partial<DesktopApi> | undefined = window.desktopApi;
    return api?.getRuntimeStatus?.() ?? null;
  });
  return ingestSchema.parse(status ?? {}).ingest;
}

/** The payload the preload bridge re-emits once an update is ready to install. */
const DISPATCH_UPDATE_DOWNLOADED = (): void => {
  window.dispatchEvent(
    new CustomEvent("desktop:update-status", {
      detail: {
        status: "downloaded",
        updateAvailable: true,
        readyToInstall: true,
        version: "99.0.0",
      },
    })
  );
};

/**
 * Whether the parked bar is on screen, the update banner starts at or below its
 * bottom edge, and the banner's Relaunch button is the hit target at its own
 * centre (nothing fixed is painted over it). Throws when a surface is missing,
 * so a missing element is never read as a layout verdict.
 */
const READ_STACKED_COMPOSITION = ({
  bannerTestId,
  relaunchLabel,
}: {
  bannerTestId: string;
  relaunchLabel: string;
}) => {
  const progress = document.querySelectorAll('[role="progressbar"]');
  if (progress.length !== 1) {
    throw new Error(`expected one progressbar, found ${progress.length}`);
  }
  let bar: Element | null = progress[0] ?? null;
  while (bar && getComputedStyle(bar).position !== "fixed") {
    bar = bar.parentElement;
  }
  const banner = document.querySelector(`[data-testid="${bannerTestId}"]`);
  const relaunch = Array.from(banner?.querySelectorAll("button") ?? []).find(
    (button) => button.textContent?.trim() === relaunchLabel
  );
  if (!(bar && banner && relaunch)) {
    throw new Error("startup bar, update banner or Relaunch button missing");
  }
  const barBox = bar.getBoundingClientRect();
  const relaunchBox = relaunch.getBoundingClientRect();
  const hit = document.elementFromPoint(
    relaunchBox.left + relaunchBox.width / 2,
    relaunchBox.top + relaunchBox.height / 2
  );
  return {
    barBelowTop: barBox.top >= -0.5 && barBox.height > 0,
    bannerBelowBar: banner.getBoundingClientRect().top >= barBox.bottom - 0.5,
    relaunchHit: hit !== null && relaunch.contains(hit),
  };
};
