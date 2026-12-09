import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, assert, test, vi } from "vitest";
import { readClaudeInstalledPluginRegistry } from "../src/main/packs/claude-plugin-registry.js";

const tempRoots: string[] = [];

afterEach(() => {
  vi.unstubAllEnvs();
  for (const root of tempRoots.splice(0)) {
    rmSync(root, { recursive: true, force: true });
  }
});

function claudeHomePluginsDir(): string {
  const root = mkdtempSync(path.join(os.tmpdir(), "iss6707-claude-home-"));
  tempRoots.push(root);
  vi.stubEnv("CLAUDE_HOME", root);
  const pluginsDir = path.join(root, "plugins");
  mkdirSync(pluginsDir, { recursive: true });
  return pluginsDir;
}

test("a registry read that fails for any reason other than ENOENT is unreadable, never an authoritative empty", () => {
  const pluginsDir = claudeHomePluginsDir();
  mkdirSync(path.join(pluginsDir, "installed_plugins.json"));

  const read = readClaudeInstalledPluginRegistry();

  assert.deepEqual(read, { status: "unreadable" });
});

test("an absent registry is still the authoritative empty, so the non-ENOENT case above is a real distinction", () => {
  claudeHomePluginsDir();

  const read = readClaudeInstalledPluginRegistry();

  assert.deepEqual(read, { status: "ok", entries: [] });
});

test("a well-formed registry carrying no plugins object is a genuine empty, not unreadable", () => {
  const pluginsDir = claudeHomePluginsDir();
  writeFileSync(
    path.join(pluginsDir, "installed_plugins.json"),
    JSON.stringify({ version: 2 }),
    "utf8"
  );

  const read = readClaudeInstalledPluginRegistry();

  assert.deepEqual(read, { status: "ok", entries: [] });
});
