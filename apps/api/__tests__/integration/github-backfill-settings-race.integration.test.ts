import { GitHubBackfillStatus } from "@repo/api/src/types/github";
import { SESSION_FRUSTRATION_SETTING_KEY } from "@repo/api/src/types/settings";
import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { afterEach, describe, expect, it } from "vitest";
import {
  installOrganizationSettingsWriteBarrier,
  type OrganizationSettingsWriteBarrier,
} from "@/__tests__/support/organizations/organization-settings-write-barrier";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";
import {
  BACKFILL_RUN_GATE_SETTINGS_KEY,
  BACKFILL_SETTINGS_KEY,
  githubBackfillService,
} from "@/app/integrations/github/backfill-service";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const COMPUTE_MODE_KEY = "computeMode";
const NOT_PERSISTED_PATTERN = /not persisted/;
const SKIP_UNTIL_SUMMARY_PERSIST = 2;

const SIBLING_ORG_SETTINGS = {
  githubBackfillLatestSummary: {
    status: "NEVER_WRITTEN_BY_A_RUN",
    repositoryCount: -41,
    dryRun: true,
  },
  githubBackfillRunGate: {
    inFlightUntil: 4_102_444_800_000,
    cooldownUntil: 4_102_444_800_000,
  },
  [COMPUTE_MODE_KEY]: "LOOPS",
};

type PersistedSettings = Record<string, unknown>;

async function readSettings(
  organizationId: string
): Promise<PersistedSettings> {
  const org = await withDb((db) =>
    db.organization.findUnique({
      where: { id: organizationId },
      select: { settings: true },
    })
  );
  return (org?.settings ?? {}) as PersistedSettings;
}

describeIfDb("GitHub backfill settings writes (ISS-7111)", () => {
  const tracker = createCommittedTestOrganizationTracker();
  let barrier: OrganizationSettingsWriteBarrier | null = null;

  afterEach(async () => {
    await barrier?.dispose();
    barrier = null;
    await tracker.cleanup();
  });

  async function interleave(
    organizationId: string,
    skipStatements: number
  ): Promise<PersistedSettings> {
    const active = await installOrganizationSettingsWriteBarrier({
      skipStatements,
      subject: "runPostConnectBackfill",
    });
    barrier = active;

    const run = githubBackfillService.runPostConnectBackfill({
      organizationId,
      approvedForVisibleWrites: true,
    });
    await active.waitUntilBlocked();
    await active.commitCompetingSettingsKey(
      organizationId,
      SESSION_FRUSTRATION_SETTING_KEY,
      true
    );
    await active.release();
    await run;

    return readSettings(organizationId);
  }

  it("keeps a sibling settings key written concurrently with the summary persist", async () => {
    const organizationId = await tracker.create();

    const settings = await interleave(
      organizationId,
      SKIP_UNTIL_SUMMARY_PERSIST
    );

    expect(settings[SESSION_FRUSTRATION_SETTING_KEY]).toBe(true);
    expect(settings[BACKFILL_SETTINGS_KEY]).toMatchObject({
      status: GitHubBackfillStatus.Completed,
      repositoryCount: 0,
      dryRun: false,
    });
    expect(settings[BACKFILL_RUN_GATE_SETTINGS_KEY]).toEqual(
      expect.objectContaining({ inFlightUntil: expect.any(Number) })
    );
    const latest =
      await githubBackfillService.getLatestBackfillSummary(organizationId);
    expect(latest.status).toBe(GitHubBackfillStatus.Completed);
  });

  it("keeps a sibling settings key written concurrently with the run-gate claim", async () => {
    const organizationId = await tracker.create();

    const settings = await interleave(organizationId, 0);

    expect(settings[SESSION_FRUSTRATION_SETTING_KEY]).toBe(true);
    expect(settings[BACKFILL_RUN_GATE_SETTINGS_KEY]).toEqual(
      expect.objectContaining({ cooldownUntil: expect.any(Number) })
    );
    expect(settings[BACKFILL_SETTINGS_KEY]).toMatchObject({
      status: GitHubBackfillStatus.Completed,
    });
  });

  it("carries a settings key that predates the run through all three writes", async () => {
    const organizationId = await tracker.create();
    await withDb((db) =>
      db.organization.update({
        where: { id: organizationId },
        data: { settings: { [COMPUTE_MODE_KEY]: "LOOPS" } },
        select: { id: true },
      })
    );

    await githubBackfillService.runPostConnectBackfill({
      organizationId,
      approvedForVisibleWrites: true,
    });
    const settings = await readSettings(organizationId);

    expect(settings[COMPUTE_MODE_KEY]).toBe("LOOPS");
    expect(settings[BACKFILL_SETTINGS_KEY]).toMatchObject({
      status: GitHubBackfillStatus.Completed,
    });
    expect(settings[BACKFILL_RUN_GATE_SETTINGS_KEY]).toEqual(
      expect.objectContaining({ inFlightUntil: 0 })
    );
  });

  it("leaves a sibling organization's settings byte-identical", async () => {
    const organizationId = await tracker.create();
    const otherOrganizationId = await tracker.create();
    await withDb((db) =>
      db.organization.update({
        where: { id: otherOrganizationId },
        data: { settings: SIBLING_ORG_SETTINGS },
        select: { id: true },
      })
    );

    await githubBackfillService.runPostConnectBackfill({
      organizationId,
      approvedForVisibleWrites: true,
    });

    const mutated = await readSettings(organizationId);
    expect(mutated[BACKFILL_SETTINGS_KEY]).toMatchObject({
      status: GitHubBackfillStatus.Completed,
    });

    expect(await readSettings(otherOrganizationId)).toEqual(
      SIBLING_ORG_SETTINGS
    );
  });

  it("reports failure rather than success when no organization row matched", async () => {
    const missingOrganizationId = "00000000-0000-4000-8000-000000007111";

    await expect(
      githubBackfillService.runPostConnectBackfill({
        organizationId: missingOrganizationId,
      })
    ).rejects.toThrow(NOT_PERSISTED_PATTERN);
  });
});
