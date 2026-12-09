import { mkdtempSync, realpathSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach } from "vitest";
import { isRiskyAllowedDirectory } from "../../src/shared/sandbox-policy.js";

const SANDBOX_ROOT_TEMP_PARENT =
  process.platform === "darwin" ? "/Users/Shared" : "/tmp";

export function createTempDirManager(prefix: string): {
  cleanupTempDirs: () => Promise<void>;
  makeSandboxRootTempDir: (prefixOverride?: string) => string;
  makeTempDir: (prefixOverride?: string) => string;
} {
  const tempPathsToClean: string[] = [];

  afterEach(cleanupTempDirs);

  async function cleanupTempDirs(): Promise<void> {
    for (const p of tempPathsToClean.splice(0)) {
      await fs.rm(p, { recursive: true, force: true });
    }
  }

  function makeTempDir(prefixOverride?: string): string {
    const dir = mkdtempSync(path.join(os.tmpdir(), prefixOverride ?? prefix));
    tempPathsToClean.push(dir);
    return dir;
  }

  function makeSandboxRootTempDir(prefixOverride?: string): string {
    const dir = realpathSync.native(
      mkdtempSync(
        path.join(
          SANDBOX_ROOT_TEMP_PARENT,
          `cl-test-${prefixOverride ?? prefix}`
        )
      )
    );
    tempPathsToClean.push(dir);
    if (isRiskyAllowedDirectory(dir)) {
      throw new Error(
        `makeSandboxRootTempDir minted ${dir}, which the sandbox policy REFUSES as a base directory. Its parent (${SANDBOX_ROOT_TEMP_PARENT}) no longer clears isRiskyAllowedDirectory — the fixture is wrong, not the policy.`
      );
    }
    return dir;
  }

  return { cleanupTempDirs, makeSandboxRootTempDir, makeTempDir };
}
