import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { seedPacks } from "../scripts/vibe-profile/seed-packs";
import { openSqliteAgentDatabase } from "../src/main/database/sqlite.js";
import { isolatedHarnessHomes } from "./helpers/isolated-harness-homes";

type SqliteDb = Awaited<ReturnType<typeof openSqliteAgentDatabase>>;

const scannerControl = vi.hoisted(() => ({ failBmad: false }));

vi.mock("../src/main/packs/pack-scanner.js", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("../src/main/packs/pack-scanner.js")>();
  return {
    ...actual,
    runPackScanner: async (
      ...args: Parameters<typeof actual.runPackScanner>
    ) => {
      const result = await actual.runPackScanner(...args);
      if (!scannerControl.failBmad) {
        return result;
      }
      return { ...result, scopes: { ...result.scopes, bmad: false } };
    },
  };
});

const NOW = new Date("2026-10-05T12:00:00.000Z");
const SCOPE_FAILED = /pack scanner failed a scope: .*"bmad":false/;
const GIT_FAILED =
  /git remote add origin https:\/\/github\.com\/garrytan\/gstack\.git failed/;

let dir: string;
let db: SqliteDb;
let homes: { claudeHome: string; codexHome: string };

describe("seedPacks", () => {
  beforeEach(async () => {
    dir = await mkdtemp(path.join(os.tmpdir(), "vibe-seed-packs-"));
    const harnessHomes = isolatedHarnessHomes(dir);
    for (const [key, home] of Object.entries(harnessHomes)) {
      vi.stubEnv(key, home);
    }
    homes = {
      claudeHome: harnessHomes.CLAUDE_HOME,
      codexHome: harnessHomes.CODEX_HOME,
    };
    db = await openSqliteAgentDatabase({
      dataDir: path.join(dir, "agent-dashboard.pgdata"),
      detectBillingMode: () => "api",
      now: () => NOW.toISOString(),
    });
  });

  afterEach(async () => {
    scannerControl.failBmad = false;
    vi.unstubAllEnvs();
    await db.close();
    await rm(dir, { recursive: true, force: true });
  });

  it("installs gstack and BMad where the pack scanner finds them", async () => {
    const result = await seedPacks(db, homes);
    const retainedDefinitions =
      await db.prisma.client.agentComponentVersion.findMany({
        select: { componentKey: true, content: true },
      });

    expect(result).toEqual({ packs: 3, skills: 16 });
    expect(retainedDefinitions).toHaveLength(10);
    expect(retainedDefinitions).toContainEqual({
      componentKey: "plan-ceo-review",
      content: expect.stringContaining("# plan-ceo-review"),
    });
  });

  it("throws when the pack scanner fails a scope", async () => {
    scannerControl.failBmad = true;
    await expect(seedPacks(db, homes)).rejects.toThrow(SCOPE_FAILED);
  });

  it("throws when the gstack checkout already has an origin remote", async () => {
    await seedPacks(db, homes);
    await expect(seedPacks(db, homes)).rejects.toThrow(GIT_FAILED);
  });
});
