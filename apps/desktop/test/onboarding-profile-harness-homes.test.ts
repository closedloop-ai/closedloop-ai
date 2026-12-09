import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { test } from "vitest";
import { E2E_EPHEMERAL_LOOPBACK_PORTS_ARG } from "../src/main/lifecycle/loopback-port-isolation.js";
import { HARNESS_HOME_ENV_KEYS } from "./helpers/isolated-harness-homes.js";

const SCRIPT_PATH = path.join(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "scripts",
  "onboarding-profile.sh"
);

const PINNED_HOME_KEYS_RE = /\nHARNESS_HOME_KEYS="\n([^"]*)"/;
const WHITESPACE_RE = /\s+/;

test("onboarding-profile.sh pins every collector home the harness pins", () => {
  const block = PINNED_HOME_KEYS_RE.exec(readFileSync(SCRIPT_PATH, "utf8"));
  assert.ok(block, "onboarding-profile.sh has no HARNESS_HOME_KEYS list");
  const pinned = block[1].split(WHITESPACE_RE).filter(Boolean);
  assert.deepEqual(
    [...pinned].sort(),
    [...HARNESS_HOME_ENV_KEYS].sort(),
    "a collector home the script does not pin falls back to $HOME, so the launch imports the operator's real agent history"
  );
});

test("onboarding-profile.sh launches with the ephemeral loopback ports argument", () => {
  const script = readFileSync(SCRIPT_PATH, "utf8");
  assert.ok(
    script.includes(E2E_EPHEMERAL_LOOPBACK_PORTS_ARG),
    `onboarding-profile.sh must pass ${E2E_EPHEMERAL_LOOPBACK_PORTS_ARG}; without it the throwaway instance takes the real install's fixed 4820/4318, and both listeners fail soft`
  );
});
