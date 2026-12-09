import { withDb } from "@repo/database";
import { keys } from "@repo/database/keys";
import { Client } from "pg";
import { afterEach, describe, expect, it } from "vitest";
import {
  installOrganizationSettingsWriteBarrier,
  ORGANIZATION_SETTINGS_BARRIER_LOCK_CLASS_ID,
  type OrganizationSettingsWriteBarrier,
} from "@/__tests__/support/organizations/organization-settings-write-barrier";
import { createCommittedTestOrganizationTracker } from "@/__tests__/utils/db-helpers";

const hasDatabase = Boolean(keys().DATABASE_URL);
const describeIfDb = hasDatabase ? describe : describe.skip;

const LOCK_TIMEOUT_PATTERN = /lock timeout/i;
const NON_FINITE_PARK_TIMEOUT_PATTERN = /parkTimeoutMs must be a finite number/;
const PRODUCTION_MARKER_KEY = "iss7167ProductionMarker";
const COMPETING_MARKER_KEY = "iss7167CompetingMarker";
const SHORT_PARK_TIMEOUT_MS = 750;
const ABANDONED_PARK_CASE_TIMEOUT_MS = 12_000;
const NO_LOCK_TIMEOUT = "0";

type PersistedSettings = Record<string, unknown>;
type MarkerSettings = Record<string, boolean>;

async function readSettings(
  organizationId: string
): Promise<PersistedSettings> {
  const organization = await withDb((db) =>
    db.organization.findUnique({
      where: { id: organizationId },
      select: { settings: true },
    })
  );
  return (organization?.settings ?? {}) as PersistedSettings;
}

function writeSettingsBlob(
  organizationId: string,
  settings: MarkerSettings
): Promise<unknown> {
  return withDb((db) =>
    db.organization.update({
      where: { id: organizationId },
      data: { settings },
      select: { id: true },
    })
  );
}

async function countUngrantedBarrierWaiters(): Promise<number> {
  const databaseUrl = keys().DATABASE_URL;
  const observer = new Client({ connectionString: databaseUrl });
  await observer.connect();
  try {
    const result = await observer.query<{ waiting: string }>(
      `SELECT count(*)::text AS waiting
       FROM pg_locks
       WHERE database = (SELECT oid FROM pg_database WHERE datname = current_database())
         AND locktype = 'advisory' AND classid = $1::oid AND NOT granted`,
      [ORGANIZATION_SETTINGS_BARRIER_LOCK_CLASS_ID]
    );
    return Number(result.rows[0]?.waiting ?? "0");
  } finally {
    await observer.end();
  }
}

describeIfDb("organization settings write barrier (ISS-7167)", () => {
  const tracker = createCommittedTestOrganizationTracker();
  let barrier: OrganizationSettingsWriteBarrier | null = null;

  afterEach(async () => {
    await barrier?.dispose();
    barrier = null;
    await tracker.cleanup();
  });

  it("still parks a production organizations UPDATE until it is released", async () => {
    const organizationId = await tracker.create();
    const active = await installOrganizationSettingsWriteBarrier({
      subject: "the ISS-7167 barrier self-check",
    });
    barrier = active;

    const production = writeSettingsBlob(organizationId, {
      [PRODUCTION_MARKER_KEY]: true,
    });
    await active.waitUntilBlocked();
    await active.commitCompetingSettingsKey(
      organizationId,
      COMPETING_MARKER_KEY,
      true
    );

    const whileParked = await readSettings(organizationId);
    expect(whileParked[COMPETING_MARKER_KEY]).toBe(true);
    expect(whileParked[PRODUCTION_MARKER_KEY]).toBeUndefined();

    await active.release();
    await production;

    const afterRelease = await readSettings(organizationId);
    expect(afterRelease[PRODUCTION_MARKER_KEY]).toBe(true);
  });

  it(
    "aborts a parked UPDATE that is never released instead of holding its backend",
    async () => {
      const organizationId = await tracker.create();
      const active = await installOrganizationSettingsWriteBarrier({
        subject: "the ISS-7167 abandoned park",
        parkTimeoutMs: SHORT_PARK_TIMEOUT_MS,
      });
      barrier = active;

      await expect(
        writeSettingsBlob(organizationId, { [PRODUCTION_MARKER_KEY]: true })
      ).rejects.toThrow(LOCK_TIMEOUT_PATTERN);

      expect(await countUngrantedBarrierWaiters()).toBe(0);
      const settings = await readSettings(organizationId);
      expect(settings[PRODUCTION_MARKER_KEY]).toBeUndefined();
    },
    ABANDONED_PARK_CASE_TIMEOUT_MS
  );

  it(
    "clamps a zero park timeout, which PostgreSQL reads as no bound at all",
    async () => {
      const organizationId = await tracker.create();
      const active = await installOrganizationSettingsWriteBarrier({
        subject: "the ISS-7167 zero park timeout",
        parkTimeoutMs: 0,
      });
      barrier = active;

      await expect(
        writeSettingsBlob(organizationId, { [PRODUCTION_MARKER_KEY]: true })
      ).rejects.toThrow(LOCK_TIMEOUT_PATTERN);
    },
    ABANDONED_PARK_CASE_TIMEOUT_MS
  );

  it("rejects a park timeout that is not a finite number", async () => {
    await expect(
      installOrganizationSettingsWriteBarrier({
        parkTimeoutMs: Number.POSITIVE_INFINITY,
      })
    ).rejects.toThrow(NON_FINITE_PARK_TIMEOUT_PATTERN);
  });

  it("leaves no lock_timeout behind on the connection it parked", async () => {
    const organizationId = await tracker.create();
    const active = await installOrganizationSettingsWriteBarrier({
      subject: "the ISS-7167 park-timeout scoping check",
    });
    barrier = active;

    const writer = new Client({ connectionString: keys().DATABASE_URL });
    await writer.connect();
    try {
      const parked = writer.query(
        "UPDATE organizations SET name = $1 WHERE id = $2::uuid",
        ["iss7167-scoping-check", organizationId]
      );
      await active.waitUntilBlocked();
      await active.release();
      await parked;

      const setting = await writer.query<{ value: string }>(
        "SELECT current_setting('lock_timeout') AS value"
      );
      expect(setting.rows[0]?.value).toBe(NO_LOCK_TIMEOUT);
    } finally {
      await writer.end();
    }
  });
});
