import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { gatewayLog } from "../src/main/logging/gateway-logger.js";
import { Observability } from "../src/main/telemetry/observability.js";
import { installDesktopUpdateLane } from "../src/main/update/auto-update-wiring.js";
import { DEV_UPDATE_CHECK_DISABLED_ENV } from "../src/main/update/dev-update-check-gate.js";
import type { PackagedUpdateState } from "../src/main/update/packaged-update-state.js";
import { isUpdateBannerVisible } from "../src/renderer/components/update-banner-state.js";
import { deferred } from "./deferred.js";
import {
  COMPUTE_TARGET_ID,
  createWiringLane,
  emit,
  failCheckLikeUpdater,
  type HarnessOptions,
  NETWORK_MESSAGE,
  OFFERED_VERSION,
  PAST_ONE_POLL_MS,
  resetWiringHarness,
  restoreWiringHarness,
  updater,
} from "./helpers/auto-update-wiring-harness.js";
import { STUB_APP_VERSION } from "./helpers/electron-module-stub.js";

vi.mock("electron-updater", async () => {
  const { updater: double } = await import(
    "./helpers/auto-update-wiring-harness.js"
  );
  return { default: { autoUpdater: double.stub }, autoUpdater: double.stub };
});

vi.mock("electron", async () => {
  const stub = await import("./helpers/electron-module-stub.js");
  return { ...stub, default: stub.default };
});

const COMPUTE_TARGET_ID_HEADER = "x-desktop-compute-target-id";
const CLIENT_VERSION_HEADER = "x-desktop-client-version";
const NOTICE_FAILURE = "dialog gone";
const originalGate = process.env[DEV_UPDATE_CHECK_DISABLED_ENV];

beforeEach(() => {
  resetWiringHarness();
  Reflect.deleteProperty(process.env, DEV_UPDATE_CHECK_DISABLED_ENV);
  vi.spyOn(Observability, "electronUpdateFailed").mockImplementation(() => {});
});

afterEach(() => {
  restoreWiringHarness();
  vi.useRealTimers();
  if (originalGate === undefined) {
    Reflect.deleteProperty(process.env, DEV_UPDATE_CHECK_DISABLED_ENV);
  } else {
    process.env[DEV_UPDATE_CHECK_DISABLED_ENV] = originalGate;
  }
});

