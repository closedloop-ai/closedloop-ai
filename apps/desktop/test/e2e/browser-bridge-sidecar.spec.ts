import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  type ElectronApplication,
  _electron as electron,
  expect,
  test,
} from "@playwright/test";
import { REUSE_BUILD_ARG } from "../../scripts/dev-launch-steps.mjs";
import { launcherEnv } from "./helpers/bridge-launcher-env";
import {
  closeElectronApp,
  DESKTOP_ROOT,
  e2eAppLaunchArgs,
  RETURNING_INSTALL_LOCAL_STORAGE_SEED,
} from "./helpers/desktop-app";
import {
  firstWindowOrExplainExit,
  launchElectronOrExplain,
} from "./helpers/electron-launch-attribution";
import {
  gatewayListenGateEnv,
  gatewayListenGateLaunchArgs,
} from "./helpers/gateway-listen-gate";
import {
  captureProcessGroupId,
  killProcessGroup,
} from "./helpers/process-group-kill";
import { classifyDesktopPageError } from "./helpers/readiness-failure-diagnostic";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const TAB_HOST_MAIN = path.join(__dirname, "helpers/bridge-tab-host.cjs");
const BROWSER_URL_PATTERN = /^Desktop browser URL: (\S+)$/m;
const LAUNCHER_READY_TIMEOUT_MS = 10 * 60 * 1000;
const MOUNT_TIMEOUT_MS = 8 * 60 * 1000;

test.describe.configure({ mode: "serial" });
test.setTimeout(LAUNCHER_READY_TIMEOUT_MS + MOUNT_TIMEOUT_MS + 60_000);

