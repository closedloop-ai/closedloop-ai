import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, test } from "vitest";

const TSX = resolve(import.meta.dirname, "../../../node_modules/.bin/tsx");

const SCRIPTS = [
  {
    name: "backfill-search-documents",
    path: resolve(import.meta.dirname, "backfill-search-documents.ts"),
    errorTag: "[backfill-search-documents]",
  },
  {
    name: "backfill-definition-versions",
    path: resolve(import.meta.dirname, "backfill-definition-versions.ts"),
    errorTag: "[backfill-definition-versions]",
  },
] as const;

// An out-of-range port fails env validation inside main(), before any connect.
// A refused connect would not end main() in time: since ISS-10819 the pool
// retries it, and these scripts' 30s `maxWait` outlasts the 15s spawn timeout.
const UNPARSEABLE_DB = "postgresql://localhost:99999/nonexistent";

const ENV = {
  ...process.env,
  DATABASE_URL: UNPARSEABLE_DB,
  NODE_NO_WARNINGS: "1",
};

let tempDir: string;

beforeEach(() => {
  tempDir = mkdtempSync(join(tmpdir(), "guard test "));
});

afterEach(() => {
  rmSync(tempDir, { recursive: true, force: true });
});

function run(scriptPath: string) {
  return spawnSync(TSX, ["--conditions=react-server", scriptPath], {
    encoding: "utf-8",
    timeout: 15_000,
    env: ENV,
  });
}

describe("direct-run guard runs main() from a spaced symlink path", () => {
  for (const script of SCRIPTS) {
    test(script.name, () => {
      const link = join(tempDir, `${script.name}.ts`);
      symlinkSync(script.path, link);

      const result = run(link);

      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(script.errorTag);
    });
  }
});

describe("direct-run guard runs main() from the real path", () => {
  for (const script of SCRIPTS) {
    test(script.name, () => {
      const result = run(script.path);

      expect(result.status).not.toBe(0);
      expect(result.stderr).toContain(script.errorTag);
    });
  }
});
