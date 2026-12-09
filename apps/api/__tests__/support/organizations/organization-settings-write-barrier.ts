import { randomUUID } from "node:crypto";
import { Client } from "pg";
import { requireFixtureDatabaseUrl } from "@/__tests__/utils/fixture-db";

const RACE_WRITER_APPLICATION_NAME = "settings-barrier-race-writer";
export const ORGANIZATION_SETTINGS_BARRIER_LOCK_CLASS_ID = 7092;
const DEFAULT_PARK_TIMEOUT_MS = 10_000;

export type OrganizationSettingsWriteBarrierOptions = {
  skipStatements?: number;
  subject?: string;
  parkTimeoutMs?: number;
};

export type OrganizationSettingsWriteBarrier = {
  commitCompetingSettingsKey(
    organizationId: string,
    key: string,
    value: unknown
  ): Promise<void>;
  commitCompetingUpdatedAt(organizationId: string, at: Date): Promise<void>;
  waitUntilBlocked(): Promise<void>;
  release(): Promise<void>;
  dispose(): Promise<void>;
};

export async function installOrganizationSettingsWriteBarrier(
  options: OrganizationSettingsWriteBarrierOptions = {}
): Promise<OrganizationSettingsWriteBarrier> {
  const databaseUrl = requireFixtureDatabaseUrl("the settings-write barrier");
  const skipStatements = Math.max(0, options.skipStatements ?? 0);
  const requestedParkTimeoutMs =
    options.parkTimeoutMs ?? DEFAULT_PARK_TIMEOUT_MS;
  if (!Number.isFinite(requestedParkTimeoutMs)) {
    throw new Error(
      `parkTimeoutMs must be a finite number, received ${requestedParkTimeoutMs}`
    );
  }
  const parkTimeoutMs = Math.max(1, Math.trunc(requestedParkTimeoutMs));
  const subject = options.subject ?? "the production settings write";
  const suffix = randomUUID().replaceAll("-", "");
  const functionName = `org_settings_barrier_${suffix}`;
  const triggerName = `org_settings_barrier_trigger_${suffix}`;
  const sequenceName = `org_settings_barrier_seq_${suffix}`;
  const lockKeyTwo = Number.parseInt(suffix.slice(0, 7), 16);

  const blocker = new Client({ connectionString: databaseUrl });
  const racer = new Client({ connectionString: databaseUrl });
  try {
    await Promise.all([blocker.connect(), racer.connect()]);
    await racer.query(
      `SET application_name = '${RACE_WRITER_APPLICATION_NAME}'`
    );
    await racer.query(`CREATE SEQUENCE ${sequenceName}`);
    await racer.query(`
      CREATE FUNCTION ${functionName}() RETURNS trigger AS $$
      BEGIN
        IF current_setting('application_name') <> '${RACE_WRITER_APPLICATION_NAME}' THEN
          IF nextval('${sequenceName}') > ${skipStatements} THEN
            PERFORM set_config('lock_timeout', '${parkTimeoutMs}', true);
            PERFORM pg_advisory_xact_lock(${ORGANIZATION_SETTINGS_BARRIER_LOCK_CLASS_ID}, ${lockKeyTwo});
          END IF;
        END IF;
        RETURN NULL;
      END;
      $$ LANGUAGE plpgsql;
    `);
    await racer.query(`
      CREATE TRIGGER ${triggerName}
      BEFORE UPDATE ON organizations
      FOR EACH STATEMENT EXECUTE FUNCTION ${functionName}();
    `);
    await blocker.query("SELECT pg_advisory_lock($1, $2)", [
      ORGANIZATION_SETTINGS_BARRIER_LOCK_CLASS_ID,
      lockKeyTwo,
    ]);
  } catch (error) {
    await Promise.allSettled([blocker.end(), racer.end()]);
    throw error;
  }

  let released = false;
  const release = async () => {
    if (!released) {
      await blocker.query("SELECT pg_advisory_unlock($1, $2)", [
        ORGANIZATION_SETTINGS_BARRIER_LOCK_CLASS_ID,
        lockKeyTwo,
      ]);
      released = true;
    }
  };

  return {
    async commitCompetingSettingsKey(
      organizationId: string,
      key: string,
      value: unknown
    ) {
      await racer.query(
        `UPDATE organizations
         SET settings = jsonb_set(
           COALESCE(settings, '{}'::jsonb), ARRAY[$1]::text[], $2::jsonb, true
         )
         WHERE id = $3::uuid`,
        [key, JSON.stringify(value), organizationId]
      );
    },
    async commitCompetingUpdatedAt(organizationId: string, at: Date) {
      await racer.query(
        `UPDATE organizations
         SET updated_at = $1::timestamp
         WHERE id = $2::uuid`,
        [at.toISOString(), organizationId]
      );
    },
    async waitUntilBlocked() {
      for (let attempt = 0; attempt < 500; attempt += 1) {
        const result = await racer.query<{ waiting: boolean }>(
          `SELECT EXISTS (
             SELECT 1 FROM pg_locks
             WHERE locktype = 'advisory'
               AND classid = $1::oid
               AND objid = $2::oid
               AND NOT granted
           ) AS waiting`,
          [ORGANIZATION_SETTINGS_BARRIER_LOCK_CLASS_ID, lockKeyTwo]
        );
        if (result.rows[0]?.waiting) {
          return;
        }
        await new Promise<void>((resolve) => setImmediate(resolve));
      }
      throw new Error(
        `${subject} never reached the organizations UPDATE barrier`
      );
    },
    release,
    async dispose() {
      try {
        await release();
        await racer.query(
          `DROP TRIGGER IF EXISTS ${triggerName} ON organizations`
        );
        await racer.query(`DROP FUNCTION IF EXISTS ${functionName}()`);
        await racer.query(`DROP SEQUENCE IF EXISTS ${sequenceName}`);
      } finally {
        await Promise.allSettled([blocker.end(), racer.end()]);
      }
    },
  };
}
