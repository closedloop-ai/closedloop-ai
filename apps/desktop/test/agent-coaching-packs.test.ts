import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, test } from "vitest";
import {
  coachingPackSlug,
  getActiveCoachingPack,
  listInstalledCoachingPacks,
  readCoachingPackManifest,
  setActiveCoachingPack,
} from "../src/main/agent-monitor/agent-coaching-packs.js";

let root: string;

beforeEach(() => {
  root = mkdtempSync(path.join(tmpdir(), "coaching-packs-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function writePackDir(
  dir: string,
  manifest: Record<string, unknown>,
  plugin?: Record<string, unknown>
): string {
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    path.join(dir, "coaching-pack.json"),
    JSON.stringify(manifest, null, 2)
  );
  if (plugin) {
    mkdirSync(path.join(dir, ".claude-plugin"), { recursive: true });
    writeFileSync(
      path.join(dir, ".claude-plugin", "plugin.json"),
      JSON.stringify(plugin, null, 2)
    );
  }
  return dir;
}

describe("readCoachingPackManifest", () => {
  test("reads a valid manifest", () => {
    const dir = writePackDir(path.join(root, "src"), {
      name: "token-coach",
      displayName: "Token Coach",
      version: "1.0.0",
      signals: ["keep the prefix stable", "read targeted spans"],
    });
    const info = readCoachingPackManifest(dir);
    assert.ok(info);
    assert.equal(info?.name, "token-coach");
    assert.equal(info?.displayName, "Token Coach");
    assert.equal(info?.version, "1.0.0");
    assert.deepEqual(info?.signals, [
      "keep the prefix stable",
      "read targeted spans",
    ]);
  });

  test("returns null when signals are missing/empty", () => {
    const noSignals = writePackDir(path.join(root, "a"), {
      name: "x",
      signals: [],
    });
    assert.equal(readCoachingPackManifest(noSignals), null);
    assert.equal(readCoachingPackManifest(path.join(root, "missing")), null);
  });

  test("falls back to plugin.json for identity", () => {
    const dir = writePackDir(
      path.join(root, "b"),
      { signals: ["a signal"] },
      {
        name: "from-plugin",
        displayName: "From Plugin",
        version: "2.1.0",
      }
    );
    const info = readCoachingPackManifest(dir);
    assert.equal(info?.name, "from-plugin");
    assert.equal(info?.displayName, "From Plugin");
    assert.equal(info?.version, "2.1.0");
  });

  test("drops non-string signal entries", () => {
    const dir = writePackDir(path.join(root, "c"), {
      name: "x",
      signals: ["good", 42, "", null, "also good"],
    });
    assert.deepEqual(readCoachingPackManifest(dir)?.signals, [
      "good",
      "also good",
    ]);
  });
});

describe("active-pack pointer helpers", () => {
  test("no active pack → null (built-in defaults apply)", () => {
    assert.equal(getActiveCoachingPack(path.join(root, "empty")), null);
  });

  test("a dangling active pointer resolves to null", () => {
    const packsDir = path.join(root, "store");
    mkdirSync(packsDir, { recursive: true });
    setActiveCoachingPack(packsDir, "ghost-pack");
    assert.equal(getActiveCoachingPack(packsDir), null);
  });

  test("clearing the active pointer disables the override", () => {
    const packsDir = path.join(root, "store");
    writePackDir(path.join(packsDir, "p"), {
      name: "p",
      displayName: "P",
      signals: ["s"],
    });
    setActiveCoachingPack(packsDir, "p");
    assert.ok(getActiveCoachingPack(packsDir));

    setActiveCoachingPack(packsDir, null);
    assert.equal(getActiveCoachingPack(packsDir), null);
  });
});

describe("listInstalledCoachingPacks", () => {
  test("lists installed packs sorted by name", () => {
    const packsDir = path.join(root, "store");
    writePackDir(path.join(packsDir, "zeta"), {
      name: "zeta",
      displayName: "Zeta",
      signals: ["z"],
    });
    writePackDir(path.join(packsDir, "alpha"), {
      name: "alpha",
      displayName: "Alpha",
      signals: ["a"],
    });
    assert.deepEqual(
      listInstalledCoachingPacks(packsDir).map((p) => p.name),
      ["alpha", "zeta"]
    );
  });
});

describe("coachingPackSlug", () => {
  test("produces filesystem-safe slugs and blocks traversal/reserved names", () => {
    assert.equal(coachingPackSlug("Token Coach"), "token-coach");
    assert.equal(coachingPackSlug("../../etc/passwd"), "etc-passwd");
    assert.equal(coachingPackSlug("active"), null);
    assert.equal(coachingPackSlug("active.json"), null);
    assert.equal(coachingPackSlug("Active.JSON"), null);
    assert.equal(coachingPackSlug("...."), null);
    assert.equal(coachingPackSlug(""), null);
  });
});

describe("getCoachingPack IPC contract stability", () => {
  test("returns CoachingPackInfo with expected shape when pack installed manually (setActiveCoachingPack)", () => {
    const packSlug = "manual-pack";
    const packsDir = path.join(root, "store");
    writePackDir(path.join(packsDir, packSlug), {
      name: "manual-pack",
      displayName: "Manual Pack",
      version: "0.9.0",
      signals: ["manually loaded signal"],
    });
    setActiveCoachingPack(packsDir, packSlug);

    const info = getActiveCoachingPack(packsDir);
    assert.ok(
      info,
      "IPC must return CoachingPackInfo for a manually installed pack"
    );

    assert.equal(typeof info.name, "string");
    assert.equal(typeof info.displayName, "string");
    assert.ok(Array.isArray(info.signals));
    assert.equal(info.signals[0], "manually loaded signal");

    assert.ok(
      info.description === null || typeof info.description === "string"
    );
  });

  test("returns null when no active pack is set (built-in defaults apply)", () => {
    const packsDir = path.join(root, "empty");
    const info = getActiveCoachingPack(packsDir);
    assert.equal(info, null, "IPC returns null when no active pack is set");
  });
});
