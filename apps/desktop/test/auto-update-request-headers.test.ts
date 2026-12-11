import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, test, vi } from "vitest";
import type { DesktopUpdateWiringDeps } from "../src/main/update/auto-update-wiring.js";
import { FAKE_UPDATE_FEED_ENV } from "../src/main/update/fake-update-feed.js";
import {
  createInitialPackagedUpdateState,
  mergePackagedUpdateState,
  toPackagedUpdateStatusPayload,
} from "../src/main/update/packaged-update-state.js";
import {
  INITIAL_UPDATE_BANNER_STATE,
  isUpdateApplyEnabled,
  isUpdateBannerVisible,
  reduceUpdateAvailableEvent,
  reduceUpdateStatusEvent,
} from "../src/renderer/components/update-banner-state.js";
import {
  resetElectronModuleStub,
  STUB_APP_VERSION,
  setElectronAppIsPackaged,
} from "./helpers/electron-module-stub.js";
import { createUpdateTelemetryDouble } from "./helpers/update-telemetry-double.js";

const COMPUTE_TARGET_ID_HEADER = "x-desktop-compute-target-id";
const CLIENT_VERSION_HEADER = "x-desktop-client-version";
const COMPUTE_TARGET_ID = "01a06a86-56fa-7213-ae2d-3f5fe0932ec5";
const SECOND_COMPUTE_TARGET_ID = "01a06a87-4bbd-71ff-b6a4-c259f8073bba";
const FAKE_FEED_URL = "http://127.0.0.1:65535/fake-feed";
const PAST_ONE_POLL_MS = 5 * 60 * 1000 + 1;
const NEVER_STAMPED = Symbol("never stamped");
const UNCLASSIFIED_HEADER = "x-desktop-future-header";

const autoUpdaterStub = {
  logger: null as unknown,
  autoDownload: false,
  autoInstallOnAppQuit: false,
  forceDevUpdateConfig: false,
  requestHeaders: NEVER_STAMPED as unknown,
  on: vi.fn(),
  listeners: vi.fn((event: string) =>
    autoUpdaterStub.on.mock.calls
      .filter(([name]) => name === event)
      .map(([, handler]) => handler)
  ),
  setFeedURL: vi.fn(),
  checkForUpdates: vi.fn(() => Promise.resolve(null)),
};

vi.mock("electron-updater", () => ({
  default: { autoUpdater: autoUpdaterStub },
  autoUpdater: autoUpdaterStub,
}));

vi.mock("electron", async () => {
  const stub = await import("./helpers/electron-module-stub.js");
  return { ...stub, default: stub.default };
});

const { checkForStampedUpdates, installDesktopUpdateLane } = await import(
  "../src/main/update/auto-update-wiring.js"
);

let timers: NodeJS.Timeout[] = [];

type WiringHarnessOptions = {
  isPackaged?: boolean;
  fakeFeed?: boolean;
  getComputeTargetId?: () => string | null;
};

function startWiring(options: WiringHarnessOptions = {}) {
  setElectronAppIsPackaged(options.isPackaged ?? true);
  if (options.fakeFeed === true) {
    process.env[FAKE_UPDATE_FEED_ENV] = FAKE_FEED_URL;
  }
  const lane = wiringDeps(options.getComputeTargetId);
  installDesktopUpdateLane(lane.deps).startChecks();
  return lane;
}

function wiringDeps(
  getComputeTargetId: () => string | null = () => COMPUTE_TARGET_ID
) {
  let state = createInitialPackagedUpdateState();
  let banner = INITIAL_UPDATE_BANNER_STATE;
  const telemetry = createUpdateTelemetryDouble();
  const checkForUpdate = vi.fn(() =>
    Promise.resolve({ updateAvailable: false })
  );
  const deps: DesktopUpdateWiringDeps = {
    getPackagedUpdateState: () => state,
    setPackagedUpdateState: (patch) => {
      state = mergePackagedUpdateState(state, patch);
    },
    notifyPackagedUpdateStatus: () => {
      banner = reduceUpdateStatusEvent(
        banner,
        toPackagedUpdateStatusPayload(state)
      );
    },
    handleUpdateInstallBlocked: vi.fn(),
    guardUpdateDownload: vi.fn(),
    sendUpdateAvailableToRenderer: (payload) => {
      banner = reduceUpdateAvailableEvent(banner, payload);
    },
    checkForUpdate,
    getComputeTargetId,
    notifyRendererDevUpdateReady: vi.fn(),
    getUpdateCheckTimer: () => null,
    setUpdateCheckTimer: (timer) => {
      timers.push(timer);
    },
    updateTelemetry: telemetry,
  };
  return {
    deps,
    checkForUpdate,
    telemetry,
    readState: () => state,
    readBanner: () => banner,
  };
}

