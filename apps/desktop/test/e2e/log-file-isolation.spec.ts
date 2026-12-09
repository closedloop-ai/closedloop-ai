import fs from "node:fs";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { launchDesktopApp } from "./helpers/desktop-app.js";

const LOG_WAIT_TIMEOUT_MS = 20_000;
const BOOT_LINE_RE = /Desktop boot starting [^\n]*/;
const BOOT_LOG_PATH_RE = /Desktop boot starting [^\n]*\slog=([^\s"\\]+)/;
const BOOT_COMMIT_RE = /commit=[0-9a-f]{7}/;
const BOOT_ELECTRON_RE = /electron=\d+\./;
const PRE_INIT_LAUNCH_LINE = "Desktop launch: pid=";

function productionMainLogPath(appDataPath: string, appName: string): string {
  if (process.platform === "darwin") {
    const home = path.dirname(path.dirname(appDataPath));
    return path.join(home, "Library", "Logs", appName, "main.log");
  }
  return path.join(appDataPath, appName, "logs", "main.log");
}

function readFileOrNull(filePath: string): string | null {
  try {
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
}

test("an e2e launch logs into its throwaway profile and leaves the production main.log untouched", async () => {
  const launched = await launchDesktopApp({
    userDataPrefix: "desktop-log-isolation-",
  });
  const { app, userDataDir, cleanup } = launched;

  let productionLogPath: string | null = null;
  let canonicalUserDataDir = userDataDir;

  try {
    canonicalUserDataDir = fs.realpathSync(userDataDir);
    const { appDataPath, appName } = await app.evaluate(
      ({ app: electronApp }) => ({
        appDataPath: electronApp.getPath("appData"),
        appName: electronApp.getName(),
      })
    );
    productionLogPath = productionMainLogPath(appDataPath, appName);

    const redirectedLogPath = path.join(userDataDir, "logs", "main.log");

    await expect
      .poll(() => readFileOrNull(redirectedLogPath) ?? "", {
        timeout: LOG_WAIT_TIMEOUT_MS,
        message: `expected a durable log at ${redirectedLogPath}`,
      })
      .toContain("Desktop boot starting");

    const redirectedLog = readFileOrNull(redirectedLogPath) ?? "";
    const bootLine = redirectedLog.match(BOOT_LINE_RE)?.[0] ?? "";
    expect(bootLine, "boot line present in the redirected log").not.toBe("");

    const reportedLogPath = bootLine.match(BOOT_LOG_PATH_RE)?.[1] ?? "";
    expect(
      fs.realpathSync(reportedLogPath),
      `the app reports a log path inside its profile, got ${reportedLogPath}`
    ).toBe(fs.realpathSync(redirectedLogPath));

    expect(bootLine).toContain("profile=redirected");
    expect(bootLine).toMatch(BOOT_COMMIT_RE);
    expect(bootLine).toMatch(BOOT_ELECTRON_RE);

    expect(
      redirectedLog,
      "the pre-initialization launch line was buffered into this profile"
    ).toContain(PRE_INIT_LAUNCH_LINE);
  } finally {
    await cleanup();
  }

  const productionLog = readFileOrNull(productionLogPath ?? "") ?? "";
  expect(
    productionLog.includes(userDataDir) ||
      productionLog.includes(canonicalUserDataDir),
    `no line from this e2e run reached ${productionLogPath}`
  ).toBe(false);
});
