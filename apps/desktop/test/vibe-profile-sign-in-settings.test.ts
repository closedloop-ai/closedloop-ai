import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DataSyncLevel } from "@repo/api/src/types/data-sync-level";
import { afterEach, describe, it } from "vitest";
import { VibeOriginKind } from "../scripts/vibe-profile/origin-policy";
import { vibeDesktopSettings } from "../scripts/vibe-profile/sign-in";
import { SettingsStore } from "../src/main/settings/settings-store.js";
import { E2E_DESKTOP_SETTINGS_SEED } from "./e2e/helpers/e2e-desktop-settings-seed";

const GATEWAY_ID = "00000000-0000-4000-8000-000000000001";
const ORGANIZATION_ID = "0192f0a0-0000-7000-8000-0000000000a1";

describe("vibeDesktopSettings", () => {
  it("keeps the local-stack saved config for loopback origins", () => {
    const origins = {
      apiOrigin: "http://localhost:3002",
      webOrigin: "http://localhost:3000",
      originKind: VibeOriginKind.Loopback,
    };
    assert.deepEqual(
      vibeDesktopSettings(origins, GATEWAY_ID, ORGANIZATION_ID),
      {
        ...E2E_DESKTOP_SETTINGS_SEED,
        activeConfigId: "vibe-local-stack",
        apiOrigin: origins.apiOrigin,
        cloudConnectionEnabled: false,
        dataSyncLevel: DataSyncLevel.Off,
        inviteSpotlightAnsweredOrganizationIds: [ORGANIZATION_ID],
        transcriptSyncEnabled: false,
        savedConfigs: [
          {
            apiOrigin: origins.apiOrigin,
            gatewayId: GATEWAY_ID,
            id: "vibe-local-stack",
            name: "Vibe local stack",
            webAppOrigin: origins.webOrigin,
          },
        ],
      }
    );
  });

  it("saves a branch preview under its own config", () => {
    const origins = {
      apiOrigin: "https://api-stage-git-feat-x.preview.stage.example",
      webOrigin: "https://app-stage-git-feat-x.preview.stage.example",
      originKind: VibeOriginKind.BranchPreview,
    };
    assert.deepEqual(
      vibeDesktopSettings(origins, GATEWAY_ID, ORGANIZATION_ID),
      {
        ...E2E_DESKTOP_SETTINGS_SEED,
        activeConfigId: "vibe-branch-preview",
        apiOrigin: origins.apiOrigin,
        cloudConnectionEnabled: false,
        dataSyncLevel: DataSyncLevel.Off,
        inviteSpotlightAnsweredOrganizationIds: [ORGANIZATION_ID],
        transcriptSyncEnabled: false,
        savedConfigs: [
          {
            apiOrigin: origins.apiOrigin,
            gatewayId: GATEWAY_ID,
            id: "vibe-branch-preview",
            name: origins.apiOrigin,
            webAppOrigin: origins.webOrigin,
          },
        ],
      }
    );
  });
});

describe("a vibe profile booted through the settings migrations", () => {
  const tempDirs: string[] = [];
  afterEach(() => {
    for (const dir of tempDirs.splice(0)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  function boot(userDataDir: string): SettingsStore {
    return new SettingsStore({ cwd: userDataDir, name: "desktop-settings" });
  }

  it("keeps the preview's API origin and leaves sync Off", () => {
    const userDataDir = fs.mkdtempSync(
      path.join(os.tmpdir(), "vibe-settings-")
    );
    tempDirs.push(userDataDir);
    const origins = {
      apiOrigin: "https://api-stage-git-vibe-x.preview.stage.example",
      webOrigin: "https://app-stage-git-vibe-x.preview.stage.example",
      originKind: VibeOriginKind.BranchPreview,
    };
    fs.writeFileSync(
      path.join(userDataDir, "desktop-settings.json"),
      JSON.stringify(vibeDesktopSettings(origins, GATEWAY_ID, ORGANIZATION_ID))
    );

    for (const store of [boot(userDataDir), boot(userDataDir)]) {
      assert.equal(store.getApiOrigin(), origins.apiOrigin);
      assert.equal(store.getDataSyncLevel(), DataSyncLevel.Off);
      assert.equal(store.getFlag("cloudConnectionEnabled"), false);
      assert.equal(store.getSyncConsentRecord().tier, "full");
      assert.deepEqual(store.getAll().inviteSpotlightAnsweredOrganizationIds, [
        ORGANIZATION_ID,
      ]);
    }
  });
});
