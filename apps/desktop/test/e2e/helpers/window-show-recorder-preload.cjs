"use strict";

const { BrowserWindow } = require("electron");

const RECORDER_KEY = "__clE2eWindowShowRecorder";

const mode = process.env.CL_E2E_WINDOW_SHOW_RECORDER;

if (mode === "record" || mode === "passthrough") {
  const recorder = { shows: 0 };
  globalThis[RECORDER_KEY] = recorder;
  const show = BrowserWindow.prototype.show;
  BrowserWindow.prototype.show = function recordShow() {
    recorder.shows += 1;
    if (mode === "passthrough") {
      show.call(this);
    }
  };
}
