import { type ChildProcess, spawnSync } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { finished } from "node:stream/promises";
import { _electron as electron, type Page } from "@playwright/test";
import {
  closeElectronApp,
  discardPartialLaunch,
} from "../e2e/helpers/desktop-app";
import {
  firstWindowOrExplainExit,
  launchElectronOrExplain,
} from "../e2e/helpers/electron-launch-attribution";
import { DESKTOP_MAIN_BUNDLE } from "../e2e/helpers/electron-launch-preflight";
import { captureProcessGroupId } from "../e2e/helpers/process-group-kill";
import type { MockCloudServer } from "./mock-cloud-server";
import {
  MOCK_GATEWAY_ID,
  MOCK_ORGANIZATION_ID,
  MOCK_REFRESH_TOKEN,
  MOCK_USER_ID,
} from "./soak-cloud-fixture";
import {
  establishPageReadPopulation,
  type PageReadRendererMark,
  type PageReadSample,
  raceReadAgainstDeadline,
  recordPageReadSample,
} from "./soak-page-read";
import { log, sleep } from "./soak-support";
import type { AuthBlobs, LaunchedSoakApp, PageReadStats } from "./soak-types";

export type SoakElectronLauncher = typeof electron.launch;
type SoakCloudOrigins = Pick<MockCloudServer, "apiOrigin">;

type LaunchSoakAppDependencies = {
  launchElectron: SoakElectronLauncher;
  firstWindowTimeoutMs?: number;
};

const REAL_LAUNCH_SOAK_APP_DEPENDENCIES: LaunchSoakAppDependencies = {
  launchElectron: (options = {}) =>
    launchElectronOrExplain(options, (prepared) => electron.launch(prepared)),
};

export const MAIN_JS = DESKTOP_MAIN_BUNDLE;

const TOKEN_EXPIRY = "2027-12-31T00:00:00.000Z";
const RENDERER_PAGE_READ_MARK_KEY = "__soakPageReadMark";
let pageReadSeq = 0;
const AUTH_DEADLINE_MS = 60_000;
const HELLO_DEADLINE_MS = 60_000;
const FIRST_WINDOW_TIMEOUT_MS = 180_000;

const OOM_SIGNATURES = [
  "Ineffective mark-compacts",
  "JavaScript heap out of memory",
  "Reached heap limit",
  "FATAL ERROR",
];
const OOM_SIGNATURE_CARRY_CHARS = 128;

function failedFirstWindowError(
  failure: unknown,
  oomHits: ReadonlySet<string>,
  userDataDir: string
): Error {
  const diagnosis =
    failure instanceof Error
      ? (failure.stack ?? failure.message)
      : String(failure);
  const signatures = [...oomHits];
  return new Error(
    `${diagnosis}\n[desktop-soak] OOM signatures observed before first window: ${signatures.length > 0 ? signatures.join(", ") : "none"}\n[desktop-soak] Cycle-owned profile: ${userDataDir}`,
    { cause: failure }
  );
}

export async function bootstrapAuthBlobs(
  workRoot: string,
  homes: Record<string, string>
): Promise<AuthBlobs> {
  const cacheDir = path.join(workRoot, "auth-template");
  const sessionFile = path.join(cacheDir, "desktop-session.json");
  const signingKeysFile = path.join(
    cacheDir,
    "desktop-gateway-signing-keys.json"
  );
  if (fs.existsSync(sessionFile) && fs.existsSync(signingKeysFile)) {
    log("auth blobs: reusing cached template");
    return { sessionFile, signingKeysFile };
  }
  fs.mkdirSync(cacheDir, { recursive: true });
  const bootProfile = fs.mkdtempSync(path.join(workRoot, "auth-boot-"));
  log("auth blobs: bootstrap launch to encrypt session via safeStorage");
  const app = await launchElectronOrExplain(
    {
      args: [MAIN_JS, `--user-data-dir=${bootProfile}`],
      env: {
        ...process.env,
        ...homes,
        CLOSEDLOOP_DISABLE_AUTO_UPDATE: "1",
        ELECTRON_DISABLE_SECURITY_WARNINGS: "1",
        OTEL_SDK_DISABLED: "1",
      },
    },
    (prepared) => electron.launch(prepared)
  );
  try {
    const { privateKey } = generateKeyPairSync("ed25519");
    const privateKeyPkcs8Pem = privateKey
      .export({ format: "pem", type: "pkcs8" })
      .toString();
    const encrypted = await app.evaluate(
      ({ safeStorage }, payload) => {
        if (!safeStorage.isEncryptionAvailable()) {
          throw new Error("safeStorage unavailable — cannot seed auth");
        }
        return {
          session: safeStorage
            .encryptString(payload.serializedSession)
            .toString("base64"),
          signingKey: safeStorage
            .encryptString(payload.privateKeyPkcs8Pem)
            .toString("base64"),
        };
      },
      {
        privateKeyPkcs8Pem,
        serializedSession: JSON.stringify({
          refreshToken: MOCK_REFRESH_TOKEN,
          refreshTokenExpiresAt: TOKEN_EXPIRY,
          userId: MOCK_USER_ID,
          organizationId: MOCK_ORGANIZATION_ID,
          gatewayId: MOCK_GATEWAY_ID,
        }),
      }
    );
    fs.writeFileSync(
      sessionFile,
      JSON.stringify({ encryptedSession: encrypted.session }),
      "utf8"
    );
    fs.writeFileSync(
      signingKeysFile,
      JSON.stringify({
        encryptedPrivateKeysByGatewayId: {
          [MOCK_GATEWAY_ID]: encrypted.signingKey,
        },
      }),
      "utf8"
    );
  } finally {
    await app.close().catch(() => undefined);
    fs.rmSync(bootProfile, { recursive: true, force: true });
  }
  return { sessionFile, signingKeysFile };
}

