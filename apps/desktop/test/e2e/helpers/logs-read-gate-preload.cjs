"use strict";

const { ipcMain } = require("electron");

const GET_LOGS_CHANNEL = "desktop:get-logs";

const GATE_KEY = "__clE2eLogsReadGate";

if (process.env.CL_E2E_LOGS_READ_GATE === "1") {
  const gate = {
    held: false,
    pending: [],
    payload: [],
    hold() {
      gate.held = true;
    },
    setPayload(entries) {
      gate.payload = entries;
    },
    pendingCount() {
      return gate.pending.length;
    },
    release(entries) {
      gate.held = false;
      gate.payload = entries;
      const parked = gate.pending.splice(0);
      for (const resolve of parked) {
        resolve(entries);
      }
      return parked.length;
    },
  };
  globalThis[GATE_KEY] = gate;

  const registerHandler = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, listener) => {
    if (channel !== GET_LOGS_CHANNEL) {
      return registerHandler(channel, listener);
    }
    return registerHandler(channel, async (event, ...args) => {
      await listener(event, ...args);
      if (!gate.held) {
        return gate.payload;
      }
      return new Promise((resolve) => {
        gate.pending.push(resolve);
      });
    });
  };
}
