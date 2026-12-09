import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDaemonConnectivity } from "../src/daemon/daemon-cloud.js";
import { SettingsStore } from "../src/main/settings/settings-store.js";

describe("daemon connectivity", () => {
  let dir: string;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "daemon-connectivity-"));
  });

  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it("restarts the cloud connection when a level turns it back on", () => {
    const registrar = { stop: vi.fn(), restart: vi.fn() };
    const { applyLevel } = createDaemonConnectivity({
      settings: new SettingsStore({ cwd: dir }),
      registrar,
      sessionSyncIdentity: { forget: vi.fn() },
      refreshLanes: vi.fn(),
      isShuttingDown: () => false,
      onLevelRecorded: vi.fn(),
      hasTranscriptSyncLane: () => true,
      startTranscriptSyncLane: vi.fn(),
    });

    applyLevel(DataSyncLevel.Full);
    applyLevel(DataSyncLevel.Off);
    registrar.restart.mockClear();
    applyLevel(DataSyncLevel.Full);

    expect(registrar.restart).toHaveBeenCalledTimes(1);
  });
});
