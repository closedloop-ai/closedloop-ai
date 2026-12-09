"use strict";

const { ipcRenderer } = require("electron");
const seedChannel = "CLOSEDLOOP_BRIDGE_TAB_LOCAL_STORAGE_SEED";

if (
  process.isMainFrame &&
  location.protocol === "app:" &&
  ipcRenderer.sendSync(seedChannel) === true
) {
  let seed = {};
  let error;
  try {
    require("./bridge-tab-seed-preload.cjs");
    seed = Object.fromEntries(
      Object.keys(JSON.parse(process.env[seedChannel] ?? "{}")).map((key) => [
        key,
        localStorage.getItem(key),
      ])
    );
  } catch (failure) {
    error = String(failure);
  }
  ipcRenderer.sendSync(seedChannel, {
    url: location.href,
    readyState: document.readyState,
    bodyPresent: document.body !== null,
    seed,
    ...(error === undefined ? {} : { error }),
  });
  if (error !== undefined) {
    throw new Error(error);
  }
}
