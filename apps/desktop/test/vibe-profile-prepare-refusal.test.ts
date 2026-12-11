import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, test, vi } from "vitest";
import { prepareVibeProfile } from "../scripts/vibe-profile/prepare";
import {
  VIBE_PROFILE_FILE,
  vibeProfilePath,
} from "../scripts/vibe-profile/profile-layout";

const NOT_EMPTY = /is not empty; prepare writes a fresh profile$/;

let profileDir: string | undefined;

afterEach(() => {
  if (profileDir !== undefined) {
    rmSync(profileDir, { recursive: true, force: true });
    profileDir = undefined;
  }
});

test("a non-empty profile directory is refused by name and left untouched", async () => {
  profileDir = mkdtempSync(path.join(os.tmpdir(), "vibe-prepare-refusal-"));
  const existing = path.join(profileDir, "keep.txt");
  writeFileSync(existing, "operator file");
  const log = vi.fn();

  const refusal = prepareVibeProfile(
    profileDir,
    "2027-01-01T00:00:00.000Z",
    log
  );

  await expect(refusal).rejects.toThrow(NOT_EMPTY);
  await expect(refusal).rejects.toThrow(profileDir);

  expect(existsSync(existing)).toBe(true);
  expect(existsSync(vibeProfilePath(profileDir, VIBE_PROFILE_FILE.Store))).toBe(
    false
  );
  expect(log).not.toHaveBeenCalled();
});
