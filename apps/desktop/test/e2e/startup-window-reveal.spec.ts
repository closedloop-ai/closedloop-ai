import fs from "node:fs";
import path from "node:path";
import type { ElectronApplication } from "@playwright/test";
import { expect, test } from "@playwright/test";
import { launchDesktopApp } from "./helpers/desktop-app.js";
import {
  readRecordedWindowShows,
  WINDOW_SHOW_REACHES_SCREEN,
} from "./helpers/window-show-recorder.js";

const LOG_WAIT_TIMEOUT_MS = 30_000;
const REVEAL_LINE_RE = /Desktop window visible reason=([a-z-]+)/g;
const MOUNT_SIGNAL_LINE = "Renderer app mounted";
const REVEAL_REASON_APP_MOUNTED = "app-mounted";

function readFileOrEmpty(filePath: string): string {
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return "";
  }
}

function revealReasons(logPath: string): string[] {
  const contents = readFileOrEmpty(logPath);
  return [...contents.matchAll(REVEAL_LINE_RE)].map((match) => match[1] ?? "");
}

type WindowState = {
  present: boolean;
  destroyed: boolean;
  visible: boolean;
  backgroundThrottling: boolean | null;
  visibilityState: string | null;
};

function readWindowState(app: ElectronApplication): Promise<WindowState> {
  return app.evaluate(({ BrowserWindow }) => {
    const [window] = BrowserWindow.getAllWindows();
    if (!window) {
      return {
        present: false,
        destroyed: true,
        visible: false,
        backgroundThrottling: null,
        visibilityState: null,
      };
    }
    const destroyed = window.isDestroyed();
    if (destroyed) {
      return {
        present: true,
        destroyed,
        visible: false,
        backgroundThrottling: null,
        visibilityState: null,
      };
    }
    return window.webContents
      .executeJavaScript("document.visibilityState")
      .catch(() => null)
      .then((visibilityState: unknown) => ({
        present: true,
        destroyed,
        visible: window.isVisible(),
        backgroundThrottling: window.webContents.backgroundThrottling,
        visibilityState:
          typeof visibilityState === "string" ? visibilityState : null,
      }));
  });
}

function emitAppActivate(app: ElectronApplication): Promise<void> {
  return app.evaluate(({ app: electronApp }) => {
    electronApp.emit("activate");
  });
}

test("the initial window is revealed only after the renderer app mounts", async () => {
  const launched = await launchDesktopApp({
    userDataPrefix: "desktop-window-reveal-",
    revealWindow: true,
    windowShowRecorder: true,
  });
  const { app, page, userDataDir, cleanup } = launched;

  try {
    const logPath = path.join(userDataDir, "logs", "main.log");

    await expect
      .poll(
        () =>
          page.evaluate(
            () => document.getElementById("root")?.childElementCount ?? 0
          ),
        {
          timeout: LOG_WAIT_TIMEOUT_MS,
          message: "expected the React entry to mount into #root",
        }
      )
      .toBeGreaterThan(0);

    await expect
      .poll(() => readFileOrEmpty(logPath), {
        timeout: LOG_WAIT_TIMEOUT_MS,
        message: `expected the renderer-mount signal in ${logPath}`,
      })
      .toContain(MOUNT_SIGNAL_LINE);

    await expect
      .poll(() => revealReasons(logPath), {
        timeout: LOG_WAIT_TIMEOUT_MS,
        message: `expected a reveal line in ${logPath}`,
      })
      .not.toEqual([]);

    const reasons = revealReasons(logPath);
    expect(
      reasons,
      "the window was revealed by the renderer-mount gate"
    ).toEqual([REVEAL_REASON_APP_MOUNTED]);

    expect(
      await readRecordedWindowShows(app),
      "the reveal called BrowserWindow.show() once"
    ).toBe(1);
    const revealed = await readWindowState(app);
    expect(revealed.visible, "the revealed window is visible").toBe(
      WINDOW_SHOW_REACHES_SCREEN
    );

    await app.evaluate(({ BrowserWindow }) => {
      BrowserWindow.getAllWindows()[0]?.hide();
    });
    expect(
      (await readWindowState(app)).visible,
      "the window is hidden before the post-reveal show"
    ).toBe(false);

    await emitAppActivate(app);

    expect(
      await readRecordedWindowShows(app),
      "a post-reveal show calls BrowserWindow.show() again"
    ).toBe(2);
    const reshown = await readWindowState(app);
    expect(
      reshown.visible,
      "a post-reveal show puts an unsuppressed window back on screen"
    ).toBe(WINDOW_SHOW_REACHES_SCREEN);
  } finally {
    await cleanup();
  }
});

test("a suppressed launch runs the same reveal sequence with the window off screen", async () => {
  const launched = await launchDesktopApp({
    userDataPrefix: "desktop-window-no-reveal-",
  });
  const { app, page, userDataDir, cleanup } = launched;

  try {
    const logPath = path.join(userDataDir, "logs", "main.log");

    await expect
      .poll(
        () =>
          page.evaluate(
            () => document.getElementById("root")?.childElementCount ?? 0
          ),
        {
          timeout: LOG_WAIT_TIMEOUT_MS,
          message: "expected the React entry to mount into #root",
        }
      )
      .toBeGreaterThan(0);

    await expect
      .poll(() => revealReasons(logPath), {
        timeout: LOG_WAIT_TIMEOUT_MS,
        message: `expected a reveal line in ${logPath}`,
      })
      .toEqual([REVEAL_REASON_APP_MOUNTED]);

    const afterReveal = await readWindowState(app);
    expect(
      afterReveal.visible,
      "the suppressed window never reached the screen"
    ).toBe(false);

    expect(
      afterReveal.backgroundThrottling,
      "the suppressed window's renderer must stay unthrottled while hidden"
    ).toBe(false);

    expect(
      afterReveal.visibilityState,
      "X11 reports an unmapped window's document as visible; see run 31699649713"
    ).toBe("visible");

    await emitAppActivate(app);

    const afterActivate = await readWindowState(app);
    expect(
      afterActivate.present && !afterActivate.destroyed,
      "the window still exists to be suppressed"
    ).toBe(true);
    expect(
      afterActivate.visible,
      "a post-reveal show left the suppressed window off screen"
    ).toBe(false);
  } finally {
    await cleanup();
  }
});