export function seedProfile(
  userDataDir: string,
  snapshot: string,
  mock: MockCloudServer,
  auth: AuthBlobs
): void {
  fs.mkdirSync(userDataDir, { recursive: true });
  const clone = spawnSync("cp", [
    "-c",
    snapshot,
    path.join(userDataDir, "agent-dashboard.sqlite"),
  ]);
  if (clone.status !== 0) {
    throw new Error(`cp -c snapshot failed: ${clone.stderr?.toString()}`);
  }
  fs.copyFileSync(
    auth.sessionFile,
    path.join(userDataDir, "desktop-session.json")
  );
  fs.copyFileSync(
    auth.signingKeysFile,
    path.join(userDataDir, "desktop-gateway-signing-keys.json")
  );
  const settings = {
    activeConfigId: "soak-profile",
    apiOrigin: mock.apiOrigin,
    webAppOrigin: "http://127.0.0.1:3000",
    cloudConnectionEnabled: true,
    transcriptSyncEnabled: false,
    dataSyncLevel: "metadata",
    syncObservabilityTier: "metadata",
    onboardingCompleted: true,
    savedConfigs: [
      {
        apiOrigin: mock.apiOrigin,
        gatewayId: MOCK_GATEWAY_ID,
        id: "soak-profile",
        name: "Soak Harness",
        webAppOrigin: "http://127.0.0.1:3000",
      },
    ],
  };
  fs.writeFileSync(
    path.join(userDataDir, "desktop-settings.json"),
    JSON.stringify(settings, null, 2),
    "utf8"
  );
}

export async function launchSoakApp(
  userDataDir: string,
  mock: SoakCloudOrigins,
  homes: Record<string, string>,
  stdioLogPath: string,
  dependencies: LaunchSoakAppDependencies = REAL_LAUNCH_SOAK_APP_DEPENDENCIES
): Promise<LaunchedSoakApp> {
  const oomHits = new Set<string>();
  const stdioLog = fs.createWriteStream(stdioLogPath, { flags: "a" });
  let carry = "";
  const record = (chunk: Buffer): void => {
    const text = chunk.toString("utf8");
    stdioLog.write(text);
    const scanned = carry + text;
    for (const signature of OOM_SIGNATURES) {
      if (scanned.includes(signature)) {
        oomHits.add(signature);
      }
    }
    carry = scanned.slice(-OOM_SIGNATURE_CARRY_CHARS);
  };
  const app = await dependencies.launchElectron({
    args: [MAIN_JS, `--user-data-dir=${userDataDir}`],
    env: {
      ...process.env,
      ...homes,
      CLOSEDLOOP_DISABLE_AUTO_UPDATE: "1",
      ELECTRON_DISABLE_SECURITY_WARNINGS: "1",
      OTEL_SDK_DISABLED: "1",
      CL_AUTH_API_ORIGIN: mock.apiOrigin,
      CLOSEDLOOP_API_KEY: "sk_live_soak_harness_fake_key",
    },
  });
  const child: ChildProcess = app.process();
  const groupId = captureProcessGroupId(child);
  const childClosed = new Promise<void>((resolve) =>
    child.once("close", resolve)
  );
  child.stderr?.on("data", record);
  child.stdout?.on("data", record);
  const windowWaitStart = Date.now();
  let page: Page;
  try {
    page = await firstWindowOrExplainExit(
      app.firstWindow({
        timeout: dependencies.firstWindowTimeoutMs ?? FIRST_WINDOW_TIMEOUT_MS,
      }),
      child
    );
  } catch (failure) {
    await discardPartialLaunch(async () => {
      let closeTimeout: NodeJS.Timeout | undefined;
      try {
        await closeElectronApp(app, child, groupId);
        await Promise.race([
          childClosed,
          new Promise<never>((_resolve, reject) => {
            closeTimeout = setTimeout(
              () =>
                reject(
                  new Error("Soak child stdio did not close within 5000ms")
                ),
              5000
            );
          }),
        ]);
      } finally {
        clearTimeout(closeTimeout);
        child.stderr?.off("data", record);
        child.stdout?.off("data", record);
        stdioLog.end();
        await finished(stdioLog);
      }
    });
    throw failedFirstWindowError(failure, oomHits, userDataDir);
  }
  await page.waitForLoadState("domcontentloaded");
  log(`app window ready in ${Date.now() - windowWaitStart}ms`);
  return { app, page, oomHits, child };
}

