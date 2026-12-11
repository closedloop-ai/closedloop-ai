import net from "node:net";
import { expect, test } from "@playwright/test";
import { FAKE_UPDATE_HANDOFF_MARKER } from "../../src/main/update/fake-update-feed.js";
import {
  UPDATE_BANNER_READY_TEST_ID,
  updateBannerMessage,
} from "../../src/renderer/components/update-banner-state.js";
import { launchDesktopApp } from "./helpers/desktop-app.js";
import {
  FAKE_FEED_UPDATE_VERSION,
  startFakeUpdateFeed,
} from "./helpers/fake-update-feed.js";
import {
  parkedGatewayListens,
  releaseGatewayListen,
} from "./helpers/gateway-listen-gate.js";

const HANDOFF_DEADLINE_MS = 30_000;

const CLIENT_VERSION_HEADER = "x-desktop-client-version";
const COMPUTE_TARGET_ID_HEADER = "x-desktop-compute-target-id";

test.describe("Auto-update flow (fake feed)", () => {
  test("drives update-available → ready → install handoff without hanging", async () => {
    test.setTimeout(90_000);

    const feed = await startFakeUpdateFeed();

    const { app, page, cleanup } = await launchDesktopApp({
      userDataPrefix: "desktop-autoupdate-e2e-",
      env: { CL_DESKTOP_FAKE_UPDATE_FEED: feed.url },
    });

    const child = app.process();
    let mainStdout = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      mainStdout += chunk.toString("utf8");
    });

    let processExited = false;
    let exitCode: number | null = null;
    let exitSignal: NodeJS.Signals | null = null;
    const exitPromise = new Promise<void>((resolve) => {
      child.once("exit", (code, signal) => {
        processExited = true;
        exitCode = code;
        exitSignal = signal;
        resolve();
      });
    });

    try {
      await expect
        .poll(() => feed.channelRequestCount(), {
          message: "electron-updater should fetch the fixture channel file",
          timeout: 20_000,
        })
        .toBeGreaterThan(0);

      const [checkHeaders] = feed.channelRequestHeaders();
      const attestedVersion = await app.evaluate(({ app: electronApp }) =>
        electronApp.getVersion()
      );
      expect(attestedVersion, "the app must report some version").toBeTruthy();
      expect(
        checkHeaders?.[CLIENT_VERSION_HEADER],
        "the updater check should attest this build's version"
      ).toBe(attestedVersion);
      expect(
        checkHeaders?.[COMPUTE_TARGET_ID_HEADER],
        "an unauthenticated launch has no compute target to attest"
      ).toBeUndefined();

      await expect
        .poll(
          () =>
            page.evaluate(async () => {
              const desktopApi = (
                window as unknown as {
                  desktopApi?: {
                    checkForUpdate?: () => Promise<{
                      readyToInstall?: boolean;
                      version?: string;
                      status?: string;
                    }>;
                  };
                }
              ).desktopApi;
              return await desktopApi?.checkForUpdate?.();
            }),
          {
            message: "update should reach readyToInstall against the fake feed",
            timeout: 15_000,
            intervals: [250],
          }
        )
        .toMatchObject({
          readyToInstall: true,
          version: FAKE_FEED_UPDATE_VERSION,
        });

      await page.evaluate(() => {
        const desktopApi = (
          window as unknown as {
            desktopApi?: { applyUpdate?: () => Promise<unknown> };
          }
        ).desktopApi;
        desktopApi?.applyUpdate?.()?.catch(() => {});
      });

      const exitedInTime = await Promise.race([
        exitPromise.then(() => true),
        new Promise<boolean>((resolve) =>
          setTimeout(() => resolve(false), HANDOFF_DEADLINE_MS)
        ),
      ]);

      expect(
        exitedInTime,
        `app should reach the update handoff and exit within ${HANDOFF_DEADLINE_MS}ms (FEA-2026 no-hang guard)`
      ).toBe(true);

      expect(
        { exitCode, exitSignal },
        "update handoff should exit cleanly (code 0, no signal)"
      ).toEqual({ exitCode: 0, exitSignal: null });

      await expect
        .poll(() => mainStdout, {
          message:
            "finishUpdateInstall handoff marker should appear in main stdout",
          timeout: 5000,
        })
        .toContain(FAKE_UPDATE_HANDOFF_MARKER);
    } finally {
      if (processExited) {
        await cleanup().catch(() => {});
      } else {
        await cleanup();
      }
      await feed.close().catch(() => {});
    }
  });

  test("keeps the relaunch action after a follow-up check fails", async () => {
    test.setTimeout(90_000);

    const feed = await startFakeUpdateFeed();
    const { app, page, cleanup } = await launchDesktopApp({
      userDataPrefix: "desktop-autoupdate-check-failure-e2e-",
      env: { CL_DESKTOP_FAKE_UPDATE_FEED: feed.url },
    });
    const child = app.process();
    let mainStdout = "";
    child.stdout?.on("data", (chunk: Buffer) => {
      mainStdout += chunk.toString("utf8");
    });
    let processExited = false;
    let exitStatus: { code: number | null; signal: NodeJS.Signals | null } = {
      code: null,
      signal: null,
    };
    const exitPromise = new Promise<void>((resolve) => {
      child.once("exit", (code, signal) => {
        processExited = true;
        exitStatus = { code, signal };
        resolve();
      });
    });
    const checkForUpdate = () =>
      page.evaluate(async () => {
        const desktopApi = (
          window as unknown as {
            desktopApi?: {
              checkForUpdate?: () => Promise<{
                readyToInstall?: boolean;
                version?: string;
                error?: string;
              }>;
            };
          }
        ).desktopApi;
        return await desktopApi?.checkForUpdate?.();
      });

    try {
      await expect
        .poll(checkForUpdate, { timeout: 15_000, intervals: [250] })
        .toMatchObject({
          readyToInstall: true,
          version: FAKE_FEED_UPDATE_VERSION,
        });
      const ready = page.getByTestId(UPDATE_BANNER_READY_TEST_ID);
      await expect(ready).toBeVisible();

      feed.failChannelRequests();
      const servedBeforeFailure = feed.channelRequestCount();
      const failedCheck = await checkForUpdate();

      expect(
        feed.channelRequestCount(),
        "the follow-up check should reach the failing feed"
      ).toBeGreaterThan(servedBeforeFailure);
      expect(
        failedCheck?.error,
        "the follow-up check should fail"
      ).toBeTruthy();

      await ready.getByRole("button").click();
      const exitedInTime = await Promise.race([
        exitPromise.then(() => true),
        new Promise<boolean>((resolve) =>
          setTimeout(() => resolve(false), HANDOFF_DEADLINE_MS)
        ),
      ]);
      expect(
        exitedInTime,
        "the relaunch action should still hand off to the updater"
      ).toBe(true);
      expect(exitStatus).toEqual({ code: 0, signal: null });
      await expect
        .poll(() => mainStdout, { timeout: 5000 })
        .toContain(FAKE_UPDATE_HANDOFF_MARKER);
    } finally {
      if (processExited) {
        await cleanup().catch(() => {});
      } else {
        await cleanup();
      }
      await feed.close().catch(() => {});
    }
  });

  test("shows the banner for an update a renderer check finds before boot starts the checks", async () => {
    test.setTimeout(90_000);

    const feed = await startFakeUpdateFeed();
    const { app, page, cleanup } = await launchDesktopApp({
      userDataPrefix: "desktop-autoupdate-preboot-e2e-",
      env: { CL_DESKTOP_FAKE_UPDATE_FEED: feed.url },
      gatewayListenGate: true,
    });

    try {
      await expect.poll(() => parkedGatewayListens(app)).toBeGreaterThan(0);
      expect(feed.channelRequestCount()).toBe(0);

      await page.evaluate(async () => {
        const desktopApi = (
          window as unknown as {
            desktopApi?: { checkForUpdate?: () => Promise<unknown> };
          }
        ).desktopApi;
        await desktopApi?.checkForUpdate?.();
      });

      expect(feed.channelRequestCount()).toBeGreaterThan(0);
      await expect(page.getByTestId(UPDATE_BANNER_READY_TEST_ID)).toBeVisible();
    } finally {
      await releaseGatewayListen(app).catch(() => {});
      await cleanup();
      await feed.close().catch(() => {});
    }
  });

  test("shows the generic retry sentence, not the raw code, when the feed is unreachable", async () => {
    test.setTimeout(90_000);

    const resetter = net.createServer((socket) => socket.resetAndDestroy());
    await new Promise<void>((resolve) =>
      resetter.listen(0, "127.0.0.1", resolve)
    );
    try {
      const { port } = resetter.address() as net.AddressInfo;
      const { page, cleanup } = await launchDesktopApp({
        userDataPrefix: "desktop-autoupdate-unreachable-e2e-",
        env: { CL_DESKTOP_FAKE_UPDATE_FEED: `http://127.0.0.1:${port}` },
      });

      try {
        const retrySentence = updateBannerMessage({
          status: "error",
          updateAvailable: false,
          readyToInstall: false,
        });
        await expect(
          page.getByRole("status").filter({ hasText: retrySentence })
        ).toBeVisible({ timeout: 30_000 });
      } finally {
        await cleanup();
      }
    } finally {
      await new Promise((resolve) => resetter.close(resolve));
    }
  });
});
