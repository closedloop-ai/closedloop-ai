import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import Conf from "conf";
import { afterEach, beforeEach, describe, test } from "vitest";
import {
  createPersistentStore,
  PersistentStoreCwdRequiredError,
} from "../src/main/util/persistent-store.js";

const require = createRequire(import.meta.url);

let root = "";

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "persistent-store-"));
});

afterEach(() => {
  Reflect.deleteProperty(process.versions, "electron");
  fs.rmSync(root, { recursive: true, force: true });
});

describe("createPersistentStore (ISS-13454)", () => {
  test("under plain Node it is conf, writing <cwd>/<name>.json", () => {
    const store = createPersistentStore<{ value?: string }>({
      name: "probe",
      cwd: root,
    });
    store.set("value", "x");

    const ElectronStore = require("electron-store");
    assert.ok(store instanceof Conf);
    assert.ok(!(store instanceof ElectronStore));
    assert.equal(store.path, path.join(root, "probe.json"));
    assert.deepEqual(
      JSON.parse(fs.readFileSync(path.join(root, "probe.json"), "utf8")),
      { value: "x" }
    );
  });

  test("under plain Node a missing or relative cwd refuses to open", () => {
    assert.throws(
      () => createPersistentStore({ name: "probe" }),
      PersistentStoreCwdRequiredError
    );
    assert.throws(
      () => createPersistentStore({ name: "probe", cwd: "relative" }),
      PersistentStoreCwdRequiredError
    );
  });

  test("inside Electron it is electron-store, as Desktop constructed it before", () => {
    Object.defineProperty(process.versions, "electron", {
      value: "0.0.0-test",
      configurable: true,
    });

    const store = createPersistentStore<{ value?: string }>({
      name: "probe",
      cwd: root,
      defaults: { value: "default" },
    });

    assert.ok(store instanceof require("electron-store"));
    assert.equal(store.path, path.join(root, "probe.json"));
    assert.equal(store.get("value"), "default");
  });
});