function stampedHeaders(): Record<string, string> | typeof NEVER_STAMPED {
  return autoUpdaterStub.requestHeaders as
    | Record<string, string>
    | typeof NEVER_STAMPED;
}

beforeEach(() => {
  resetElectronModuleStub();
  autoUpdaterStub.requestHeaders = NEVER_STAMPED;
  autoUpdaterStub.autoDownload = false;
  autoUpdaterStub.autoInstallOnAppQuit = false;
  autoUpdaterStub.forceDevUpdateConfig = false;
  autoUpdaterStub.on.mockClear();
  autoUpdaterStub.setFeedURL.mockClear();
  autoUpdaterStub.checkForUpdates.mockClear();
  Reflect.deleteProperty(process.env, FAKE_UPDATE_FEED_ENV);
});

afterEach(() => {
  for (const timer of timers) {
    clearInterval(timer);
  }
  timers = [];
  vi.useRealTimers();
  Reflect.deleteProperty(process.env, FAKE_UPDATE_FEED_ENV);
  resetElectronModuleStub();
});

describe("packaged updater request headers", () => {
  test("stamps the compute-target id and the client version on the boot check", () => {
    startWiring({ isPackaged: true });

    assert.deepEqual(stampedHeaders(), {
      [COMPUTE_TARGET_ID_HEADER]: COMPUTE_TARGET_ID,
      [CLIENT_VERSION_HEADER]: STUB_APP_VERSION,
    });
    assert.equal(autoUpdaterStub.checkForUpdates.mock.calls.length, 1);
  });

  test("stamps no compute-target id when this install has none", () => {
    startWiring({ isPackaged: true, getComputeTargetId: () => null });

    const headers = stampedHeaders();
    assert.notEqual(headers, NEVER_STAMPED);
    assert.deepEqual(headers, { [CLIENT_VERSION_HEADER]: STUB_APP_VERSION });
  });

  test("re-reads the compute target on the poll rather than caching the boot value", () => {
    vi.useFakeTimers();
    let current: string | null = null;

    startWiring({ isPackaged: true, getComputeTargetId: () => current });
    assert.deepEqual(stampedHeaders(), {
      [CLIENT_VERSION_HEADER]: STUB_APP_VERSION,
    });

    current = SECOND_COMPUTE_TARGET_ID;
    vi.advanceTimersByTime(PAST_ONE_POLL_MS);

    assert.deepEqual(stampedHeaders(), {
      [COMPUTE_TARGET_ID_HEADER]: SECOND_COMPUTE_TARGET_ID,
      [CLIENT_VERSION_HEADER]: STUB_APP_VERSION,
    });
    assert.equal(autoUpdaterStub.checkForUpdates.mock.calls.length, 2);
  });

  test("still checks for updates when resolving the compute target throws", () => {
    startWiring({
      isPackaged: true,
      getComputeTargetId: () => {
        throw new Error("store not ready");
      },
    });

    assert.deepEqual(stampedHeaders(), {
      [CLIENT_VERSION_HEADER]: STUB_APP_VERSION,
    });
    assert.equal(autoUpdaterStub.checkForUpdates.mock.calls.length, 1);
  });
});

