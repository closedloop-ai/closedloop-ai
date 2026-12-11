import { expect, test } from "@playwright/test";
import { gotoNav, launchDesktopApp } from "./helpers/desktop-app";
import {
  type E2eLogEntry,
  holdLogsReads,
  pendingLogsReads,
  releaseLogsReads,
  setLogsPayload,
} from "./helpers/logs-read-gate";

const DIAGNOSTICS_HEADING = "Diagnostics";
const GATEWAY_LOGS_TAB = "Gateway Logs";
const VISIBLE_TIMEOUT_MS = 20_000;

const BEFORE_PAUSE = "e2e row present before the operator paused";
const ARRIVED_AFTER_PAUSE = "e2e row that must never land after a pause";
const AFTER_RESUME = "e2e row read after the operator resumed";

const WATCH_KEY = "__clE2eSawPausedRow";

function logRow(message: string): E2eLogEntry {
  return {
    level: "info",
    message,
    tag: "gateway",
    timestamp: "2026-08-23T12:00:00.000Z",
  };
}

test.describe("Diagnostics gateway logs — Pause (ISS-7593)", () => {
  test("drops a log read already in flight instead of committing it after Pause", async () => {
    const launched = await launchDesktopApp({
      logsReadGate: true,
      userDataPrefix: "desktop-logs-pause-e2e-",
    });
    const { app, page, cleanup, pageErrors } = launched;

    try {
      await setLogsPayload(app, [logRow(BEFORE_PAUSE)]);

      await gotoNav(page, "diagnostics");
      await expect(
        page.getByRole("heading", { name: DIAGNOSTICS_HEADING })
      ).toBeVisible({ timeout: VISIBLE_TIMEOUT_MS });
      await page.getByRole("tab", { name: GATEWAY_LOGS_TAB }).click();
      const logs = page.getByRole("tabpanel", { name: GATEWAY_LOGS_TAB });
      await expect(logs.getByText(BEFORE_PAUSE)).toBeVisible({
        timeout: VISIBLE_TIMEOUT_MS,
      });

      await page.evaluate(
        ({ key, needle }) => {
          const watched = globalThis as unknown as Record<string, boolean>;
          watched[key] = document.body.innerText.includes(needle);
          new MutationObserver(() => {
            if (document.body.innerText.includes(needle)) {
              watched[key] = true;
            }
          }).observe(document.body, {
            characterData: true,
            childList: true,
            subtree: true,
          });
        },
        { key: WATCH_KEY, needle: ARRIVED_AFTER_PAUSE }
      );

      await holdLogsReads(app);
      await logs.getByRole("button", { name: "Refresh" }).click();
      await expect
        .poll(() => pendingLogsReads(app), {
          message: "a log read is parked, so Pause lands mid-read",
          timeout: VISIBLE_TIMEOUT_MS,
        })
        .toBeGreaterThan(0);

      await logs.getByRole("button", { name: "Pause" }).click();
      const answered = await releaseLogsReads(app, [
        logRow(ARRIVED_AFTER_PAUSE),
      ]);
      expect(answered, "the parked read was answered").toBeGreaterThan(0);

      await setLogsPayload(app, [logRow(AFTER_RESUME)]);
      await logs.getByRole("button", { name: "Resume" }).click();
      await expect(logs.getByText(AFTER_RESUME)).toBeVisible({
        timeout: VISIBLE_TIMEOUT_MS,
      });

      const sawPausedRow = await page.evaluate(
        (key) => (globalThis as unknown as Record<string, boolean>)[key],
        WATCH_KEY
      );
      expect(
        sawPausedRow,
        "the answer the operator paused never reached the log"
      ).toBe(false);
      expect(pageErrors, "no renderer errors").toEqual([]);
    } finally {
      await cleanup();
    }
  });
});
