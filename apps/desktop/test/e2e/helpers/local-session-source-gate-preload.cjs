"use strict";

const { ipcMain } = require("electron");

const AGENT_MONITOR_URL_CHANNEL = "desktop:get-agent-monitor-url";
const RUNTIME_STATUS_CHANNEL = "desktop:get-runtime-status";
const SHARED_AGENT_SESSIONS_LIST_CHANNEL = "desktop:shared-agent-sessions:list";

const STARTING = "starting";

const GATE_KEY = "__clE2eLocalSessionSourceGate";

if (process.env.CL_E2E_LOCAL_SESSION_SOURCE_GATE === "1") {
  const gate = {
    held: true,
    heldProbes: 0,
    heldSessionListReads: 0,
    heldZeroSessionListReads: 0,
    stats() {
      return {
        heldProbes: gate.heldProbes,
        heldSessionListReads: gate.heldSessionListReads,
        heldZeroSessionListReads: gate.heldZeroSessionListReads,
      };
    },
    release() {
      gate.held = false;
      return gate.heldProbes;
    },
  };
  globalThis[GATE_KEY] = gate;

  const registerHandler = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, listener) => {
    if (
      channel !== AGENT_MONITOR_URL_CHANNEL &&
      channel !== RUNTIME_STATUS_CHANNEL &&
      channel !== SHARED_AGENT_SESSIONS_LIST_CHANNEL
    ) {
      return registerHandler(channel, listener);
    }
    return registerHandler(channel, async (event, ...args) => {
      const response = await listener(event, ...args);
      if (channel === SHARED_AGENT_SESSIONS_LIST_CHANNEL) {
        if (gate.held) {
          gate.heldSessionListReads += 1;
          if (
            response &&
            typeof response === "object" &&
            Reflect.get(response, "total") === 0
          ) {
            gate.heldZeroSessionListReads += 1;
          }
        }
        return response;
      }
      if (!gate.held) {
        return response;
      }
      gate.heldProbes += 1;
      if (channel === AGENT_MONITOR_URL_CHANNEL) {
        return { localSessionSourceStatus: STARTING };
      }
      if (!response || typeof response !== "object") {
        return response;
      }
      return { ...response, ingest: null };
    });
  };
}
