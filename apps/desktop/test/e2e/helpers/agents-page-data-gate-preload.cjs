"use strict";

const { ipcMain } = require("electron");

const CHANNEL = "desktop:db:get-agent-components-page-data";

const GATE_KEY = "__clE2eAgentsPageDataGate";

const gate = {
  dispatched: 0,
  settled: 0,
  holding: true,
  pending: [],
  requests: [],
  resume() {
    gate.holding = false;
    const released = gate.pending.splice(0);
    for (const entry of released) {
      gate.settled += 1;
      entry.resolve(entry.response);
    }
    return released.length;
  },
};

globalThis[GATE_KEY] = gate;

const registerHandler = ipcMain.handle.bind(ipcMain);
ipcMain.handle = (channel, listener) => {
  if (channel !== CHANNEL) {
    return registerHandler(channel, listener);
  }
  return registerHandler(channel, async (event, ...args) => {
    gate.dispatched += 1;
    gate.requests.push(args[0] ?? null);
    const shouldHold = gate.holding;
    const response = await listener(event, ...args);
    if (!shouldHold) {
      gate.settled += 1;
      return response;
    }
    return new Promise((resolve) => {
      gate.pending.push({ resolve, response });
    });
  });
};
