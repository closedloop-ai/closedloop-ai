import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, type Page, test } from "@playwright/test";
import { DataSyncLevel } from "@repo/api/src/types/data-sync-level.ts";
import { TranscriptDisposition } from "@repo/api/src/types/transcript-disposition-constants.ts";
import { TRANSCRIPT_DISPOSITION_LABELS } from "@repo/app/agents/lib/transcript-disposition-labels.ts";
import { z } from "zod";
import type { CloudReadReadinessSnapshot } from "../../src/shared/cloud-read-readiness-contract.js";
import { DesktopAuthStatus } from "../../src/shared/contracts.js";
import {
  SyncLaneDrainState,
  SyncLaneId,
} from "../../src/shared/sync-burndown-contract.js";
import { launchAuthenticatedDesktopApp } from "./helpers/authenticated-desktop-app";
import {
  AUTHENTICATED_GATEWAY_ID,
  AUTHENTICATED_ORGANIZATION_ID,
  createAuthenticatedDesktopSessionRecord,
  startAuthenticatedBranchCloudServer,
} from "./helpers/branch-details-authenticated-cloud";
import { pushCloudSyncProgress } from "./helpers/cloud-sync-progress-control";
import {
  type E2eCloudSyncProgress,
  identifiedCloudSyncProgress,
} from "./helpers/cloud-sync-progress-fixture";
import {
  drainedCloudReadReadiness,
  gotoNav,
  seedDesktopSettings,
} from "./helpers/desktop-app";
import { initializeDesktopProfileSchema } from "./helpers/initialize-desktop-profile-schema";
import { seedClaudeTranscripts } from "./helpers/seed";
import { waitForBranchesSchema } from "./helpers/seed-branches-db";
import {
  readStartupBarFrames,
  recordStartupBarFrames,
} from "./helpers/startup-bar-frames";

const PROFILE_ID = "iss-11668-startup-bar-sync-profile";
const SYNCING_LABEL =
  TRANSCRIPT_DISPOSITION_LABELS[TranscriptDisposition.Syncing];
const DELIVERED_SESSIONS = 3;
const IN_FLIGHT_TOTAL_SESSIONS = 10;
const SYNC_COUNTER = `${DELIVERED_SESSIONS} / ${IN_FLIGHT_TOTAL_SESSIONS}`;
const FINISHED_SYNC_COUNTER = `${IN_FLIGHT_TOTAL_SESSIONS} / ${IN_FLIGHT_TOTAL_SESSIONS}`;
const NEW_UNIT_ZERO_COUNTER = "0 / 1";
const PARSED_SESSIONS = 4;
const TRANSCRIPTS_STILL_UPLOADING = 40;
const SYNC_PERCENT = String(
  (DELIVERED_SESSIONS / IN_FLIGHT_TOTAL_SESSIONS) * 100
);

const AUTH_BUDGET_MS = 30_000;
const PARSE_BUDGET_MS = 120_000;
const STEP_BUDGET_MS = 30_000;

const runtimeIngestSchema = z.object({
  ingest: z.object({ complete: z.boolean() }).nullish(),
});

