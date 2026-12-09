import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { REHEARSAL_MANIFEST_FILE } from "../scripts/rehearsal-build-store.js";
import type { PostBootMaintenanceDeps } from "../src/main/dashboard/post-boot-maintenance.js";
import { ProjectionTarget } from "../src/main/database/derived-projection-revision.js";

const SCRIPT_PATH = fileURLToPath(
  new URL("../scripts/rehearsal-verify.ts", import.meta.url)
);
const LOG_PREFIX = "[rehearsal-verify]";
const ADDED_STORE_OP = "iss5470.phaseAddedToProductionChain";

const addedPhase = vi.hoisted(() => ({ enabled: false }));

vi.mock(
  "../src/main/dashboard/post-boot-maintenance.js",
  async (importOriginal) => {
    const real =
      await importOriginal<
        typeof import("../src/main/dashboard/post-boot-maintenance.js")
      >();
    return {
      ...real,
      createPostBootMaintenance: (deps: PostBootMaintenanceDeps) => {
        const chain = real.createPostBootMaintenance(deps);
        return {
          runPostBootMaintenance: async (generation: number) => {
            await chain.runPostBootMaintenance(generation);
            if (!addedPhase.enabled) {
              return;
            }
            try {
              await deps.invokeStoreOp(ADDED_STORE_OP);
            } catch (error: unknown) {
              deps.log(`added phase failed: ${String(error)}`);
            }
          },
        };
      },
    };
  }
);

const tempDirs: string[] = [];
const originalArgv = process.argv;
const originalExitCode = process.exitCode;

afterEach(() => {
  addedPhase.enabled = false;
  process.argv = originalArgv;
  process.exitCode = originalExitCode;
  vi.restoreAllMocks();
  vi.resetModules();
  for (const dir of tempDirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true });
  }
});

function makeStoreDirWithManifest(): string {
  const dir = mkdtempSync(join(tmpdir(), "iss5470-rehearsal-store-"));
  tempDirs.push(dir);
  const sessionId = "iss5470-manifest-session";
  const manifest = {
    rehearsalManifestVersion: 4,
    sessions: [
      {
        id: sessionId,
        dataRevision: 0,
        projections: {
          [ProjectionTarget.Sessions]: 0,
          [ProjectionTarget.Branches]: 0,
          [ProjectionTarget.Owner]: 0,
          [ProjectionTarget.Aggregate]: 0,
        },
        ownerIdentity: { userId: null, organizationId: null },
      },
    ],
    missingSourceFixtureIds: [sessionId],
  };
  writeFileSync(join(dir, REHEARSAL_MANIFEST_FILE), JSON.stringify(manifest));
  return dir;
}

async function runVerifierCli(storeDir: string): Promise<string> {
  const verdict = new Promise<string>((resolve) => {
    vi.spyOn(console, "error").mockImplementation((message: unknown) => {
      if (String(message).startsWith(LOG_PREFIX)) {
        resolve(String(message));
      }
    });
    vi.spyOn(console, "log").mockImplementation((message: unknown) => {
      if (String(message).startsWith(`${LOG_PREFIX} rehearsal PASSED`)) {
        resolve(String(message));
      }
    });
  });
  process.argv = [originalArgv[0] ?? "node", SCRIPT_PATH, "--store", storeDir];
  vi.resetModules();
  await import("../scripts/rehearsal-verify.js");
  return await verdict;
}

describe("rehearsal-verify runs the production post-boot chain", () => {
  it("fails the lane, naming it, when production gains a phase the rehearsal does not serve", async () => {
    addedPhase.enabled = true;

    const verdict = await runVerifierCli(makeStoreDirWithManifest());

    expect(verdict).toContain(ADDED_STORE_OP);
    expect(process.exitCode).toBe(1);
  });
});
