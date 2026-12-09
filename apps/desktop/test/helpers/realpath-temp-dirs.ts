import { mkdtempSync, realpathSync } from "node:fs";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach } from "vitest";

export function createRealpathTempDirs(prefix: string): {
  makeTempDir: () => string;
} {
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const dir of tempDirs.splice(0)) {
      await fs.rm(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  });

  function makeTempDir(): string {
    const dir = realpathSync.native(
      mkdtempSync(path.join(os.tmpdir(), prefix))
    );
    tempDirs.push(dir);
    return dir;
  }

  return { makeTempDir };
}
