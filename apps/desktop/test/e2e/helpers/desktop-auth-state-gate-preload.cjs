"use strict";

const { app, BrowserWindow, ipcMain } = require("electron");

const AUTH_STATE_CHANNEL = "desktop:get-desktop-auth-state";

const AUTH_STATE_CHANGED_CHANNEL = "desktop:auth-state-changed";

const GATE_KEY = "__clE2eDesktopAuthStateGate";

if (process.env.CL_E2E_DESKTOP_AUTH_STATE_GATE === "1") {
  const gate = {
    held: true,
    pullsHeld: 0,
    pushesSuppressed: 0,
    pending: [],
    release() {
      gate.held = false;
      const released = gate.pending.splice(0);
      for (const resolve of released) {
        resolve();
      }
      return released.length;
    },
    probePushSuppression() {
      const before = gate.pushesSuppressed;
      for (const window of BrowserWindow.getAllWindows()) {
        window.webContents.send(AUTH_STATE_CHANGED_CHANNEL, {});
      }
      return gate.pushesSuppressed - before;
    },
  };
  globalThis[GATE_KEY] = gate;

  const registerHandler = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, listener) => {
    if (channel !== AUTH_STATE_CHANNEL) {
      return registerHandler(channel, listener);
    }
    return registerHandler(channel, async (event, ...args) => {
      if (gate.held) {
        gate.pullsHeld += 1;
        await new Promise((resolve) => {
          gate.pending.push(resolve);
        });
      }
      return await listener(event, ...args);
    });
  };

  app.on("browser-window-created", (_event, window) => {
    const contents = window.webContents;
    const send = contents.send.bind(contents);
    contents.send = (channel, ...args) => {
      if (gate.held && channel === AUTH_STATE_CHANGED_CHANNEL) {
        gate.pushesSuppressed += 1;
        return;
      }
      return send(channel, ...args);
    };
  });
}