describe("checkNow on the packaged lane (ISS-14765)", () => {
  it("checks once through the stamping seam and hands the result to the download guard", async () => {
    const checkResult = { isUpdateAvailable: true };
    updater.stub.checkForUpdates.mockImplementationOnce(() =>
      Promise.resolve(checkResult)
    );
    const { deps, downloadGuarded, updateLane } = installLane({
      isPackaged: true,
    });
    const onUpToDate = noticeSpy();

    updateLane.checkNow(onUpToDate);
    await downloadGuarded;
    await settled();

    expect(updater.stub.checkForUpdates).toHaveBeenCalledTimes(1);
    expect(updater.stub.requestHeaders).toEqual({
      [COMPUTE_TARGET_ID_HEADER]: COMPUTE_TARGET_ID,
      [CLIENT_VERSION_HEADER]: STUB_APP_VERSION,
    });
    expect(deps.guardUpdateDownload).toHaveBeenCalledWith(checkResult);
    expect(onUpToDate).not.toHaveBeenCalled();
  });

  it("never arms or replaces the recurring poll", async () => {
    const { deps, downloadGuarded, updateLane } = installLane({
      isPackaged: true,
    });

    updateLane.checkNow(noticeSpy());
    await downloadGuarded;

    expect(deps.setUpdateCheckTimer).not.toHaveBeenCalled();
  });

  it("calls onUpToDate once, after the download guard, when the check it started finds no update", async () => {
    checkFindsNoUpdate();
    const { deps, readState, readBanner, updateLane } = installLane({
      isPackaged: true,
    });
    const noticeShown = deferred();
    const onUpToDate = noticeSpy(noticeShown.resolve);

    updateLane.checkNow(onUpToDate);
    await noticeShown.promise;

    expect(onUpToDate).toHaveBeenCalledTimes(1);
    expect(deps.guardUpdateDownload.mock.invocationCallOrder[0]).toBeLessThan(
      onUpToDate.mock.invocationCallOrder[0] ?? 0
    );
    expect(isUpdateBannerVisible(readBanner())).toBe(false);
    expect(readState().status).toBe("not-available");
  });

  it("does not call onUpToDate when the updater is inactive and no check ran", async () => {
    const { deps, downloadGuarded, updateLane } = installLane({
      isPackaged: true,
    });
    const onUpToDate = noticeSpy();

    updateLane.checkNow(onUpToDate);
    await downloadGuarded;
    await settled();

    expect(deps.guardUpdateDownload).toHaveBeenCalledWith(null);
    expect(onUpToDate).not.toHaveBeenCalled();
  });

  it("surfaces a network failure as the error state at once, where the poll would hold it back", async () => {
    const logged = deferred();
    vi.spyOn(gatewayLog, "error").mockImplementation(() => {
      logged.resolve();
    });
    updater.stub.checkForUpdates.mockImplementationOnce(() =>
      failCheckLikeUpdater(NETWORK_MESSAGE)
    );
    const { deps, readState, readBanner, updateLane } = installLane({
      isPackaged: true,
    });
    const onUpToDate = noticeSpy();

    updateLane.checkNow(onUpToDate);
    await logged.promise;
    await settled();

    expect(readState()).toMatchObject({
      status: "error",
      available: false,
      downloaded: false,
      error: NETWORK_MESSAGE,
    });
    expect(readBanner().status).toBe("error");
    expect(Observability.electronUpdateFailed).toHaveBeenCalledTimes(1);
    expect(deps.guardUpdateDownload).not.toHaveBeenCalled();
    expect(onUpToDate).not.toHaveBeenCalled();
  });

  it("leaves an update already in flight alone when the check fails", async () => {
    const logged = deferred();
    vi.spyOn(gatewayLog, "error").mockImplementation(() => {
      logged.resolve();
    });
    updater.stub.checkForUpdates.mockImplementationOnce(() =>
      failCheckLikeUpdater(NETWORK_MESSAGE)
    );
    const downloaded: PackagedUpdateState = {
      status: "downloaded",
      available: true,
      downloaded: true,
      version: OFFERED_VERSION,
    };
    const { deps, readState, updateLane } = installLane({
      isPackaged: true,
      initialState: downloaded,
    });
    const onUpToDate = noticeSpy();

    updateLane.checkNow(onUpToDate);
    await logged.promise;
    await settled();

    expect(readState()).toEqual(downloaded);
    expect(deps.notifyPackagedUpdateStatus).not.toHaveBeenCalled();
    expect(onUpToDate).not.toHaveBeenCalled();
  });

  it.each([
    {
      name: "rejects",
      onUpToDate: () => Promise.reject(new Error(NOTICE_FAILURE)),
    },
    {
      name: "throws",
      onUpToDate: (): Promise<unknown> => {
        throw new Error(NOTICE_FAILURE);
      },
    },
  ])(
    "keeps a notice that $name from reading as a failed check",
    async ({ onUpToDate }) => {
      const logged = deferred<string>();
      vi.spyOn(gatewayLog, "error").mockImplementation((_tag, message) => {
        logged.resolve(String(message));
      });
      checkFindsNoUpdate();
      const { deps, readState, readBanner, updateLane } = installLane({
        isPackaged: true,
      });

      updateLane.checkNow(onUpToDate);

      expect(await logged.promise).toContain(NOTICE_FAILURE);
      expect(isUpdateBannerVisible(readBanner())).toBe(false);
      expect(readState().status).toBe("not-available");
      expect(deps.notifyPackagedUpdateStatus).toHaveBeenCalledTimes(1);
    }
  );

  it("never calls onUpToDate for the boot check or the poll, even after a menu check did", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    checkFindsNoUpdate({ every: true });
    const { deps, updateLane } = installLane({ isPackaged: true });
    const noticeShown = deferred();
    const onUpToDate = noticeSpy(noticeShown.resolve);

    updateLane.checkNow(onUpToDate);
    await noticeShown.promise;
    updateLane.startChecks();
    await settled();
    vi.advanceTimersByTime(PAST_ONE_POLL_MS);
    await settled();

    expect(updater.stub.checkForUpdates).toHaveBeenCalledTimes(3);
    expect(deps.guardUpdateDownload).toHaveBeenCalledTimes(3);
    expect(onUpToDate).toHaveBeenCalledTimes(1);
  });

  it("calls onUpToDate once when the menu check joins the poll's check in flight", async () => {
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const shared = deferred<unknown>();
    updater.stub.checkForUpdates
      .mockImplementationOnce(() =>
        Promise.resolve({ isUpdateAvailable: true })
      )
      .mockImplementation(() => shared.promise);
    const { deps, updateLane } = installLane({ isPackaged: true });
    const noticeShown = deferred();
    const onUpToDate = noticeSpy(noticeShown.resolve);

    updateLane.startChecks();
    await settled();
    vi.advanceTimersByTime(PAST_ONE_POLL_MS);
    updateLane.checkNow(onUpToDate);
    emit("update-not-available", { version: STUB_APP_VERSION });
    shared.resolve({ isUpdateAvailable: false });
    await noticeShown.promise;
    await settled();

    expect(updater.stub.checkForUpdates).toHaveBeenCalledTimes(3);
    expect(deps.guardUpdateDownload).toHaveBeenCalledTimes(3);
    expect(onUpToDate).toHaveBeenCalledTimes(1);
  });
});

