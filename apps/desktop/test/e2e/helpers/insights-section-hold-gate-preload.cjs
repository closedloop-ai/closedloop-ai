"use strict";

const { ipcMain } = require("electron");

const CHANNEL = "desktop:db:get-insights";

const GATE_KEY = "__clE2eInsightsSectionHoldGate";

const heldSection = process.env.CL_E2E_INSIGHTS_HOLD_SECTION;

if (heldSection) {
  const gate = {
    holding: true,
    held: 0,
    pending: [],
    stats() {
      return { held: gate.held, parked: gate.pending.length };
    },
    release() {
      gate.holding = false;
      for (const resolve of gate.pending.splice(0)) {
        resolve();
      }
      return gate.stats();
    },
  };
  globalThis[GATE_KEY] = gate;

  const registerHandler = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, listener) => {
    if (channel !== CHANNEL) {
      return registerHandler(channel, listener);
    }
    return registerHandler(channel, async (event, ...args) => {
      if (gate.holding && args[0] === heldSection) {
        gate.held += 1;
        await new Promise((resolve) => {
          gate.pending.push(resolve);
        });
      }
      return listener(event, ...args);
    });
  };
}
