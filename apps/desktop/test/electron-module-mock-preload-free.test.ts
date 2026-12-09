import assert from "node:assert/strict";
import { test } from "vitest";
import electronMainStub from "./helpers/electron-main-module-stub.js";

const mainStubNamespace = await import(
  "./helpers/electron-main-module-stub.js"
);
const fullStubNamespace = await import("./helpers/electron-module-stub.js");

const ELECTRON_LOG_PRELOAD_TRIGGER = "ipcRenderer";
const PRELOAD_ONLY_ELECTRON_KEYS = [
  ELECTRON_LOG_PRELOAD_TRIGGER,
  "contextBridge",
] as const;

test("the redirected electron module exposes no preload arm", () => {
  for (const key of PRELOAD_ONLY_ELECTRON_KEYS) {
    assert.equal(
      Object.hasOwn(electronMainStub, key),
      false,
      `electron-main-module-stub's default export must not carry '${key}' — a mock that reaches node_modules would hand it to electron-log, which then self-initializes its renderer preload and throws ReferenceError: __electronLog outside a renderer`
    );
    assert.equal(
      Object.hasOwn(mainStubNamespace, key),
      false,
      `electron-main-module-stub must not export '${key}'`
    );
  }
});

test("the main-only facade still carries the main-process arms it stands in for", () => {
  for (const key of ["app", "ipcMain", "Menu", "shell"]) {
    assert.ok(
      Object.hasOwn(electronMainStub, key),
      `electron-main-module-stub's default export must carry '${key}'`
    );
  }
  assert.equal(mainStubNamespace.ipcMain, fullStubNamespace.ipcMain);
  assert.equal(mainStubNamespace.app, fullStubNamespace.app);
});

test("the full stub still offers the preload arms to module-scoped mocks", () => {
  for (const key of PRELOAD_ONLY_ELECTRON_KEYS) {
    assert.ok(
      Object.hasOwn(fullStubNamespace, key),
      `electron-module-stub must still export '${key}' for the preload derivation`
    );
  }
});