describe("checkNow on the dev lane (ISS-14765)", () => {
  it("probes once and nudges the renderer when main is ahead, without arming a poll", async () => {
    const { deps, devUpdateNudged, updateLane } = installLane({
      isPackaged: false,
      devUpdateAvailable: () => Promise.resolve({ updateAvailable: true }),
    });

    updateLane.checkNow(noticeSpy());
    await devUpdateNudged;

    expect(deps.checkForUpdate).toHaveBeenCalledTimes(1);
    expect(deps.notifyRendererDevUpdateReady).toHaveBeenCalledTimes(1);
    expect(deps.setUpdateCheckTimer).not.toHaveBeenCalled();
    expect(updater.stub.checkForUpdates).not.toHaveBeenCalled();
  });

  it("does not call onUpToDate when main is not ahead", async () => {
    const { deps, updateLane } = installLane({ isPackaged: false });
    const onUpToDate = noticeSpy();

    updateLane.checkNow(onUpToDate);
    await settled();

    expect(deps.checkForUpdate).toHaveBeenCalledTimes(1);
    expect(deps.notifyRendererDevUpdateReady).not.toHaveBeenCalled();
    expect(onUpToDate).not.toHaveBeenCalled();
  });

  it("does nothing when the launch turned the dev check off", async () => {
    process.env[DEV_UPDATE_CHECK_DISABLED_ENV] = "1";
    const { deps, updateLane } = installLane({
      isPackaged: false,
      devUpdateAvailable: () => Promise.resolve({ updateAvailable: true }),
    });
    const onUpToDate = noticeSpy();

    updateLane.checkNow(onUpToDate);
    await settled();

    expect(deps.checkForUpdate).not.toHaveBeenCalled();
    expect(deps.notifyRendererDevUpdateReady).not.toHaveBeenCalled();
    expect(updater.stub.checkForUpdates).not.toHaveBeenCalled();
    expect(onUpToDate).not.toHaveBeenCalled();
  });
});

function installLane(options: HarnessOptions) {
  const lane = createWiringLane(options);
  return { ...lane, updateLane: installDesktopUpdateLane(lane.deps) };
}

function noticeSpy(onCall: () => void = () => undefined) {
  return vi.fn((): Promise<unknown> => {
    onCall();
    return Promise.resolve();
  });
}

function checkFindsNoUpdate({ every = false }: { every?: boolean } = {}) {
  const answer = () => {
    emit("update-not-available", { version: STUB_APP_VERSION });
    return Promise.resolve({ isUpdateAvailable: false });
  };
  if (every) {
    updater.stub.checkForUpdates.mockImplementation(answer);
  } else {
    updater.stub.checkForUpdates.mockImplementationOnce(answer);
  }
}

function settled(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}