test("the sidecar browser tab mounts the real renderer over the bridge", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "desktop-bridge-e2e-"));
  const userDataDir = path.join(root, "user-data");
  let launcher: ChildProcess | undefined;
  let launcherGroupId: number | undefined;
  let tabApp: ElectronApplication | undefined;
  let tabChild: ChildProcess | undefined;
  let tabGroupId: number | undefined;

  try {
    launcher = spawn(
      process.execPath,
      [
        path.join(DESKTOP_ROOT, "scripts/dev-launch.mjs"),
        "--browser-bridge",
        REUSE_BUILD_ARG,
        "--",
        "--no-sandbox",
        ...gatewayListenGateLaunchArgs(),
        `--user-data-dir=${userDataDir}`,
        ...e2eAppLaunchArgs(false),
      ],
      {
        cwd: DESKTOP_ROOT,
        detached: true,
        env: {
          ...launcherEnv(root),
          ...gatewayListenGateEnv(false, userDataDir),
        },
        stdio: ["ignore", "pipe", "pipe"],
      }
    );
    launcherGroupId = captureProcessGroupId(launcher);
    const launcherOutput = captureLauncherOutput(launcher);
    const launcherChild = launcher;
    const browserUrl =
      await test.step("await the real bridge launcher URL", () =>
        readBrowserUrl(launcherChild, launcherOutput));

    tabApp = await launchElectronOrExplain(
      {
        args: [TAB_HOST_MAIN],
        env: {
          ...process.env,
          CLOSEDLOOP_BRIDGE_TAB_LOCAL_STORAGE_SEED: JSON.stringify(
            RETURNING_INSTALL_LOCAL_STORAGE_SEED
          ),
          CLOSEDLOOP_BRIDGE_TAB_PROFILE: path.join(root, "tab-profile"),
          CLOSEDLOOP_BRIDGE_TAB_URL: browserUrl,
        },
      },
      (prepared) => electron.launch(prepared)
    );
    tabChild = tabApp.process();
    tabGroupId = captureProcessGroupId(tabChild);

    const sidecarApp = tabApp;
    const sidecarChild = tabChild;
    const page = await test.step("await the sidecar first window", () =>
      firstWindowOrExplainExit(sidecarApp.firstWindow(), sidecarChild));
    const crashes: string[] = [];
    const pageErrorKinds: string[] = [];
    page.on("crash", () => crashes.push("the sidecar page crashed"));
    page.on("pageerror", (error) => {
      crashes.push(error.message);
      if (pageErrorKinds.length < 20) {
        pageErrorKinds.push(classifyDesktopPageError(error));
      }
    });

    await page
      .waitForFunction(() => "desktopApi" in globalThis.window, undefined, {
        timeout: MOUNT_TIMEOUT_MS,
      })
      .catch(async (error: unknown) => {
        await test
          .info()
          .attach("sidecar-api-handshake-errors", {
            body: Buffer.from(
              JSON.stringify({
                listenerInstalledAfterFirstWindow: true,
                pageErrorKinds,
              })
            ),
            contentType: "application/json",
          })
          .catch(() => undefined);
        throw new Error(
          `the sidecar never received a desktop API: ${String(error)}\n#root: ${await page
            .locator("#root")
            .innerText()
            .catch(() => "<unreadable>")}\nlauncher:\n${launcherOutput.tail()}`
        );
      });

    await expect(page.getByRole("main"))
      .toBeVisible({ timeout: MOUNT_TIMEOUT_MS })
      .catch((error: unknown) => {
        throw new Error(
          `the sidecar never reached the app shell: ${String(error)}\npage: ${crashes.join("; ")}\nlauncher:\n${launcherOutput.tail()}`
        );
      });
    for (const label of ["Dashboard", "Sessions", "Branches"]) {
      await expect(page.getByRole("link", { name: label })).toBeVisible();
    }
    const mirrored = await page
      .evaluate(async () => {
        const desktopApi = (
          globalThis.window as unknown as {
            desktopApi: {
              getRuntimeStatus: () => Promise<Record<string, unknown>>;
              getSettings: () => Promise<Record<string, unknown>>;
            };
          }
        ).desktopApi;
        const [runtimeStatus, settings] = await Promise.all([
          desktopApi.getRuntimeStatus(),
          desktopApi.getSettings(),
        ]);
        return {
          hasBinaryPaths: Object.hasOwn(settings, "binaryPaths"),
          hasSandboxRoot: Object.hasOwn(runtimeStatus, "sandboxBaseDirectory"),
          port: runtimeStatus.port,
          serverAlive: runtimeStatus.serverAlive,
        };
      })
      .catch((error: unknown) => {
        throw new Error(
          `the mirrored read failed: ${String(error)}\nlauncher:\n${launcherOutput.tail()}`
        );
      });

    expect(typeof mirrored.port).toBe("number");
    expect(mirrored.port).toBeGreaterThan(0);
    expect(mirrored.serverAlive).toBe(true);
    expect(mirrored.hasSandboxRoot).toBe(false);
    expect(mirrored.hasBinaryPaths).toBe(false);
  } finally {
    try {
      if (tabApp) {
        await closeElectronApp(tabApp, tabChild, tabGroupId);
      }
    } finally {
      killProcessGroup(launcher, launcherGroupId);
      fs.rmSync(root, { force: true, recursive: true });
    }
  }
});

type LauncherOutput = { stdout: () => string; tail: () => string };

function captureLauncherOutput(launcher: ChildProcess): LauncherOutput {
  let combined = "";
  let stdout = "";
  launcher.stdout?.on("data", (chunk: Buffer) => {
    stdout += chunk.toString();
    combined += chunk.toString();
  });
  launcher.stderr?.on("data", (chunk: Buffer) => {
    combined += chunk.toString();
  });
  return {
    stdout: () => stdout,
    tail: () => combined.split("\n").slice(-40).join("\n"),
  };
}

function readBrowserUrl(
  launcher: ChildProcess,
  output: LauncherOutput
): Promise<string> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      reject(
        new Error(`dev-launch never printed a browser URL.\n${output.tail()}`)
      );
    }, LAUNCHER_READY_TIMEOUT_MS);
    const poll = setInterval(() => {
      const match = BROWSER_URL_PATTERN.exec(output.stdout());
      if (match) {
        clearTimeout(timeout);
        clearInterval(poll);
        resolve(match[1]);
      }
    }, 250);

    launcher.on("error", (error) => {
      clearTimeout(timeout);
      clearInterval(poll);
      reject(error);
    });
    launcher.on("exit", (code) => {
      clearTimeout(timeout);
      clearInterval(poll);
      reject(
        new Error(
          `dev-launch exited with ${code} before printing a browser URL.\n${output.tail()}`
        )
      );
    });
  });
}