describe("unpackaged wiring paths", () => {
  test("stamps the same headers on the unpackaged fake-feed path", () => {
    startWiring({ isPackaged: false, fakeFeed: true });

    assert.deepEqual(stampedHeaders(), {
      [COMPUTE_TARGET_ID_HEADER]: COMPUTE_TARGET_ID,
      [CLIENT_VERSION_HEADER]: STUB_APP_VERSION,
    });
  });

  test("leaves the fake-feed seam itself unchanged", () => {
    startWiring({ isPackaged: false, fakeFeed: true });

    assert.deepEqual(autoUpdaterStub.setFeedURL.mock.calls, [
      [{ provider: "generic", url: FAKE_FEED_URL }],
    ]);
    assert.equal(autoUpdaterStub.forceDevUpdateConfig, true);
    assert.equal(autoUpdaterStub.autoDownload, false);
    assert.equal(autoUpdaterStub.autoInstallOnAppQuit, false);
  });

  test("stamps nothing on the dev git-probe path, which reaches no feed", () => {
    const { checkForUpdate } = startWiring({
      isPackaged: false,
      fakeFeed: false,
    });

    assert.equal(stampedHeaders(), NEVER_STAMPED);
    assert.equal(autoUpdaterStub.checkForUpdates.mock.calls.length, 0);
    assert.equal(checkForUpdate.mock.calls.length, 1);
  });
});

describe("manual checks routed through the same seam", () => {
  test("a manual check re-stamps rather than inheriting the boot check's headers", async () => {
    let current: string | null = null;
    startWiring({ isPackaged: true, getComputeTargetId: () => current });
    assert.deepEqual(stampedHeaders(), {
      [CLIENT_VERSION_HEADER]: STUB_APP_VERSION,
    });

    current = SECOND_COMPUTE_TARGET_ID;
    await checkForStampedUpdates(() => current);

    assert.deepEqual(stampedHeaders(), {
      [COMPUTE_TARGET_ID_HEADER]: SECOND_COMPUTE_TARGET_ID,
      [CLIENT_VERSION_HEADER]: STUB_APP_VERSION,
    });
    assert.equal(autoUpdaterStub.checkForUpdates.mock.calls.length, 2);
  });

  test("a manual check drops a target that has gone away", async () => {
    startWiring({ isPackaged: true });
    assert.deepEqual(stampedHeaders(), {
      [COMPUTE_TARGET_ID_HEADER]: COMPUTE_TARGET_ID,
      [CLIENT_VERSION_HEADER]: STUB_APP_VERSION,
    });

    await checkForStampedUpdates(() => null);

    assert.deepEqual(stampedHeaders(), {
      [CLIENT_VERSION_HEADER]: STUB_APP_VERSION,
    });
  });
});

describe("headers a cross-origin download can receive", () => {
  test("the compute-target id is off the shared property before a download reads it", () => {
    startWiring({ isPackaged: true });

    assert.deepEqual(stampedHeaders(), {
      [COMPUTE_TARGET_ID_HEADER]: COMPUTE_TARGET_ID,
      [CLIENT_VERSION_HEADER]: STUB_APP_VERSION,
    });

    emitUpdateAvailable();

    assert.deepEqual(stampedHeaders(), {
      [CLIENT_VERSION_HEADER]: STUB_APP_VERSION,
    });
  });

  test("narrowing does not depend on the state-machine handler running", () => {
    startWiring({ isPackaged: true });

    const [narrowing] = updateAvailableHandlers();
    narrowing(UPDATE_AVAILABLE_INFO);

    assert.deepEqual(stampedHeaders(), {
      [CLIENT_VERSION_HEADER]: STUB_APP_VERSION,
    });
  });

  test("a header nothing classified never reaches the download leg", () => {
    startWiring({ isPackaged: true });

    autoUpdaterStub.requestHeaders = {
      [UNCLASSIFIED_HEADER]: "whatever-the-next-person-adds",
    };
    assert.deepEqual(stampedHeaders(), {
      [UNCLASSIFIED_HEADER]: "whatever-the-next-person-adds",
    });

    emitUpdateAvailable();

    assert.deepEqual(stampedHeaders(), {});
  });

  test("the next check re-rings the feed rather than staying narrowed", async () => {
    startWiring({ isPackaged: true });
    emitUpdateAvailable();
    assert.deepEqual(stampedHeaders(), {
      [CLIENT_VERSION_HEADER]: STUB_APP_VERSION,
    });

    await checkForStampedUpdates(() => SECOND_COMPUTE_TARGET_ID);

    assert.deepEqual(stampedHeaders(), {
      [COMPUTE_TARGET_ID_HEADER]: SECOND_COMPUTE_TARGET_ID,
      [CLIENT_VERSION_HEADER]: STUB_APP_VERSION,
    });
  });
});

