"use strict";

const { ipcMain } = require("electron");

const CHANNEL = "desktop:db:get-insights";

const GATE_KEY = "__clE2eInsightsReadFailureGate";

const FAILURE_MESSAGE = "e2e insights read failure";

if (process.env.CL_E2E_INSIGHTS_READ_FAILURE_GATE === "1") {
  const gate = {
    failing: true,
    failed: 0,
    succeeded: 0,
    stats() {
      return { failed: gate.failed, succeeded: gate.succeeded };
    },
    release() {
      gate.failing = false;
      return gate.succeeded;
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
