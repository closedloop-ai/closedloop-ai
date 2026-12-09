"use strict";

const { ipcMain } = require("electron");

const CHANNEL = "desktop:shared-agent-sessions:page-data";

const GATE_KEY = "__clE2eSessionsListFailureGate";

const FAILURE_MESSAGE = "e2e sessions list read failure";

if (process.env.CL_E2E_SESSIONS_LIST_FAILURE_GATE === "1") {
  const gate = {
    failing: false,
    succeeded: 0,
    failed: 0,
    stats() {
      return { failed: gate.failed, succeeded: gate.succeeded };
    },
    arm() {
      gate.failing = true;
      return gate.failed;
    },
  };
  globalThis[GATE_KEY] = gate;

  const registerHandler = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, listener) => {
    if (channel !== CHANNEL) {
      return registerHandler(channel, listener);
    }
    return registerHandler(channel, async (event, ...args) => {
      if (gate.failing) {
        gate.failed += 1;
        throw new Error(FAILURE_MESSAGE);
      }
      const response = await listener(event, ...args);
      gate.succeeded += 1;
      return response;
    });
  };
}