describe("a check issued before the boot wiring has run", () => {
  test("installs the narrowing itself rather than downloading unprotected", async () => {
    await checkForStampedUpdates(() => COMPUTE_TARGET_ID);

    assert.deepEqual(stampedHeaders(), {
      [COMPUTE_TARGET_ID_HEADER]: COMPUTE_TARGET_ID,
      [CLIENT_VERSION_HEADER]: STUB_APP_VERSION,
    });
    assert.ok(
      updateAvailableHandlers().length > 0,
      "the check installed no update-available listener, so autoDownload would carry the stamped id onto the cross-origin download"
    );

    emitUpdateAvailable();

    assert.deepEqual(stampedHeaders(), {
      [CLIENT_VERSION_HEADER]: STUB_APP_VERSION,
    });
  });

  test("adds no listener the boot wiring or a later poll would duplicate", async () => {
    startWiring({ isPackaged: true });
    const afterBoot = updateAvailableHandlers().length;
    assert.ok(afterBoot > 0, "the boot wiring registered no listener at all");

    await checkForStampedUpdates(() => COMPUTE_TARGET_ID);
    await checkForStampedUpdates(() => SECOND_COMPUTE_TARGET_ID);

    assert.equal(updateAvailableHandlers().length, afterBoot);
  });
});

describe("an update found before boot starts the checks (ISS-10291)", () => {
  test("reaches the state machine, its telemetry and the banner", async () => {
    setElectronAppIsPackaged(true);
    const lane = wiringDeps();
    installDesktopUpdateLane(lane.deps);
    assert.equal(autoUpdaterStub.checkForUpdates.mock.calls.length, 0);

    autoUpdaterStub.checkForUpdates.mockImplementationOnce(() => {
      emitUpdaterEvent("update-available", UPDATE_AVAILABLE_INFO);
      return Promise.resolve(null);
    });
    await checkForStampedUpdates(() => COMPUTE_TARGET_ID);

    assert.equal(lane.readState().status, "available");
    assert.deepEqual(lane.telemetry.available.mock.calls, [
      [UPDATE_AVAILABLE_INFO.version],
    ]);
    assert.ok(isUpdateBannerVisible(lane.readBanner()));

    emitUpdaterEvent("update-downloaded", UPDATE_AVAILABLE_INFO);

    assert.deepEqual(lane.telemetry.downloadSucceeded.mock.calls, [
      [UPDATE_AVAILABLE_INFO.version],
    ]);
    assert.ok(isUpdateApplyEnabled(lane.readBanner()));
    assert.equal(lane.readBanner().version, UPDATE_AVAILABLE_INFO.version);
  });

  test("an update the boot check finds reaches them exactly once", () => {
    autoUpdaterStub.checkForUpdates.mockImplementationOnce(() => {
      emitUpdaterEvent("update-available", UPDATE_AVAILABLE_INFO);
      return Promise.resolve(null);
    });
    const lane = startWiring({ isPackaged: true });
    emitUpdaterEvent("update-downloaded", UPDATE_AVAILABLE_INFO);

    assert.deepEqual(lane.telemetry.available.mock.calls, [
      [UPDATE_AVAILABLE_INFO.version],
    ]);
    assert.deepEqual(lane.telemetry.downloadSucceeded.mock.calls, [
      [UPDATE_AVAILABLE_INFO.version],
    ]);
    assert.ok(isUpdateApplyEnabled(lane.readBanner()));
  });
});

const UPDATE_AVAILABLE_INFO = { version: "99.0.0" };

function updateAvailableHandlers(): ((info: { version: string }) => void)[] {
  const handlers: ((info: { version: string }) => void)[] = [];
  for (const [event, handler] of autoUpdaterStub.on.mock.calls) {
    if (event === "update-available" && typeof handler === "function") {
      handlers.push(handler);
    }
  }
  return handlers;
}

function emitUpdateAvailable(): void {
  emitUpdaterEvent("update-available", UPDATE_AVAILABLE_INFO);
}

function emitUpdaterEvent(event: string, payload: unknown): void {
  for (const [name, handler] of autoUpdaterStub.on.mock.calls) {
    if (name === event && typeof handler === "function") {
      handler(payload);
    }
  }
}
