"use strict";

const { ipcMain } = require("electron");

const RUNTIME_STATUS_CHANNEL = "desktop:get-runtime-status";

const raw = process.env.CL_E2E_COMPUTE_TARGET_LINK_BLOCK;
if (raw) {
  const block = JSON.parse(raw);
  const registerHandler = ipcMain.handle.bind(ipcMain);

  const decorateRuntimeStatus =
    (listener) =>
    async (...args) => {
      const status = await listener(...args);
      if (!status || typeof status !== "object") {
        return status;
      }
      return { ...status, computeTargetLinkBlock: block };
    };

  ipcMain.handle = (channel, listener) => {
    if (channel === RUNTIME_STATUS_CHANNEL) {
      return registerHandler(channel, decorateRuntimeStatus(listener));
    }
    return registerHandler(channel, listener);
  };
}
