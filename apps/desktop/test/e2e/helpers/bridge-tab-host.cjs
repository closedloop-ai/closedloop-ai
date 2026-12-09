"use strict";
const path = require("node:path");
const { app, BrowserWindow, session } = require("electron");

const SEED_PRELOAD = path.join(__dirname, "bridge-tab-seed-preload.cjs");

app.setPath("userData", process.env.CLOSEDLOOP_BRIDGE_TAB_PROFILE);

app.whenReady().then(() => {
  session.defaultSession.setPermissionRequestHandler((_contents, _name, done) =>
    done(false)
  );
  const window = new BrowserWindow({
    height: 900,
    show: false,
    webPreferences: {
      backgroundThrottling: false,
      contextIsolation: true,
      nodeIntegration: false,
      preload: SEED_PRELOAD,
      sandbox: true,
    },
    width: 1440,
  });
  window.loadURL(process.env.CLOSEDLOOP_BRIDGE_TAB_URL).catch(() => undefined);
});

app.on("window-all-closed", () => {
  app.quit();
});
