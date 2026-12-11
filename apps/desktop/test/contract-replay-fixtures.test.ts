import assert from "node:assert/strict";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, test } from "vitest";
import {
  buildContractReplayFixtures,
  CONTRACT_REPLAY_FIXTURES_DIR,
  CONTRACT_REPLAY_MANIFEST_FILE,
  CONTRACT_REPLAY_REGEN_COMMAND,
} from "./contract-replay/fixtures-build.js";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
const FIXTURES_DIR = resolve(REPO_ROOT, CONTRACT_REPLAY_FIXTURES_DIR);
const WRITE_MODE = process.env.CONTRACT_REPLAY_WRITE_FIXTURES === "1";

function committed(name: string): string | null {
  try {
    return readFileSync(join(FIXTURES_DIR, name), "utf8");
  } catch {
    return null;
  }
}

describe("desktop contract-replay fixtures (ISS-9846)", () => {
  test("the committed fixtures are what the production builders emit today", () => {
    const built = buildContractReplayFixtures();
    assert.ok(built.files.length > 1, "expected fixtures plus a manifest");

    if (WRITE_MODE) {
      mkdirSync(FIXTURES_DIR, { recursive: true });
      for (const file of built.files) {
        writeFileSync(join(FIXTURES_DIR, file.name), file.contents, "utf8");
      }
      process.stdout.write(
        `[contract-replay] wrote ${built.files.length} file(s) to ${CONTRACT_REPLAY_FIXTURES_DIR}\n`
      );
      return;
    }

    for (const file of built.files) {
      const onDisk = committed(file.name);
      assert.notEqual(
        onDisk,
        null,
        `${file.name} is missing from ${CONTRACT_REPLAY_FIXTURES_DIR}. Regenerate: ${CONTRACT_REPLAY_REGEN_COMMAND}`
      );
      assert.equal(
        onDisk,
        file.contents,
        `${file.name} is STALE — the desktop payload builder no longer emits these bytes. Regenerate: ${CONTRACT_REPLAY_REGEN_COMMAND}`
      );
    }
  });

  test("no orphaned fixture outlives the seed that produced it", () => {
    if (WRITE_MODE) {
      return;
    }
    const built = buildContractReplayFixtures();
    const expected = new Set(built.files.map((file) => file.name));
    const onDisk = readdirSync(FIXTURES_DIR)
      .filter((name) => name.endsWith(".json"))
      .sort();
    assert.deepEqual(
      onDisk.filter((name) => !expected.has(name)),
      [],
      `orphaned fixture(s) — a seed was removed without deleting its file. Regenerate: ${CONTRACT_REPLAY_REGEN_COMMAND}`
    );
    assert.ok(onDisk.includes(CONTRACT_REPLAY_MANIFEST_FILE));
  });
});
