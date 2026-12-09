"use strict";

const { ipcMain } = require("electron");

const BEGIN_SIGN_IN_CHANNEL = "desktop:begin-desktop-sign-in";

const OPEN_GITHUB_CONNECT_CHANNEL = "desktop:open-github-connect";

const GATE_KEY = "__clE2eGitHubConnectLegGate";

const SIGN_IN_REJECTS = "sign-in-rejects";

const CONNECT_REJECTS = "connect-rejects";

const mode = process.env.CL_E2E_GITHUB_CONNECT_LEG_GATE;

if (mode === SIGN_IN_REJECTS || mode === CONNECT_REJECTS) {
  const gate = {
    signInsRejected: 0,
    signInsResolved: 0,
    connectsReached: 0,
  };
  globalThis[GATE_KEY] = gate;

  const registerHandler = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, listener) => {
    if (channel === BEGIN_SIGN_IN_CHANNEL) {
      return registerHandler(channel, () => {
        if (mode === CONNECT_REJECTS) {
          gate.signInsResolved += 1;
          return { ok: true };
        }
        gate.signInsRejected += 1;
        throw new Error("e2e: device authorization refused");
      });
    }
    if (channel === OPEN_GITHUB_CONNECT_CHANNEL) {
      return registerHandler(channel, () => {
        gate.connectsReached += 1;
        if (mode === CONNECT_REJECTS) {
          throw new Error("e2e: connect handoff refused");
        }
        return { ok: false, reason: "e2e: connect leg must not be reached" };
      });
    }
    return registerHandler(channel, listener);
  };
}
