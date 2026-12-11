import { expect, type Page } from "@playwright/test";
import { z } from "zod";
import type { DesktopApi } from "../../../src/renderer/types/desktop-api";

const PAUSE_ATTEMPTS = 24;
const PAUSE_INTERVAL_MS = 250;

export async function setImportPaused(
  page: Pick<Page, "evaluate">,
  paused: boolean,
  options: {
    acknowledgeParked?: boolean;
    observeReport?: (report: unknown) => void;
  } = {}
): Promise<void> {
  if (options.acknowledgeParked === true) {
    await requestImportPauseUntilParked(
      () =>
        page.evaluate(async (shouldPause) => {
          const api: Partial<DesktopApi> | undefined = window.desktopApi;
          if (
            api?.setAgentMonitorImportPaused === undefined ||
            api.getRuntimeStatus === undefined
          ) {
            return null;
          }
          await api.setAgentMonitorImportPaused(shouldPause);
          return api.getRuntimeStatus();
        }, paused),
      (probe) =>
        expect
          .poll(probe, { intervals: [PAUSE_INTERVAL_MS], timeout: 0 })
          .toBe(true),
      paused,
      options.observeReport
    );
    return;
  }
  await page.evaluate(
    async ([attempts, intervalMs, shouldPause]) => {
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        const api = (
          window as unknown as {
            desktopApi?: {
              setAgentMonitorImportPaused?: (paused: boolean) => Promise<void>;
            };
          }
        ).desktopApi;
        await api?.setAgentMonitorImportPaused?.(shouldPause);
        await new Promise((resolve) => setTimeout(resolve, intervalMs));
      }
    },
    [PAUSE_ATTEMPTS, PAUSE_INTERVAL_MS, paused] as const
  );
}

const importPauseReportSchema = z
  .object({
    ingest: z.object({ importParked: z.boolean() }).nullable(),
  })
  .nullable();

export async function requestImportPauseUntilParked(
  request: () => Promise<unknown>,
  poll: (probe: () => Promise<boolean>) => Promise<void>,
  paused: boolean,
  observeReport?: (report: unknown) => void
): Promise<void> {
  let attempts = 0;
  await poll(async () => {
    attempts += 1;
    const rawReport = await request();
    observeReport?.(rawReport);
    const report = importPauseReportSchema.parse(rawReport);
    if (report?.ingest?.importParked === paused) {
      return true;
    }
    if (attempts === PAUSE_ATTEMPTS) {
      throw new Error(
        `Import did not acknowledge ${paused ? "pause" : "resume"} after ${PAUSE_ATTEMPTS} requests`
      );
    }
    return false;
  });
}
