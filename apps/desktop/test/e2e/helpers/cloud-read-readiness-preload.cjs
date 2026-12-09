"use strict";

const { ipcMain } = require("electron");

const RUNTIME_STATUS_CHANNEL = "desktop:get-runtime-status";

const CLOUD_SYNC_KEY = "__clE2eCloudSyncProgress";

const raw = process.env.CL_E2E_CLOUD_READ_READINESS;
if (raw) {
  const snapshot = JSON.parse(raw);
  const rawCloudSync = process.env.CL_E2E_CLOUD_SYNC_PROGRESS;
  const cloudSync = {
    current: rawCloudSync ? JSON.parse(rawCloudSync) : null,
    served: 0,
    push(sample) {
      cloudSync.current = sample;
      cloudSync.served = 0;
    },
  };
  globalThis[CLOUD_SYNC_KEY] = cloudSync;
  const registerHandler = ipcMain.handle.bind(ipcMain);

  const decorateRuntimeStatus =
    (listener) =>
    async (...args) => {
      const status = await listener(...args);
      if (!status || typeof status !== "object") {
        return status;
      }
      const patched = { ...status, cloudReadReadiness: snapshot };
      if (cloudSync.current) {
        patched.cloudSync = cloudSync.current;
        cloudSync.served += 1;
      }
      return patched;
    };

  ipcMain.handle = (channel, listener) => {
    if (channel === RUNTIME_STATUS_CHANNEL) {
      return registerHandler(channel, decorateRuntimeStatus(listener));
    }
    return registerHandler(channel, listener);
  };
}