export function isAppAlive(launched: LaunchedSoakApp): boolean {
  return launched.child.exitCode === null && launched.child.signalCode === null;
}

export async function waitForAuthenticated(page: Page): Promise<void> {
  const deadline = Date.now() + AUTH_DEADLINE_MS;
  for (;;) {
    const state = await page
      .evaluate(() =>
        (
          window as unknown as {
            desktopApi: {
              getDesktopAuthState: () => Promise<{ status: string }>;
            };
          }
        ).desktopApi.getDesktopAuthState()
      )
      .catch(() => null);
    if (state?.status === "authenticated") {
      return;
    }
    if (Date.now() > deadline) {
      throw new Error(
        `auth did not reach authenticated within ${AUTH_DEADLINE_MS}ms (last: ${JSON.stringify(state)})`
      );
    }
    await sleep(1000);
  }
}

export async function waitForHello(mock: MockCloudServer): Promise<void> {
  const deadline = Date.now() + HELLO_DEADLINE_MS;
  for (;;) {
    if (mock.stats().helloCount > 0) {
      return;
    }
    if (Date.now() > deadline) {
      throw new Error(
        `compute-target registration not received within ${HELLO_DEADLINE_MS}ms`
      );
    }
    await sleep(1000);
  }
}

function readPageDataOnce(page: Page): Promise<PageReadSample> {
  const startedAt = Date.now();
  pageReadSeq += 1;
  const readId = `page-read-${pageReadSeq}`;
  const evaluation = page.evaluate(
    async ({ markKey, readId: id }) => {
      const w = window as unknown as {
        desktopApi: {
          agentSessionsApi: { pageData: (query: unknown) => Promise<unknown> };
        };
      } & Record<string, PageReadRendererMark | undefined>;
      const startedAt = Date.now();
      const mark: PageReadRendererMark = {
        readId: id,
        settledAt: null,
        startedAt,
      };
      w[markKey] = mark;
      const rendererStartedAt = performance.now();
      try {
        const value = await w.desktopApi.agentSessionsApi.pageData({
          quality: "all",
        });
        mark.settledAt = Date.now();
        return {
          value,
          rendererMs: performance.now() - rendererStartedAt,
          rendererStartedAt: startedAt,
        };
      } catch (error) {
        mark.settledAt = Date.now();
        throw error;
      }
    },
    { markKey: RENDERER_PAGE_READ_MARK_KEY, readId }
  );
  return raceReadAgainstDeadline({
    evaluation,
    readId,
    startedAt,
    now: () => Date.now(),
    sleep,
    readRendererMark: () => readRendererMark(page),
  });
}

async function readRendererMark(
  page: Page
): Promise<PageReadRendererMark | null> {
  try {
    const mark = await page.evaluate(
      (markKey) =>
        (window as unknown as Record<string, PageReadRendererMark | undefined>)[
          markKey
        ] ?? null,
      RENDERER_PAGE_READ_MARK_KEY
    );
    return mark === null
      ? null
      : {
          readId: mark.readId,
          settledAt: mark.settledAt,
          startedAt: mark.startedAt ?? null,
        };
  } catch {
    return null;
  }
}

export function establishSoakPageReadPopulation(
  page: Page,
  stats: PageReadStats
): Promise<number | null> {
  return establishPageReadPopulation(() => readPageDataOnce(page), stats);
}

export async function probePageRead(
  page: Page,
  stats: PageReadStats
): Promise<void> {
  try {
    recordPageReadSample(stats, await readPageDataOnce(page));
  } catch {
    stats.errors += 1;
  }
}

export function findDbHostPids(
  userDataDir: string,
  appPid: number | undefined
): number[] {
  const db = path.join(userDataDir, "agent-dashboard.sqlite");
  const lsof = spawnSync("lsof", ["-t", "--", db, `${db}-wal`, `${db}-shm`], {
    encoding: "utf8",
  });
  const pids = [
    ...new Set(
      (lsof.stdout ?? "")
        .split("\n")
        .map((line) => Number(line.trim()))
        .filter((pid) => Number.isInteger(pid) && pid > 0 && pid !== appPid)
    ),
  ];
  return pids.filter((pid) => {
    const ps = spawnSync("ps", ["-o", "command=", "-p", String(pid)], {
      encoding: "utf8",
    });
    const command = ps.stdout ?? "";
    return (
      command.includes("--type=utility") &&
      command.includes("node.mojom.NodeService") &&
      command.includes(userDataDir)
    );
  });
}