test("ISS-11668: the startup bar returns for a sync after the sync election and leaves at 100%", async () => {
  test.setTimeout(300_000);

  const claudeHome = fs.mkdtempSync(
    path.join(os.tmpdir(), "iss-11668-claude-")
  );
  const codexHome = fs.mkdtempSync(path.join(os.tmpdir(), "iss-11668-codex-"));
  const userDataDir = fs.mkdtempSync(path.join(os.tmpdir(), "iss-11668-udd-"));
  const server = await startAuthenticatedBranchCloudServer();
  const env = {
    CLAUDE_HOME: claudeHome,
    CL_AUTH_API_ORIGIN: server.origin,
    CODEX_HOME: codexHome,
  };

  seedClaudeTranscripts(
    claudeHome,
    Array.from({ length: PARSED_SESSIONS }, (_unused, index) => ({
      sessionId: `iss-11668-sync-${index}`,
      slug: `iss-11668-sync-${index}`,
      userText: `Seeded session ${index}`,
    }))
  );

  try {
    await initializeDesktopProfileSchema(userDataDir);
    await waitForBranchesSchema(userDataDir);

    const { app, page, pageErrors, cleanup } =
      await launchAuthenticatedDesktopApp({
        seedDashboardStorage: true,
        sameProcessSessionSeed: createAuthenticatedDesktopSessionRecord(),
        beforeLaunch: (launchUserDataDir) => {
          seedDesktopSettings(launchUserDataDir, {
            activeConfigId: PROFILE_ID,
            apiOrigin: server.origin,
            cloudConnectionEnabled: false,
            dataSyncLevel: DataSyncLevel.Redacted,
            transcriptSyncEnabled: false,
            savedConfigs: [
              {
                apiOrigin: server.origin,
                gatewayId: AUTHENTICATED_GATEWAY_ID,
                id: PROFILE_ID,
                name: "ISS-11668 Startup Bar Sync E2E",
                webAppOrigin: "http://127.0.0.1:3000",
              },
            ],
          });
        },
        cloudReadReadiness: transcriptsStillUploading(),
        cloudSyncProgress: notSyncingYetSample(),
        env,
        userDataDir,
      });

    try {
      await expect
        .poll(
          () => page.evaluate(() => window.desktopApi.getDesktopAuthState()),
          { timeout: AUTH_BUDGET_MS }
        )
        .toMatchObject({
          organizationId: AUTHENTICATED_ORGANIZATION_ID,
          status: DesktopAuthStatus.Authenticated,
        });

      await gotoNav(page, "dashboard");

      await expect
        .poll(() => readIngestComplete(page), {
          timeout: PARSE_BUDGET_MS,
        })
        .toBe(true);
      const bar = page.getByRole("progressbar");
      await expect(bar).toHaveCount(0, { timeout: STEP_BUDGET_MS });

      await recordStartupBarFrames(page);
      await pushCloudSyncProgress(app, syncingSample());
      await expect(bar).toHaveCount(1, { timeout: STEP_BUDGET_MS });
      await expect(
        page.getByRole("status").filter({ hasText: SYNCING_LABEL })
      ).toBeVisible();
      await expect(page.getByText(SYNC_COUNTER, { exact: true })).toBeVisible();
      await expect(bar).toHaveAttribute("aria-valuenow", SYNC_PERCENT);

      await pushCloudSyncProgress(app, finishedSample());
      await expect(bar).toHaveCount(0, { timeout: STEP_BUDGET_MS });

      const recorded = await readStartupBarFrames(page);
      const syncStart = recorded.findIndex(
        (frame) => frame.counter === SYNC_COUNTER
      );
      expect(syncStart).toBeGreaterThanOrEqual(0);
      const frames = recorded.slice(syncStart);
      for (const frame of frames) {
        expect([SYNC_COUNTER, FINISHED_SYNC_COUNTER]).toContain(frame.counter);
      }
      const exitFrames = frames.filter((frame) => frame.exiting);
      expect(exitFrames.length).toBeGreaterThan(0);
      for (const frame of exitFrames) {
        expect(frame.counter).toBe(FINISHED_SYNC_COUNTER);
      }

      await pushCloudSyncProgress(app, catchUpSample(DELIVERED_SESSIONS));
      await expect(bar).toHaveCount(1, { timeout: STEP_BUDGET_MS });
      await expect(page.getByText(SYNC_COUNTER, { exact: true })).toBeVisible();
      await pushCloudSyncProgress(app, catchUpSample(IN_FLIGHT_TOTAL_SESSIONS));
      await expect(bar).toHaveCount(0, { timeout: STEP_BUDGET_MS });

      await pushCloudSyncProgress(app, newUnitSample(0));
      await expect(bar).toHaveCount(1, { timeout: STEP_BUDGET_MS });
      await expect(
        page.getByText(NEW_UNIT_ZERO_COUNTER, { exact: true })
      ).toBeVisible();
      await pushCloudSyncProgress(app, newUnitSample(1));
      await expect(bar).toHaveCount(0, { timeout: STEP_BUDGET_MS });
      expect(pageErrors).toEqual([]);
    } finally {
      await cleanup();
    }
  } finally {
    await server.close();
    for (const dir of [claudeHome, codexHome, userDataDir]) {
      fs.rmSync(dir, { force: true, recursive: true });
    }
  }
});

function syncingSample(): E2eCloudSyncProgress {
  return {
    ...identifiedCloudSyncProgress(),
    backfilling: true,
    caughtUp: false,
    deliveredSessions: DELIVERED_SESSIONS,
    inFlightTotalSessions: IN_FLIGHT_TOTAL_SESSIONS,
    pendingBackfillSessions: IN_FLIGHT_TOTAL_SESSIONS - DELIVERED_SESSIONS,
  };
}

function catchUpSample(delivered: number): E2eCloudSyncProgress {
  return {
    ...identifiedCloudSyncProgress(),
    caughtUp: false,
    pendingIncrementalSessions: 1,
    deliveredSessions: delivered,
    inFlightTotalSessions: IN_FLIGHT_TOTAL_SESSIONS + 1,
    startupCatchUp: {
      totalSessions: IN_FLIGHT_TOTAL_SESSIONS,
      deliveredSessions: delivered,
      complete: delivered === IN_FLIGHT_TOTAL_SESSIONS,
    },
  };
}

function newUnitSample(delivered: number): E2eCloudSyncProgress {
  return {
    ...identifiedCloudSyncProgress(),
    caughtUp: delivered === 1,
    pendingIncrementalSessions: 1 - delivered,
    deliveredSessions: IN_FLIGHT_TOTAL_SESSIONS + delivered,
    inFlightTotalSessions: IN_FLIGHT_TOTAL_SESSIONS + 1,
    startupCatchUp: {
      totalSessions: 1,
      deliveredSessions: delivered,
      complete: delivered === 1,
    },
  };
}

function finishedSample(): E2eCloudSyncProgress {
  return {
    ...identifiedCloudSyncProgress(),
    deliveredSessions: IN_FLIGHT_TOTAL_SESSIONS,
    inFlightTotalSessions: IN_FLIGHT_TOTAL_SESSIONS,
  };
}

async function readIngestComplete(page: Page): Promise<boolean> {
  const status = runtimeIngestSchema.parse(
    await page.evaluate(() => {
      const { desktopApi } = window as typeof window & {
        desktopApi: { getRuntimeStatus: () => Promise<unknown> };
      };
      return desktopApi.getRuntimeStatus();
    })
  );
  return status.ingest?.complete === true;
}

function transcriptsStillUploading(): CloudReadReadinessSnapshot {
  const drained = drainedCloudReadReadiness();
  return {
    ...drained,
    lanes: drained.lanes.map((lane) =>
      lane.lane === SyncLaneId.TranscriptArchive
        ? {
            ...lane,
            itemsRemaining: TRANSCRIPTS_STILL_UPLOADING,
            state: SyncLaneDrainState.Draining,
          }
        : lane
    ),
  };
}

function notSyncingYetSample(): E2eCloudSyncProgress {
  return { ...identifiedCloudSyncProgress(), identified: false };
}
